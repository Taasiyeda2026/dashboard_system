import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { libraryFiles, fetchLibraryFiles, libraryZip } from '../frontend/src/gefen-tender/document-library.js';

function file(i) {
  const bytes = Buffer.from('מסמך '+i);
  const digest = createHash('sha256').update(bytes).digest('hex');
  return {edition:'מקור',path:'תיק/'+i+'.pdf',digest,program_ids:['a'],question_ids:['112.6'],size_bytes:bytes.length,bytes};
}
test('library filters by record and question and verifies each distinct file once', async () => {
  const files=Array.from({length:13},(_,i)=>file(i));
  files.push({...files[0],path:'הפניה נוספת.pdf'});
  assert.equal(libraryFiles(files,'b').length,0);
  assert.equal(libraryFiles(files,'a','112.7').length,0);
  assert.equal(libraryFiles(files,'a','112.6').length,14);
  const calls=[];
  const rpc=async (name,{p_digests})=>{
    assert.equal(name,'gefen_tender_file_download');
    calls.push(p_digests.length);
    return {data:p_digests.map(digest=>({digest,body:files.find(f=>f.digest===digest).bytes.toString('base64')})).reverse()};
  };
  const zip=unzipSync(libraryZip(await fetchLibraryFiles(rpc,files)));
  assert.deepEqual(calls,[12,1]);
  assert.equal(Object.keys(zip).length,14);
  for(const f of files)assert.deepEqual(Buffer.from(zip[f.edition+'/'+f.path]),f.bytes);
});
test('denied, incomplete, corrupted or unsafe downloads cannot produce a partial dossier', async ()=>{
  const f=file(0);
  for(const result of [{error:{code:'42501'}},{data:[]},{data:[{digest:f.digest,body:'YWJj'}]}]){
    await assert.rejects(fetchLibraryFiles(async()=>result,[f]));
  }
  await assert.rejects(fetchLibraryFiles(null,[{...f,path:'../x.pdf'}]),/תקינה/);
  assert.throws(()=>libraryZip([f,f]),/כפול/);
});
