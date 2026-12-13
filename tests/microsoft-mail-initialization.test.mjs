import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
test('simultaneous invoice resume and another module share a fully initialized MSAL client',async()=>{
  const source=(await readFile(new URL('../frontend/src/microsoft/graph-mail.js',import.meta.url),'utf8'))
    .replace(/^import .*;\n/gm,'').replace(/export /g,'').replace(/import\.meta\.env/g,'undefined');
  let initialized=false,initializations=0;
  class Client {
    async initialize(){initializations++;await new Promise(r=>setTimeout(r,5));initialized=true;}
    async handleRedirectPromise(){assert.equal(initialized,true);}
    getAllAccounts(){assert.equal(initialized,true);return[{username:'toni@think.org.il'}];}
    async acquireTokenSilent(request){assert.deepEqual(request.scopes,['Mail.ReadWrite']);return{accessToken:'delegated'};}
  }
  const previous=globalThis.__DASHBOARD_CONFIG__;
  globalThis.__DASHBOARD_CONFIG__={microsoftClientId:'client',microsoftTenantId:'tenant'};
  try {
    const fn=new Function('PublicClientApplication','InteractionRequiredAuthError',source+'\nreturn delegatedMailToken;')(Client,Error);
    assert.deepEqual(await Promise.all([fn('toni@think.org.il',{interactive:false}),fn('toni@think.org.il',{interactive:false})]),['delegated','delegated']);
    assert.equal(initializations,1);
  } finally { if(previous===undefined)delete globalThis.__DASHBOARD_CONFIG__;else globalThis.__DASHBOARD_CONFIG__=previous; }
});

async function withMailClient(client, run) {
  const source=(await readFile(new URL('../frontend/src/microsoft/graph-mail.js',import.meta.url),'utf8'))
    .replace(/^import .*;\n/gm,'').replace(/export /g,'').replace(/import\.meta\.env/g,'undefined');
  const previous=globalThis.__DASHBOARD_CONFIG__;
  globalThis.__DASHBOARD_CONFIG__={microsoftClientId:'client',microsoftTenantId:'tenant'};
  class InteractionRequired extends Error {}
  class BrowserClient {
    constructor(config){assert.equal(config.cache.cacheLocation,'localStorage');Object.assign(this,client)}
    async initialize(){}
    async handleRedirectPromise(){}
  }
  try {
    const load=()=>new Function('PublicClientApplication','InteractionRequiredAuthError',source+'\nreturn {delegatedMailToken,microsoftMailConnectionState};')(BrowserClient,InteractionRequired);
    await run(load);
  } finally { if(previous===undefined) delete globalThis.__DASHBOARD_CONFIG__;else globalThis.__DASHBOARD_CONFIG__=previous; }
}
test('reopening reuses only the correct cached mailbox, with silent expiry renewal', async()=>{
  const accounts=[{username:'other@example.test'},{username:'finance@example.test'}];
  let n=0;
  await withMailClient({getAllAccounts:()=>accounts,acquireTokenSilent:async({account})=>{
    assert.equal(account,accounts[1]);return {account,accessToken:'renewed'+(++n),expiresOn:new Date(Date.now()+600000)};
  }},async load=>{
    assert.equal(await load().delegatedMailToken('finance@example.test'),'renewed1');
    assert.equal(await load().delegatedMailToken('FINANCE@example.test'),'renewed2');
    assert.equal(await load().delegatedMailToken('',{interactive:false}),'');
    assert.equal(await load().delegatedMailToken('missing@example.test',{interactive:false}),'');
  });
});
test('network failure stays temporary, consent alone allows a popup, wrong identity is rejected',async()=>{
  let popups=0,code='network_error';
  const account={username:'finance@example.test'};
  await withMailClient({getAllAccounts:()=>[account],acquireTokenSilent:async()=>{throw {errorCode:code}},
    acquireTokenPopup:async()=>{popups++;return {accessToken:'other',account:{username:'other@example.test'}}}
  },async load=>{
    const {delegatedMailToken,microsoftMailConnectionState}=load();
    assert.equal(await microsoftMailConnectionState(account.username),'temporary');
    await assert.rejects(delegatedMailToken(account.username),{mailStatus:'temporary'});
    code='interaction_required';
    assert.equal(await microsoftMailConnectionState(account.username),'reconnect_required');
    assert.equal(popups,0);
    await assert.rejects(delegatedMailToken(account.username),{mailStatus:'account_mismatch'});
    assert.equal(popups,1);
  });
});
test('MS SSO restores a missing browser cache silently without using an unrelated account',async()=>{
  await withMailClient({getAllAccounts:()=>[{username:'other@example.test'}],ssoSilent:async({loginHint})=>({account:{username:loginHint},accessToken:'restored'})},
    async load=>assert.equal(await load().delegatedMailToken('finance@example.test',{interactive:false}),'restored'));
});
