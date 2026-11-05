import pg from 'pg';
// Never accept a remote/production target through the supplied scripts.
export function devPool() {
 const value=process.env.VV_DEV_DATABASE_URL;
 if(!value||process.env.VV_ALLOW_DEV_DATABASE!=='1')throw Error('BLOCKED: set VV_DEV_DATABASE_URL and VV_ALLOW_DEV_DATABASE=1 for an empty local development database');
 const url=new URL(value);
 if(!['postgres:','postgresql:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!/^\/vv_phase1_test(?:_[a-z0-9]+)?$/.test(url.pathname))throw Error('Only a loopback vv_phase1_test[_suffix] database is permitted');
 if(url.search||url.hash)throw Error('Database URL query/fragment overrides forbidden');
 return new pg.Pool({connectionString:value,max:10,connectionTimeoutMillis:5000,statement_timeout:15000});
}
