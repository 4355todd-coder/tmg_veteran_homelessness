import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authenticate} from '../src/auth.mjs';
const claims={sub:'synthetic-user',exp:4102444800,iss:'https://synthetic.supabase.co/auth/v1',role:'authenticated',aal:'aal2'};
const token=c=>'e30.'+Buffer.from(JSON.stringify(c)).toString('base64url')+'.c2ln';
const options={token:token(claims),supabaseUrl:'https://synthetic.supabase.co',publicKey:'synthetic-public-key',requireMfa:true,fetchImpl:async(url,opts)=>{assert.equal(String(url),'https://synthetic.supabase.co/auth/v1/user');assert.ok(opts.headers.Authorization.startsWith('Bearer '));return{ok:true,json:async()=>({id:'synthetic-user'})};}};
test('Auth contract: provider-verified exact subject and MFA accepted (mock provider)',async()=>{assert.equal((await authenticate(options)).userId,'synthetic-user');});
test('Auth contract: rejected, expired, wrong subject/issuer and non-MFA sessions denied',async()=>{
 await assert.rejects(authenticate({...options,fetchImpl:async()=>({ok:false})}),/rejected/);
 for(const c of [{...claims,exp:1},{...claims,sub:'other'},{...claims,iss:'https://evil.invalid/auth/v1'},{...claims,aal:'aal1'},{...claims,role:'service_role'}])await assert.rejects(authenticate({...options,token:token(c)}));
 await assert.rejects(authenticate({...options,supabaseUrl:'http://synthetic.supabase.co'}),/HTTPS/);
 await assert.rejects(authenticate({...options,token:'bad'}),/Bearer/);
});
