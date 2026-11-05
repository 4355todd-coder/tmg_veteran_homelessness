import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import pg from 'pg';
import {authFixture} from './fixtures.mjs';
import{realpath}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import path from'node:path';

// Bootstrap roles/extensions only as administrator. Every application object and query
// is subsequently created/executed as vv_owner: NOSUPERUSER, NOBYPASSRLS.
export async function createOwnerDatabase(){
 let raw,admin;
 if(process.env.VV_WO005_ADMIN_URL){
  const url=new URL(process.env.VV_WO005_ADMIN_URL);
  if(url.hostname!=='127.0.0.1'||!/^\/vv_wo(?:005|007)_[a-f0-9]+$/.test(url.pathname))throw Error('Only isolated loopback test database allowed');
  admin=new pg.Client({connectionString:url.href});await admin.connect();
  raw={query:(s,p)=>admin.query(s,p),exec:s=>admin.query(s),close:()=>admin.end()};
 }else if(process.env.VV_WO007_PGLITE_DIR){
  const runtime=await realpath(fileURLToPath(new URL('../.wo007-runtime/',import.meta.url))),target=await realpath(process.env.VV_WO007_PGLITE_DIR);
  if(path.dirname(target).toLowerCase()!==runtime.toLowerCase()||!path.basename(target).startsWith('pglite-'))throw Error('Embedded data directory escaped disposable work-order runtime');
  raw=new PGlite(target,{extensions:{btree_gist},postgresqlconf:["shared_buffers='8MB'","work_mem='1MB'","maintenance_work_mem='8MB'"]});
 }else raw=new PGlite({extensions:{btree_gist}});
 await raw.exec(authFixture);
 await raw.exec("CREATE ROLE vv_owner NOLOGIN NOSUPERUSER NOBYPASSRLS CREATEROLE; GRANT authenticated,anon TO vv_owner; CREATE SCHEMA extensions AUTHORIZATION vv_owner; CREATE EXTENSION btree_gist WITH SCHEMA extensions;");
 const database=(await raw.query('SELECT current_database() AS name')).rows[0].name;
 if(!/^[a-zA-Z0-9_]+$/.test(database))throw Error('Unsafe test database name');
 await raw.exec(`ALTER DATABASE ${database} OWNER TO vv_owner; GRANT CREATE ON DATABASE ${database} TO vv_owner; GRANT USAGE ON SCHEMA auth TO vv_owner; GRANT ALL ON auth.users TO vv_owner;`);
 let connection=raw;
 if(admin){
  // A real non-superuser login, not a superuser session hidden behind SET ROLE.
  const password=process.env.VV_WO005_OWNER_PASSWORD;
  if(!/^[a-f0-9]{64}$/.test(password??''))throw Error('Ephemeral runner password required');
  await admin.query(`CREATE ROLE vv_test_runner LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'; GRANT vv_owner TO vv_test_runner;`);
  const url=new URL(process.env.VV_WO005_ADMIN_URL);url.username='vv_test_runner';url.password=password;
  const client=new pg.Client({connectionString:url.href});await client.connect();
  connection={query:(s,p)=>client.query(s,p),exec:s=>client.query(s),close:()=>client.end()};
 }
 await connection.exec('SET ROLE vv_owner');
 const db={
  query:(s,p)=>connection.query(s,p),exec:s=>connection.exec(s),
  async transaction(fn){
   // Serialize only the shared test connection; native race tests use separate clients.
   const previous=this.tail??Promise.resolve();let release;this.tail=new Promise(r=>{release=r;});await previous;
   try{await this.exec('BEGIN');try{const value=await fn(this);await this.exec('COMMIT');return value;}catch(e){await this.exec('ROLLBACK');throw e;}}finally{release();}
  },
  async allowRuntimeRoles(){
   await raw.exec('GRANT vv_writer,vv_custodian TO vv_owner WITH SET TRUE');
   if(admin)await raw.exec('GRANT vv_writer,vv_custodian TO vv_test_runner WITH SET TRUE');
  },
  async close(){if(connection!==raw)await connection.close();await raw.close();},
  async ownerProof(){return(await this.query("SELECT current_user,session_user,r.rolsuper,r.rolbypassrls,(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS database_owner FROM pg_roles r WHERE r.rolname=current_user")).rows[0];}
 };
 const proof=await db.ownerProof();if(proof.current_user!=='vv_owner'||proof.rolsuper||proof.rolbypassrls)throw Error('Owner privilege invariant failed');
 return db;
}
