/** Course assignment only. Other idea settings are preserved by the server. */
import { escapeHtml } from '../screens/shared/html.js';
import { showToast } from '../screens/shared/toast.js';
import { ideasApi } from './api.js';
import { ensureActivityIdeasStyles } from './styles.js';
import { cleanTrackingFunding } from './logic.js';

const text = node => String(node?.textContent || '').replace(/\s+/g,' ').trim();
export function visibleActivityRows(root) {
  return [...root.querySelectorAll('.ds-activities-row[data-row-id]')].filter(tr =>
    (tr.dataset.ideaType || text(tr.querySelector('.ds-activities-program-type'))) === 'course' ||
    (!tr.dataset.ideaType && text(tr.querySelector('.ds-activities-program-type')) === 'קורסים')
  ).map(tr => ({
    row_id:tr.dataset.rowId, course:text(tr.querySelector('.ds-activities-program-name')),
    school:text(tr.querySelector('.ds-activities-col--school')),
    instructor:text(tr.querySelector('.ds-activities-col--instructor')),
    funding:cleanTrackingFunding(tr.dataset.ideaFunding), manager:tr.dataset.ideaManager || '',
    grade:tr.dataset.ideaGrade || ''
  })).filter(row=>row.row_id);
}

// Retain the pure helper for compatibility with existing callers/tests.
export function buildChanges({single,required,due,topic,template}) {
  const changes={};
  if(required==='yes')changes.is_required=true;
  else if(required==='no')changes.is_required=false;
  if(single||due)changes.due_date=due||null;
  if(single||topic)changes.required_topic=topic||null;
  if(template)changes.template_key=template;
  return changes;
}

function dialogHtml(rows) {
  const distinct = values => [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'he'));
  const select=(key,label,values)=>`<label class="ai-assign-filter"><span>${label}</span><select class="ds-input" data-cfg-filter="${key}"><option value="">הכל</option>${values.map(v=>`<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('')}</select></label>`;
  return `<div class="ai-cfg ai-assign" dir="rtl">
    <p class="ai-form-hint">בחרו קורסים והוסיפו או הסירו אותם מממשק אישור הרעיונות.</p>
    <div class="ai-assign-filters">
      ${select('course','קורס',distinct(rows.map(r=>r.course)))}
      ${select('funding','מימון',distinct(rows.flatMap(r=>r.funding.split(' · '))))}
      ${select('manager','מנהל פעילות',distinct(rows.map(r=>r.manager)))}
      <label class="ai-assign-filter"><span>משויך להגשה</span><select class="ds-input" data-cfg-filter="required"><option value="">הכל</option><option value="yes">כן</option><option value="no">לא</option></select></label>
    </div>
    <div class="ai-cfg__tools"><input type="search" class="ds-input" data-cfg-search placeholder="חיפוש בית ספר, קורס או מדריך" aria-label="חיפוש"><span class="ai-muted" data-cfg-count>0 נבחרו</span></div>
    <div class="ai-assign-list">
      <table class="ai-assign-table"><thead><tr><th><input type="checkbox" data-cfg-all aria-label="בחירת כל התוצאות"></th><th>בית ספר וקורס</th><th>מדריך / מנהל</th><th>מימון</th><th>משויך</th></tr></thead><tbody>
      ${rows.map(r=>`<tr data-cfg-item data-row-id="${escapeHtml(r.row_id)}"><td><input type="checkbox" data-cfg-row value="${escapeHtml(r.row_id)}" aria-label="בחירת ${escapeHtml(r.school+' '+r.course+' '+r.grade)}"></td><td><strong>${escapeHtml(r.school||'—')}</strong><small>${escapeHtml([r.course,r.grade].filter(Boolean).join(' · '))}</small></td><td>${escapeHtml(r.instructor||'—')}<small>${escapeHtml(r.manager||'—')}</small></td><td>${escapeHtml(r.funding||'—')}</td><td><span data-cfg-status></span></td></tr>`).join('')}
      </tbody></table><p data-cfg-empty class="ai-cfg-empty" hidden>אין קורסים תואמים</p>
    </div></div>`;
}

export async function openActivityIdeasSettings({ui,root}) {
  const rows=visibleActivityRows(root);
  await ensureActivityIdeasStyles();
  const settings=rows.length ? await ideasApi.getSettings(rows.map(r=>r.row_id)) : [];
  const byRow=new Map((settings||[]).map(r=>[r.row_id,r]));
  ui.openModal({title:'שיוך קורסים להגשת רעיונות',modalClass:'ai-cfg-modal',content:dialogHtml(rows),
    actions:'<button type="button" class="ds-btn ds-btn--primary" data-cfg-add>הוספה להגשה</button><button type="button" class="ds-btn" data-cfg-remove>הסרה מהגשה</button><button type="button" class="ds-btn ds-btn--ghost" data-ui-close-modal>סגירה</button>'});
  const scope=document.querySelector('.ds-modal__content .ai-assign');
  if(!scope)return;
  const modal=scope.closest('.ds-modal')||document;
  const add=modal.querySelector('[data-cfg-add]'),remove=modal.querySelector('[data-cfg-remove]');
  const items=[...scope.querySelectorAll('[data-cfg-item]')];
  const rowMap=new Map(rows.map(r=>[r.row_id,r]));
  const required=id=>Boolean(byRow.get(id)?.is_required);
  const visible=()=>items.filter(item=>!item.hidden);
  const checked=()=>visible().filter(item=>item.querySelector('[data-cfg-row]').checked).map(item=>item.dataset.rowId);
  const all=scope.querySelector('[data-cfg-all]');
  let busy=false;
  function sync(){
    const ids=checked(),shown=visible();
    scope.querySelector('[data-cfg-count]').textContent=`${ids.length} נבחרו · ${shown.length} קורסים`;
    all.disabled=busy||!shown.length; all.checked=shown.length>0&&ids.length===shown.length;all.indeterminate=ids.length>0&&ids.length<shown.length;
    add.disabled=busy||!ids.some(id=>!required(id));remove.disabled=busy||!ids.some(required);
    scope.querySelector('[data-cfg-empty]').hidden=shown.length>0;
    for(const item of items){const yes=required(item.dataset.rowId);const status=item.querySelector('[data-cfg-status]');status.textContent=yes?'כן':'לא';status.className=yes?'ai-assign-yes':'ai-assign-no';}
  }
  function filter(){
    const q=scope.querySelector('[data-cfg-search]').value.trim().toLocaleLowerCase('he');
    const get=key=>scope.querySelector(`[data-cfg-filter="${key}"]`).value;
    for(const item of items){
      const r=rowMap.get(item.dataset.rowId);
      item.hidden=Boolean((get('course')&&r.course!==get('course'))||(get('funding')&&!r.funding.split(' · ').includes(get('funding')))||(get('manager')&&r.manager!==get('manager'))||(get('required')&&(required(r.row_id)?'yes':'no')!==get('required'))||(q&&![r.school,r.course,r.instructor,r.manager,r.grade].some(v=>String(v||'').toLocaleLowerCase('he').includes(q))));
      if(item.hidden)item.querySelector('[data-cfg-row]').checked=false;
    }
    scope.querySelector('.ai-assign-list').scrollTop=0;sync();
  }
  scope.addEventListener('change',e=>{
    if(e.target.matches('[data-cfg-filter]'))filter();
    else if(e.target===all){visible().forEach(item=>item.querySelector('[data-cfg-row]').checked=all.checked);sync();}
    else if(e.target.matches('[data-cfg-row]'))sync();
  });
  scope.querySelector('[data-cfg-search]').addEventListener('input',filter);
  async function apply(yes){
    if(busy)return;
    const ids=checked().filter(id=>required(id)!==yes);if(!ids.length)return;
    busy=true;sync();
    try {
      await ideasApi.setSettings(ids,{is_required:yes});
      const updated=await ideasApi.getSettings(ids);
      for(const r of updated||[])byRow.set(r.row_id,r);
      const count=ids.filter(id=>required(id)===yes).length;
      showToast(`${yes?'נוספו':'הוסרו'} ${count} מתוך ${ids.length} קורסים`,count===ids.length?'success':'error');
      for(const item of items)item.querySelector('[data-cfg-row]').checked=false;
    }catch(error){showToast(error?.message||'שגיאה','error',6000);}
    finally{busy=false;filter();}
  }
  add.addEventListener('click',()=>void apply(true));remove.addEventListener('click',()=>void apply(false));sync();
}
