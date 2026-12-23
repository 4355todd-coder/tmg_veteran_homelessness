"""Integration checks against an isolated temporary database; no real user records."""
import base64, http.cookiejar, json, os, socket, subprocess, sys, tempfile, time, unittest, urllib.request, urllib.error
from pathlib import Path

class Client:
    def __init__(self, base):
        self.base=base; self.csrf=''
        self.opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    def call(self,path,data=None,csrf=True,origin=None):
        headers={'Origin':origin or self.base}
        if csrf: headers['X-CSRF-Token']=self.csrf
        if data is not None: headers['Content-Type']='application/json'
        req=urllib.request.Request(self.base+'/api/'+path,data=json.dumps(data).encode() if data is not None else None,headers=headers)
        try:
            with self.opener.open(req) as r:
                raw=r.read()
                try: body=json.loads(raw)
                except (ValueError,UnicodeDecodeError): body=raw
                return r.status,body
        except urllib.error.HTTPError as e:
            with e: return e.code,json.loads(e.read())
    def register(self,name):
        code,r=self.call('register',dict(name=name,password='a fictional password 123',adult=True))
        assert code==200,(code,r)
        self.csrf=self.call('state')[1]['csrf']; return r['recovery']

class LedgerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp=tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parents[2]/'work')
        sock=socket.socket();sock.bind(('127.0.0.1',0));port=sock.getsockname()[1];sock.close()
        cls.base=f'http://127.0.0.1:{port}'
        cls.proc=subprocess.Popen([sys.executable,str(Path(__file__).with_name('server.py'))],env={**os.environ,'TMG_PORT':str(port),'TMG_DATA_DIR':cls.temp.name},stdout=subprocess.DEVNULL)
        for _ in range(100):
            try: urllib.request.urlopen(cls.base,timeout=1);break
            except OSError:time.sleep(.05)
    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate();cls.proc.wait(timeout=5);cls.temp.cleanup()
    def test_end_to_end_security_and_records(self):
        for path,expected in [('/','TMG Veterans Ledger'),('/app.js','async function boot'),('/style.css',':root')]:
            with urllib.request.urlopen(self.base+path,timeout=5) as response:
                self.assertEqual(response.status,200)
                self.assertIn(expected,response.read().decode())
                self.assertIn("frame-ancestors 'none'",response.headers['Content-Security-Policy'])
        alice,bob=Client(self.base),Client(self.base)
        recovery=alice.register('fictional-veteran');bob.register('fictional-advocate')
        self.assertEqual(Client(self.base).call('state')[0],401)
        record=dict(date='2026-10-19',agency='FICTIONAL office',body='FICTIONAL_PRIVATE_SENTINEL',tags='#lost-referral')
        self.assertEqual(alice.call('entry',record,csrf=False)[0],403)
        self.assertEqual(alice.call('entry',record,origin='https://untrusted.example')[0],403)
        self.assertEqual(alice.call('entry',record)[0],200)
        entry=alice.call('state')[1]['entries'][0];eid=entry['id']
        self.assertEqual(bob.call('correct',dict(id=eid,body='tamper'))[0],404)
        self.assertEqual(bob.call('state')[1]['entries'],[])
        self.assertEqual(alice.call('correct',dict(id=eid,body='A corrected fictional account'))[0],200)
        corrected=alice.call('state')[1]['entries'][0]
        self.assertEqual(corrected['revisions'][0]['body'],record['body'])
        upload=dict(entry=eid,name='fictional.txt',data=base64.b64encode(b'FICTIONAL DOCUMENT SENTINEL').decode())
        self.assertEqual(alice.call('document',upload)[0],200)
        fid=alice.call('state')[1]['entries'][0]['documents'][0]['id']
        self.assertEqual(bob.call('file/'+fid)[0],404)
        self.assertEqual(alice.call('file/'+fid)[1],b'FICTIONAL DOCUMENT SENTINEL')
        self.assertEqual(alice.call('document',{**upload,'name':'payload.html'})[0],400)
        self.assertEqual(alice.call('grant',dict(name='fictional-advocate',entries=[eid]))[0],200)
        view=bob.call('shared',{})[1]['shared'][0]['entries'][0]
        self.assertEqual(view['body'],'A corrected fictional account');self.assertNotIn('documents',view)
        self.assertEqual(alice.call('revoke',dict(name='fictional-advocate'))[0],200)
        self.assertEqual(bob.call('shared',{})[1]['shared'],[])
        self.assertEqual(alice.call('grant',dict(name='fictional-advocate',entries=[eid]))[0],200)
        self.assertEqual(bob.call('delete',dict(confirm='DELETE'))[0],200)
        bob=Client(self.base);bob.register('fictional-advocate')
        self.assertEqual(bob.call('shared',{})[1]['shared'],[],'Reused usernames must not inherit grants')
        self.assertEqual(alice.call('program',dict(program='HUD-VASH',step='Contact',status='Complete'))[0],200)
        self.assertEqual(alice.call('housing',dict(housed=True,date='2026-10-19'))[0],200)
        self.assertEqual(alice.call('settings',dict(consent=True))[0],200)
        self.assertEqual(alice.call('settings',dict(consent=False))[0],200)
        self.assertEqual(alice.call('asset',dict(title='Fictional draft',body='A fictional follow-up.'))[0],200)
        self.assertEqual(alice.call('response',dict(id=eid,body='Fictional response'))[0],200)
        export=alice.call('export')[1];self.assertEqual(export['entries'][0]['response'],'Fictional response')
        self.assertTrue(export['audit']); self.assertTrue(export['housed'])
        raw=Path(self.temp.name,'ledger.sqlite3').read_bytes()
        self.assertNotIn(b'FICTIONAL_PRIVATE_SENTINEL',raw);self.assertNotIn(b'FICTIONAL DOCUMENT SENTINEL',raw)
        self.assertEqual(alice.call('recover',dict(name='fictional-veteran',password='a replacement password',recovery='wrong'))[0],401)
        self.assertEqual(alice.call('recover',dict(name='fictional-veteran',password='a replacement password',recovery=recovery))[0],200)
        alice.csrf=alice.call('state')[1]['csrf']
        self.assertEqual(alice.call('delete',dict(confirm='DELETE'))[0],200)
        self.assertEqual(alice.call('state')[0],401)
        self.assertEqual(bob.call('state')[0],200)

if __name__=='__main__':unittest.main(verbosity=2)
