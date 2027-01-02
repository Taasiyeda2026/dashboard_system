// Only an activity returned by the existing instructor authorization can show the controls.
export async function bindResearchMeeting(host, request) {
  if (!host || host.dataset.bound) return;
  host.dataset.bound='true';
  const id=host.dataset.journeyActivity;
  let current;
  try { current=await request(id,'status'); } catch { current=null; }
  if(!current?.groups?.length){
    try {current=await request(id,'space_status');} catch {return;}
  }
  if(!host.isConnected || !current?.groups?.length)return;
  host.hidden=false;
  function add(tag,text,cls=''){
    const el=document.createElement(tag);
    el.className=cls;el.textContent=text;host.append(el);return el;
  }
  function render(message=''){
    host.replaceChildren();
    const space=current.course==='spacetech';
    add('h3',space?'ספין־אוף · מרחב החקר':'פורצות דרך · מרחב החקר');
    add('p',(current.meeting?'מפגש פתוח '+current.meeting+' · '+new Date(current.opened).toLocaleString('he-IL'):'טרם נפתח מפגש')+' · '+current.groups.length+' קבוצות');
    const select=add('select','');
    select.setAttribute('aria-label','מפגש לכל הכיתה');
    const start=space?5:6;
    const stages=space?['01–02 · בעיה וטכנולוגיות החלל','03 · רעיונות ובחירה','04–06 · אפיון, משוב וסיכום','07–08 · פוסטר והמחשה','09–10 · פיץ׳ ותרגול']:['1–6 · אפיון','7 · הכרעה','8–9 · חקר והדמיה','10–11 · משוב ושיפור','12 · חשיבה כלכלית','11 ו־13 · שיפור ומיתוג','14 · פיץ׳','אירוע · תצוגה בלבד'];
    stages.forEach((s,i)=>{
      if(i+start>=(current.meeting||start))select.add(new Option('מפגש '+(i+start)+' · '+s,i+start));
    });
    const status=add('p',message);status.role='status';
    function action(label,op){
      const button=add('button',label,'ds-btn ds-btn--primary');
      button.type='button';
      button.onclick=async()=>{
        host.querySelectorAll('button,select').forEach(el=>el.disabled=true);
        try {
          const result=await request(id,space?'space_'+op:op,Number(select.value));
          if(!host.isConnected)return;
          current=result;
          render(op==='open'?'שלבי המפגש נפתחו':'ההקצאה נשמרה');
        }catch(error){
          status.textContent=error.message==='history'?'קיימת עבודה במפגש מתקדם יותר. בחרו מפגש שכולל אותה.':'הפעולה לא אושרה. בדקו הרשאה וזכאות הקבוצות.';
          host.querySelectorAll('button,select').forEach(el=>el.disabled=false);
        }
      };
    }
    if(current.meeting===13)select.hidden=true;
    else action('פתיחת שלבי המפגש לכל הקבוצות','open');
    const refresh=add('button','רענון מצב הקבוצות','ds-btn');
    refresh.type='button';
    refresh.onclick=async()=>{
      refresh.disabled=true;
      try{current=await request(id,space?'space_status':'status');if(host.isConnected)render();}
      catch{status.textContent='הרענון נכשל';refresh.disabled=false;}
    };
    if(space)return;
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
      if(!g.posterReady)continue;
      const result=document.createElement('button');
      result.type='button';result.className='ds-btn';
      result.textContent=g.pitchReady?'פוסטר ופיץ׳ סופיים':'פוסטר סופי';
      row.append(' · ',result);
      result.onclick=async()=>{
        result.disabled=true;
        try{
          const file=await request(id,'result',g.number);
          const bytes=Uint8Array.from(atob(file.pdf),c=>c.charCodeAt(0));
          const digest=await crypto.subtle.digest('SHA-256',bytes);
          if(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')!==file.checksum)throw Error();
          if(!row.isConnected)return;
          const box=document.createElement('section');
          const download=document.createElement('button');
          download.type='button';download.textContent='הורדת PDF · '+file.name;
          download.onclick=()=>{
            const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
            const link=document.createElement('a');link.href=url;link.download='poster-'+g.number+'.pdf';link.click();
            setTimeout(()=>URL.revokeObjectURL(url),30000);
          };
          box.append(download);
          if(file.pitch){
            const segments=JSON.parse(file.pitch.segments);
            for(let i=1;i<=5;i++){
              const text=document.createElement('p');text.textContent=file.pitch['part'+i];box.append(text);
              for(const unit of segments.filter(u=>u.section===i)){
                const line=document.createElement('div');
                line.textContent=[file.members[Number(unit.speaker)-1],unit.seconds+' שניות',unit.keywords,unit.transition].join(' · ');
                box.append(line);
              }
            }
          }
          const close=document.createElement('button');close.type='button';close.textContent='סגירה';
          close.onclick=()=>{box.remove();result.disabled=false;result.focus();};
          box.append(close);row.append(box);
        }catch{result.disabled=false;status.textContent='לא ניתן לפתוח את התוצר. רעננו את מצב הקבוצות.';}
      };
    }
  }
  render();
}
