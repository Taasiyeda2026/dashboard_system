// Only an activity returned by the existing instructor authorization can show the controls.
export async function bindResearchMeeting(host, request) {
  if (!host || host.dataset.bound) return;
  host.dataset.bound='true';
  const id=host.dataset.journeyActivity;
  let current;
  try { current=await request(id,'status'); } catch { return; }
  if(!host.isConnected || !current?.groups?.length)return;
  host.hidden=false;
  function add(tag,text,cls=''){
    const el=document.createElement(tag);
    el.className=cls;el.textContent=text;host.append(el);return el;
  }
  function render(message=''){
    host.replaceChildren();
    add('h3','פורצות דרך · מרחב החקר');
    add('p',(current.meeting?'מפגש פתוח '+current.meeting+' · '+new Date(current.opened).toLocaleString('he-IL'):'טרם נפתח מפגש')+' · '+current.groups.length+' קבוצות');
    const select=add('select','');
    select.setAttribute('aria-label','מפגש לכל הכיתה');
    ['1–6 · אפיון','7 · הכרעה','8–9 · חקר והדמיה','10–11 · משוב ושיפור','12 · חשיבה כלכלית','11 ו־13 · שיפור ומיתוג','14 · פיץ׳','אירוע · תצוגה בלבד'].forEach((s,i)=>{
      if(i+6>=(current.meeting||6))select.add(new Option('מפגש '+(i+6)+' · '+s,i+6));
    });
    const status=add('p',message);status.role='status';
    function action(label,op){
      const button=add('button',label,'ds-btn ds-btn--primary');
      button.type='button';
      button.onclick=async()=>{
        host.querySelectorAll('button,select').forEach(el=>el.disabled=true);
        try {
          const result=await request(id,op,Number(select.value));
          if(!host.isConnected)return;
          current=result;
          render(op==='open'?'שלבי המפגש נפתחו':'ההקצאה נשמרה');
        }catch {
          status.textContent='הפעולה לא אושרה. בדקו הרשאה וזכאות הקבוצות.';
          host.querySelectorAll('button,select').forEach(el=>el.disabled=false);
        }
      };
    }
    action('פתיחת שלבי המפגש לכל הקבוצות','open');
    if(current.meeting>=9 && current.meeting<13 && !current.groups.some(g=>g.assigned)) {
      const ring=current.groups.filter(g=>g.visual).map(g=>g.number);
      if(ring.length>=2){
        add('p','מעגל משוב מוצע · '+[...ring,ring[0]].join(' ← '));
        action('הקצאת משוב לכל הקבוצות הזכאיות','assign');
      } else add('p','להקצאת משוב נדרשות לפחות שתי קבוצות עם הדמיות מוכנות.');
    }
    const list=add('ul','');
    for(const g of current.groups){
      const row=document.createElement('li');
      row.textContent='קבוצה '+g.number+' · '+(g.sent?'משוב נשלח':g.assigned?'הוקצה משוב':g.visual?'הדמיות מוכנות':g.partial?'חקר חלקי':g.research?'חקר מוכן':g.go?'התקבל GO':'טרם התקבל GO');
      list.append(row);
    }
  }
  render();
}
