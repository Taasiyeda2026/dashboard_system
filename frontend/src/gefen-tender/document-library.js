import { zipSync } from 'fflate';

const mime = {
  pdf: 'application/pdf',
  txt: 'text/plain;charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html;charset=utf-8',
};
const ext = f => f.path.split('.').pop().toLowerCase();
const safePath = path => typeof path === 'string' && !/[\\\x00-\x1f]/.test(path)
  && path.split('/').every(segment => segment && !['..','.','__proto__','constructor','prototype'].includes(segment));

export function libraryFiles(files, id, question = '') {
  return files.filter(f => (!id || f.program_ids.includes(id)) &&
    (!question || f.question_ids.includes(question)));
}

export async function fetchLibraryFiles(rpc, files) {
  if (!files.length) throw new Error('אין קבצים להורדה');
  const byDigest = new Map();
  for (const f of files) {
    if (!safePath(f.path) || !mime[ext(f)] || !/^[0-9a-f]{64}$/.test(f.digest))
      throw new Error('רשומת מסמך לא תקינה');
    byDigest.set(f.digest, f);
  }
  const digests = [...byDigest.keys()];
  const result = new Map();
  for (let i=0; i<digests.length; i+=12) {
    const batch = digests.slice(i, i+12);
    const {data,error} = await rpc('gefen_tender_file_download', {p_digests: batch});
    if (error || !Array.isArray(data)) throw new Error('ההורדה נכשלה. יש לבדוק הרשאות וחיבור.');
    for (const {digest,body} of data) {
      if (!batch.includes(digest)) throw new Error('התקבל קובץ לא צפוי');
      const bytes = Uint8Array.from(atob(body), c=>c.charCodeAt(0));
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x=>x.toString(16).padStart(2,'0')).join('');
      if (hash !== digest || bytes.length !== byDigest.get(digest).size_bytes)
        throw new Error('בדיקת שלמות הקובץ נכשלה');
      result.set(digest, bytes);
    }
    if (batch.some(key => !result.has(key))) throw new Error('חסר מסמך. ההורדה נעצרה כדי למנוע תיק חלקי.');
  }
  return files.map(f => ({...f,bytes:result.get(f.digest)}));
}

export function libraryZip(files) {
  const contents = Object.create(null);
  for (const file of files) {
    const key = file.edition+'/'+file.path;
    if (!safePath(key) || Object.hasOwn(contents,key)) throw new Error('נתיב לא תקין או כפול');
    contents[key] = file.bytes;
  }
  return zipSync(contents, {level:0});
}

export function mountLibrary(host, {rpc, rows, download, esc, programId=''}) {
  const programs = rows.filter(r=>r.kind==='program');
  const state = {id:programId, question:'', format:'', search:'', files:null};
  const button = (id,text) => `<button type="button" data-lib-action="${id}">${text}</button>`;
  host.innerHTML = `<div class="gt-toolbar">${button('load','פתיחת מרכז התוצרים')}<span role="status" data-lib-status></span></div><div data-lib-body></div>`;
  const body = host.querySelector('[data-lib-body]');
  const status = host.querySelector('[data-lib-status]');
  function list() {
    const shown=libraryFiles(state.files,state.id,state.question)
      .filter(f=>(!state.format||ext(f)===state.format) && f.path.toLowerCase().includes(state.search));
    body.querySelector('[data-lib-list]').innerHTML = `<p>${shown.length} מסמכים • הורדת התיק כוללת גם קבצים מחוץ לסינון</p>`+
      shown.map(f=>{
        const row=programs.find(r=>r.id===(state.id||f.program_ids[0]));
        const outdated = row && f.revisions[row.id]!=null && Number(f.revisions[row.id])!==Number(row.revision);
        const refs=f.question_ids;
        return `<article><div><strong>${esc(f.path.split('/').at(-1))}</strong>
          <small>${esc(f.path.split('/').slice(0,-1).join(' › '))} · ${esc(f.edition)} · ${esc(f.status)} ${outdated?'• הרשומה השתנתה מאז ההפקה':''}</small>
          ${refs.length?`<small>שאלות • ${esc(refs.length>5?refs[0]+' … '+refs.at(-1):refs.join(', '))}</small>`:''}</div>
          ${button(String(state.files.indexOf(f)),'הורדת '+ext(f).toUpperCase())}</article>`;
      }).join('');
  }
  function filters() {
    const options = (items,val) => items.map(([k,v])=>`<option value="${esc(k)}" ${k===val?'selected':''}>${esc(v)}</option>`).join('');
    const files=libraryFiles(state.files,state.id);
    const questions=[...new Set(files.flatMap(f=>f.question_ids))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
    body.innerHTML=`<div class="gt-toolbar">
      ${programId?'':`<label>תוכנית <select data-lib="id">${options([['','כל התוכניות'],...programs.map(r=>[r.id,r.title])],state.id)}</select></label>`}
      <label>שאלה <select data-lib="question">${options([['','כל השאלות'],...questions.map(q=>[q,q])],state.question)}</select></label>
      <label>סוג <select data-lib="format">${options([['','כל הסוגים'],...[...new Set(files.map(ext))].map(v=>[v,v.toUpperCase()])],state.format)}</select></label>
      <input type="search" placeholder="חיפוש מסמך" aria-label="חיפוש מסמך" data-lib="search" value="${esc(state.search)}">
      ${button('zip',state.id?'הורדת תיק התוכנית ZIP':'הורדת כל התוצרים ZIP')}</div><div data-lib-list></div>`;
    list();
  }
  host.oninput = host.onchange = ev => {
    ev.stopPropagation();
    const key=ev.target.dataset.lib;
    if(!key || (ev.type==='change' && key==='search') || (ev.type==='input' && key!=='search'))return;
    state[key]=key==='search'?ev.target.value.trim().toLowerCase():ev.target.value;
    if(key==='id'){state.question='';state.format='';filters();}
    else list();
  };
  host.onclick=async ev=>{
    ev.stopPropagation();
    const target=ev.target.closest('[data-lib-action]');
    if (!target || host.getAttribute('aria-busy')==='true') return;
    const action=target.dataset.libAction;
    host.setAttribute('aria-busy','true');
    host.querySelectorAll('button,input,select').forEach(el=>el.disabled=true);
    status.textContent='טוען…';
    try {
      if(action==='load'){
        const {data,error}=await rpc('gefen_tender_file_index');
        if(error||!Array.isArray(data))throw new Error('לא ניתן לטעון את התוצרים. יש לבדוק הרשאות וחיבור.');
        state.files=data;
        if(!host.isConnected)return;
        filters();
        target.textContent='רענון התוצרים';
        status.textContent='';
        return;
      }
      const zip=action==='zip';
      const files=await fetchLibraryFiles(rpc,zip?libraryFiles(state.files,state.id):[state.files[Number(action)]]);
      if(!host.isConnected)return;
      const title=programs.find(r=>r.id===state.id)?.title||'כל התוכניות';
      if(zip)download(libraryZip(files),title+' - גפן 2027.zip','application/zip');
      else download(files[0].bytes, files[0].path.split('/').at(-1),mime[ext(files[0])]);
      status.textContent='אומתו '+files.length+' קבצים להורדה';
    } catch(e) {
      status.textContent=e.message||'ההורדה נכשלה';
    } finally {
      host.removeAttribute('aria-busy');
      host.querySelectorAll('button,input,select').forEach(el=>el.disabled=false);
    }
  };
}

// Reuse the authenticated index and verified download path for inline attachments.
export async function attachQuestionFiles(host, { programId, index, rpc, download }) {
  const targets = host.querySelectorAll('[data-question-files]');
  if (!targets.length) return;
  const files = await index();
  if (!host.isConnected) return;
  for (const target of targets) {
    if (!files) {
      target.textContent = 'מרכז המסמכים אינו זמין';
      continue;
    }
    const matches = libraryFiles(files, programId, target.dataset.questionFiles);
    for (const file of new Map(matches.map(f => [f.digest, f])).values()) {
      const button = document.createElement('button');
      button.type = 'button';
      const name = file.path.split('/').at(-1);
      button.textContent = name + ' · ' + file.status;
      button.onclick = async () => {
        button.disabled = true;
        try {
          const [result] = await fetchLibraryFiles(rpc, [file]);
          download(result.bytes, name, mime[ext(file)]);
        } catch (error) {
          button.textContent = name + ' · ' + error.message;
        } finally { button.disabled = false; }
      };
      target.append(button);
    }
  }
}
