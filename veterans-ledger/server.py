"""TMG Veterans Ledger: local review build. Run python server.py."""
import base64, hashlib, hmac, json, os, re, secrets, sqlite3, time
from datetime import datetime, timezone
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse
from cryptography.fernet import Fernet

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get('TMG_DATA_DIR', ROOT / 'runtime'))
DATA.mkdir(parents=True, exist_ok=True)
KEY = DATA / 'vault.key'
if not KEY.exists():
    with KEY.open('xb') as f: f.write(Fernet.generate_key())
CIPHER = Fernet(KEY.read_bytes())
DB = DATA / 'ledger.sqlite3'
PORT = int(os.environ.get('TMG_PORT', '8765'))
ORIGIN = f'http://127.0.0.1:{PORT}'

def connect():
    c = sqlite3.connect(DB, timeout=15)
    c.row_factory = sqlite3.Row
    c.execute('PRAGMA foreign_keys=ON')
    return c

with connect() as c:
    c.executescript('''
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT UNIQUE, salt TEXT, password TEXT, recovery TEXT, created TEXT);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, uid TEXT REFERENCES users(id) ON DELETE CASCADE, csrf TEXT, expires REAL);
    CREATE TABLE IF NOT EXISTS records(uid TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, payload BLOB);
    CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, uid TEXT REFERENCES users(id) ON DELETE CASCADE, name BLOB, payload BLOB);
    ''')

def now(): return datetime.now(timezone.utc).isoformat(timespec='seconds')
def digest(p, salt): return hashlib.scrypt(p.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
def initial(): return dict(entries=[], assets=[], grants=[], audit=[], conversations=[], program='HUD-VASH', steps={}, housed=False, housed_date='', consent=False, verification='Not submitted')
def read(c, uid): return json.loads(CIPHER.decrypt(c.execute('SELECT payload FROM records WHERE uid=?', (uid,)).fetchone()[0]))
def save(c, uid, data): c.execute('UPDATE records SET payload=? WHERE uid=?', (CIPHER.encrypt(json.dumps(data).encode()), uid))
def audit(d, action): d['audit'].insert(0, dict(time=now(), action=action))
def text(v, limit=10000):
    if not isinstance(v, str) or len(v) > limit: raise ValueError('Text is missing or too long.')
    return v.strip()

class Handler(BaseHTTPRequestHandler):
    server_version = 'TMGReview'
    def log_message(self, *args): pass  # Never log URLs, bodies, or record contents.
    def reply(self, status, obj, cookie=None, content_type='application/json', download=None):
        raw = json.dumps(obj).encode() if content_type == 'application/json' else obj
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(raw)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        if cookie: self.send_header('Set-Cookie', cookie)
        if download: self.send_header('Content-Disposition', f'attachment; filename="{download}"')
        self.end_headers(); self.wfile.write(raw)
    def session(self, c):
        cookie = self.headers.get('Cookie', '')
        token = next((v.split('=',1)[1] for v in cookie.split('; ') if v.startswith('tmg=')), '')
        return c.execute('SELECT s.*,u.name FROM sessions s JOIN users u ON u.id=s.uid WHERE token=? AND expires>?', (hashlib.sha256(token.encode()).hexdigest(), time.time())).fetchone()
    def do_GET(self):
        if self.headers.get('Host') != f'127.0.0.1:{PORT}': return self.reply(403, {'error':'Host rejected.'})
        path = urlparse(self.path).path
        if path.startswith('/api/'):
            with connect() as c:
                s = self.session(c)
                if not s: return self.reply(401, {'error':'Sign in to continue.'})
                d = read(c, s['uid'])
                if path == '/api/state': return self.reply(200, dict(user=s['name'], csrf=s['csrf'], **d))
                if path == '/api/export':
                    audit(d, 'Downloaded personal ledger export'); save(c,s['uid'],d)
                    return self.reply(200, json.dumps(dict(user=s['name'], **d), indent=2).encode(), content_type='application/octet-stream', download='tmg-ledger.json')
                if path.startswith('/api/file/'):
                    f = c.execute('SELECT * FROM files WHERE id=? AND uid=?', (path.rsplit('/',1)[-1],s['uid'])).fetchone()
                    if not f: return self.reply(404, {'error':'Document not found.'})
                    audit(d, 'Downloaded an attached document'); save(c,s['uid'],d)
                    return self.reply(200,CIPHER.decrypt(f['payload']),content_type='application/octet-stream',download=CIPHER.decrypt(f['name']).decode())
                return self.reply(404, {'error':'Not found.'})
        files = {'/':'index.html','/app.js':'app.js','/style.css':'style.css'}
        if path not in files: return self.reply(404, {'error':'Not found.'})
        f = ROOT/'static'/files[path]
        return self.reply(200, f.read_bytes(), content_type={'html':'text/html; charset=utf-8','js':'text/javascript; charset=utf-8','css':'text/css; charset=utf-8'}[f.suffix[1:]])
    def do_POST(self):
        try: self.post()
        except StopIteration: self.reply(404, {'error':'Record not found.'})
        except (ValueError, KeyError, TypeError, json.JSONDecodeError): self.reply(400, {'error':'Check the form fields and try again.'})
        except Exception:
            self.reply(500, {'error':'The action could not be saved. Please try again.'})
    def post(self):
        if self.headers.get('Host') != f'127.0.0.1:{PORT}': return self.reply(403, {'error':'Host rejected.'})
        if self.headers.get('Origin') != ORIGIN: return self.reply(403, {'error':'Request origin rejected.'})
        length = int(self.headers.get('Content-Length','0'))
        if length < 2 or length > 7500000: return self.reply(413, {'error':'Request too large. Documents must be under 5 MB.'})
        p = json.loads(self.rfile.read(length)); path = urlparse(self.path).path
        with connect() as c:
            if path in ['/api/register','/api/login','/api/recover']:
                # Bound password hashing load on the local review server.
                cutoff = time.time()-60
                with self.server.rate_lock:
                    self.server.attempts[:] = [t for t in self.server.attempts if t>cutoff]
                    if len(self.server.attempts)>=30: return self.reply(429, {'error':'Too many attempts. Wait a minute.'})
                    self.server.attempts.append(time.time())
                name = text(p['name'],40).lower(); password=text(p['password'],256)
                if not re.fullmatch(r'[a-z0-9_-]{3,40}', name): raise ValueError()
                recovery = None
                if path == '/api/register':
                    if p.get('adult') is not True or len(password)<12: return self.reply(400, {'error':'Confirm age 18+ and use a password of at least 12 characters.'})
                    if c.execute('SELECT 1 FROM users WHERE name=?',(name,)).fetchone(): return self.reply(409, {'error':'Choose another username.'})
                    uid=secrets.token_hex(16); salt=secrets.token_hex(16); recovery=secrets.token_urlsafe(24)
                    c.execute('INSERT INTO users VALUES(?,?,?,?,?,?)',(uid,name,salt,digest(password,salt),hashlib.sha256(recovery.encode()).hexdigest(),now()))
                    d=initial(); audit(d,'Account created; all records private by default')
                    c.execute('INSERT INTO records VALUES(?,?)',(uid,CIPHER.encrypt(json.dumps(d).encode())))
                else:
                    u=c.execute('SELECT * FROM users WHERE name=?',(name,)).fetchone()
                    if path == '/api/recover':
                        proof=hashlib.sha256(text(p.get('recovery',''),100).encode()).hexdigest()
                        if not u or not hmac.compare_digest(proof,u['recovery']): return self.reply(401,{'error':'Username or recovery code was not recognized.'})
                        if len(password)<12: return self.reply(400,{'error':'Use at least 12 characters.'})
                        recovery=secrets.token_urlsafe(24); salt=secrets.token_hex(16)
                        c.execute('UPDATE users SET salt=?,password=?,recovery=? WHERE id=?',(salt,digest(password,salt),hashlib.sha256(recovery.encode()).hexdigest(),u['id']))
                        c.execute('DELETE FROM sessions WHERE uid=?',(u['id'],))
                    elif not u or not hmac.compare_digest(digest(password,u['salt']),u['password']): return self.reply(401,{'error':'Username or password was not recognized.'})
                    uid=u['id']
                token=secrets.token_urlsafe(32); csrf=secrets.token_urlsafe(24)
                c.execute('DELETE FROM sessions WHERE expires<?',(time.time(),))
                c.execute('INSERT INTO sessions VALUES(?,?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),uid,csrf,time.time()+3600))
                return self.reply(200, {'ok':True,'recovery':recovery}, cookie=f'tmg={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600')
            s=self.session(c)
            if not s: return self.reply(401,{'error':'Sign in to continue.'})
            if not hmac.compare_digest(self.headers.get('X-CSRF-Token',''),s['csrf']): return self.reply(403,{'error':'Refresh and try again.'})
            d=read(c,s['uid']); result={'ok':True}
            if path == '/api/logout':
                c.execute('DELETE FROM sessions WHERE token=?',(s['token'],))
                return self.reply(200,result,cookie='tmg=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
            elif path == '/api/entry':
                date=text(p['date'],10); datetime.strptime(date,'%Y-%m-%d')
                body=text(p['body']); agency=text(p['agency'],120)
                if not body or not agency: raise ValueError()
                tags=[t.lower().lstrip('#') for t in text(p.get('tags',''),250).split()]
                if any(not re.fullmatch(r'[a-z0-9-]{1,50}',t) for t in tags): raise ValueError()
                e=dict(id=secrets.token_hex(12),date=date,agency=agency,body=body,tags=tags,created=now(),revisions=[],documents=[],source='Firsthand account',response='')
                d['entries'].insert(0,e); audit(d,'Saved private timeline entry')
            elif path == '/api/correct':
                e=next(e for e in d['entries'] if e['id']==p['id'])
                body=text(p['body'])
                if not body: raise ValueError()
                e['revisions'].append(dict(body=e['body'],time=now())); e['body']=body; audit(d,'Corrected an entry; original preserved')
            elif path == '/api/response':
                e=next(e for e in d['entries'] if e['id']==p['id'])
                e['response']=text(p['body']); audit(d,'Recorded agency response as supplied by account holder')
            elif path == '/api/document':
                e=next(e for e in d['entries'] if e['id']==p['entry'])
                name=text(p['name'],120)
                if not re.fullmatch(r'[a-zA-Z0-9 _().-]+\.(pdf|png|jpg|jpeg|txt)',name,re.I): return self.reply(400,{'error':'Use a simple filename ending in PDF, PNG, JPG, or TXT.'})
                raw=base64.b64decode(p['data'],validate=True)
                if not raw or len(raw)>5*1024*1024: raise ValueError()
                count=c.execute('SELECT count(*) FROM files WHERE uid=?',(s['uid'],)).fetchone()[0]
                if count>=20: return self.reply(400,{'error':'Local review limit: 20 documents per account.'})
                fid=secrets.token_hex(16)
                c.execute('INSERT INTO files VALUES(?,?,?,?)',(fid,s['uid'],CIPHER.encrypt(name.encode()),CIPHER.encrypt(raw)))
                e['documents'].append(dict(id=fid,name=name)); audit(d,'Attached encrypted document to private entry')
            elif path == '/api/settings':
                if not isinstance(p['consent'],bool): raise ValueError()
                d['consent']=p['consent']; audit(d,'Pattern consent '+('enabled; public analysis remains disabled' if d['consent'] else 'revoked'))
            elif path == '/api/program':
                if p['program'] not in ['HUD-VASH','SSVF']: raise ValueError()
                step=text(p['step'],50); status=text(p['status'],20)
                if step not in ['Contact','Assessment','Referral','Housing search','Move-in'] or status not in ['Not started','In progress','Stalled','Complete']: raise ValueError()
                d['program']=p['program']; d['steps'][p['program']+':'+step]=dict(status=status,time=now()); audit(d,'Updated personal housing progress')
            elif path == '/api/housing':
                if not isinstance(p['housed'],bool): raise ValueError()
                d['housed']=p['housed']; d['housed_date']=text(p.get('date',''),10)
                if d['housed']: datetime.strptime(d['housed_date'],'%Y-%m-%d')
                audit(d,'Updated self-reported permanent housing outcome')
            elif path == '/api/asset':
                body=text(p['body'],50000); title=text(p['title'],120)
                if not body or not title: raise ValueError()
                d['assets'].insert(0,dict(id=secrets.token_hex(12),title=title,body=body,time=now())); audit(d,'Saved letter draft; nothing sent')
            elif path == '/api/grant':
                name=text(p['name'],40).lower()
                recipient=c.execute('SELECT id FROM users WHERE name=?',(name,)).fetchone()
                if name==s['name'] or not recipient: return self.reply(400,{'error':'Enter another existing account username.'})
                ids=p.get('entries',[])
                if not ids or any(i not in [e['id'] for e in d['entries']] for i in ids): return self.reply(400,{'error':'Select at least one entry.'})
                # No bearer links, document sharing, or delegated modification.
                d['grants']=[g for g in d['grants'] if g['name']!=name]
                d['grants'].append(dict(name=name,recipient=recipient['id'],entries=ids,time=now())); audit(d,'Granted read-only access to selected entry text')
            elif path == '/api/revoke':
                d['grants']=[g for g in d['grants'] if g['name']!=p['name']]; audit(d,'Revoked advocate access')
            elif path == '/api/shared':
                shared=[]
                for row in c.execute('SELECT u.id,u.name FROM users u WHERE u.id!=?',(s['uid'],)).fetchall():
                    other=read(c,row['id'])
                    for g in other['grants']:
                        if g.get('recipient')==s['uid']:
                            shared.append(dict(owner=row['name'],entries=[{k:e[k] for k in ['id','date','agency','body','tags','source','response']} for e in other['entries'] if e['id'] in g['entries']]))
                            audit(other,'Advocate viewed shared entry text'); save(c,row['id'],other)
                return self.reply(200,dict(shared=shared))
            elif path == '/api/delete':
                if p.get('confirm')!='DELETE': raise ValueError()
                c.execute('DELETE FROM users WHERE id=?',(s['uid'],))
                return self.reply(200,result,cookie='tmg=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
            else: return self.reply(404,{'error':'Not found.'})
            save(c,s['uid'],d); return self.reply(200,result)

if __name__=='__main__':
    import threading
    server=ThreadingHTTPServer(('127.0.0.1',PORT),Handler)
    server.attempts=[]; server.rate_lock=threading.Lock()
    print(f'TMG local review: {ORIGIN}',flush=True)
    server.serve_forever()
