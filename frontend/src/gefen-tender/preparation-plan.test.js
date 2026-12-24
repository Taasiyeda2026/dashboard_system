import test from 'node:test';
import assert from 'node:assert/strict';
import { preparationRows, preparationAssociations, explicitSelection, explicitlySelected, exportScopes } from './preparation-plan.js';
const row=(id,number,associations=[],archive_2027=false)=>({id,kind:'program',title:id,payload:{number,associations,archive_2027}});
test('approved plan has 19 distinct programs and six rights-only entries',()=>{
 const rows=preparationRows([]);
 assert.equal(rows.filter(x=>x.group!=='rights').length,19);
 assert.equal(rows.filter(x=>x.group==='rights').length,6);
 assert.equal(new Set(rows.map(x=>x.id)).size,25);
});
test('renaming and archive flags do not duplicate or substitute identities',()=>{
 const old=row('p-67861',67861), google=row('p-new-google-ai',null), bio=row('p-new-bio-advanced-innovation-lab',null,[],true);
 const active=preparationRows([old,google,bio]);
 assert.equal(active.find(x=>x.id==='3604').row,null);
 assert.equal(active.find(x=>x.id===bio.id).row,bio);
 assert.deepEqual(preparationRows([old,google,bio],true).map(x=>x.id),['67861',google.id]);
});
test('preparation does not mark proposed or old statuses selected',()=>{
 const p=row('p-960',960,[{code:112,status:'חידוש / תוכנית חדשה',questions:[{answer:'existing'}]}]);
 const scopes=preparationAssociations(p);
 assert.equal(scopes.filter(explicitlySelected).length,0);
 const next=explicitSelection(p.payload,112);
 assert.equal(next.associations[0].submission_selected,true);
 assert.deepEqual(next.associations[0].questions,p.payload.associations[0].questions);
 assert.equal(explicitlySelected(explicitSelection(next,112).associations[0]),false);
 assert.equal(p.payload.associations[0].submission_selected,undefined);
});
test('bulk export excludes legacy selections, archived duplicates and unsupported templates',()=>{
 const p=row('p-960',960,[{code:112,status:'להגיש'},{code:114,submission_selected:true},{code:706,submission_selected:true},{code:116,submission_selected:true}]);
 assert.deepEqual(exportScopes(p,'selected'),[114]);
 assert.deepEqual(exportScopes(p,'draft'),[112,114]);
 assert.deepEqual(exportScopes(p,'selected',112),[]);
 assert.deepEqual(exportScopes(p,'draft',112),[112]);
 assert.deepEqual(exportScopes(row('p-67861',67861,[{code:112,submission_selected:true}]),'selected'),[]);
 assert.deepEqual(exportScopes(row('p-2639',2639,[{code:112,submission_selected:true}]),'draft'),[]);
});
