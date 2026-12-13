import { escapeHtml as e } from "./shared/html.js";
const money = (n) =>
  Number(n).toLocaleString("he-IL", { style: "currency", currency: "ILS" });
const reasons = {
  owner: "נדרש חיבור לתיבת המפיק המקורי",
  connection: "נדרש חיבור Microsoft",
  program: "נתוני התוכניות או הסכומים אינם תואמים",
  allocation: "לא ניתן לשייך את התקבולים לפעילויות באופן חד־משמעי",
  no_recipients: "חסרים נמענים מאומתים",
  stale_plan: "נתוני החשבון השתנו. יש לפתוח מחדש",
  pdf: "אימות ה־PDF נכשל",
  old_draft: "נדרשת בדיקת הטיוטה הישנה",
  mail_group_conflict: "יש לבדוק את התאמת הנמענים ואת קבוצת הטיוטה",
  uncertain: "יש לבדוק את הטיוטה הקיימת ב־Outlook",
  size: "הקבצים גדולים מדי לטיוטה אחת",
  dispatch_in_progress: "החשבון כבר בטיפול",
};
export async function executeGefenBatch(rows, invoke, progress) {
  const result = { accounts: 0, documents: 0, drafts: 0, exceptions: [] },
    groups = new Map();
  for (const row of rows) {
    if (row.problem) {
      result.exceptions.push(row.number + " · " + reasons[row.problem]);
      continue;
    }
    if (!row.pending) {
      progress("הפקת חשבונות · " + row.number);
      try {
        const { documents } = await invoke({ plan: row });
        result.accounts++;
        result.documents += documents;
      } catch (error) {
        result.exceptions.push(
          row.number +
            " · " +
            (reasons[error.message] || "ההפקה לא אומתה. יש לרענן ולבדוק"),
        );
        continue;
      }
    }
    const key = row.group || row.payer;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const group of groups.values()) {
    progress("הכנת טיוטה · " + group[0].customer);
    try {
      result.drafts += (await invoke({ ids: group.map((x) => x.id) })).drafts;
    } catch (error) {
      result.exceptions.push(
        group.map((x) => x.number).join(", ") +
          " · החשבונות פוצלו, הטיוטה ממתינה להשלמה · " +
          (reasons[error.message] || "אפשר לנסות שוב"),
      );
    }
  }
  return result;
}
export async function openGefenDialog(api, reload) {
  const dialog = document.createElement("dialog");
  dialog.dir = "rtl";
  dialog.style.cssText =
    "width:min(960px,95vw);max-height:90dvh;border:0;border-radius:16px;padding:24px;color:inherit";
  dialog.setAttribute("aria-labelledby", "gefen-title");
  document.body.append(dialog);
  dialog.innerHTML =
    '<h2 id="gefen-title">פיצול חשבונות גפ״ן</h2><div role="status">טוען חשבונות…</div><section></section><button class="ds-btn ds-btn--ghost">סגירה</button>';
  const status = dialog.querySelector("[role=status]"),
    body = dialog.querySelector("section"),
    close = dialog.querySelector("button");
  let busy = false;
  close.onclick = () => dialog.close();
  dialog.oncancel = (ev) => {
    if (busy) ev.preventDefault();
  };
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  let rows;
  try {
    rows = await api.financeGefenCandidates();
  } catch {
    status.textContent = "טעינת החשבונות נכשלה";
    return;
  }
  status.textContent = rows.length ? "" : "אין חשבונות הממתינים לפיצול";
  if (!rows.length) return;
  rows.sort((a, b) => Number(a.paid > 0) - Number(b.paid > 0));
  body.innerHTML =
    '<label><input type="checkbox" data-all> בחירת כל החשבונות הזמינים</label>' +
    [false, true]
      .map((paid) => {
        const subset = rows.filter((r) => r.paid > 0 === paid);
        if (!subset.length) return "";
        return (
          "<h3>" +
          (paid ? "חשבונות עם תקבולים" : "ממתינים לתשלום") +
          "</h3>" +
          subset
            .map((r) => {
              const gap =
                Math.round(r.total * 100) -
                r.parts.reduce((a, p) => a + Math.round(p.amount * 100), 0);
              if (gap) r.problem = "program";
              return `<div class="ds-fin-payer"><label><input type="checkbox" value="${e(r.id)}" data-row ${r.problem ? "disabled" : ""}>
 <strong>${e(r.customer)} · ${e(r.number)}</strong> · ${money(r.total)} · ${r.parts.length} תוכניות · ${paid ? (r.paid === r.total ? "שולם במלואו" : "שולם חלקית · " + money(r.paid)) : "ממתין לתשלום"}
 ${r.pending ? " · פוצל, נותר להכין טיוטה" : ""}</label>
 <div>${r.parts.map((p) => "תוכנית " + e(p.program) + " · " + money(p.amount)).join(" &nbsp; | &nbsp; ")}
 <strong style="color:${r.problem ? "#a12c27" : "#096b46"}">${r.problem ? reasons[r.problem] : "✓ פער " + money(gap / 100)}</strong></div></div>`;
            })
            .join("")
        );
      })
      .join("") +
    '<footer style="position:sticky;bottom:0;background:white;padding-block:12px"><strong></strong> <button disabled class="ds-btn ds-btn--primary">בצע פיצול והכן טיוטת מייל</button></footer>';
  const boxes = [...body.querySelectorAll("[data-row]:enabled")],
    all = body.querySelector("[data-all]"),
    run = body.querySelector("button");
  const selected = () =>
    rows.filter((r) => boxes.some((b) => b.checked && b.value === r.id));
  body.onchange = ({ target }) => {
    const group = rows.find((r) => r.id === target.value)?.group;
    for (const b of boxes)
      if (
        target === all ||
        (group && rows.find((r) => r.id === b.value).group === group)
      )
        b.checked = target.checked;
    const list = selected();
    all.checked = list.length === boxes.length;
    all.indeterminate = list.length > 0 && !all.checked;
    run.disabled = !list.length;
    body.querySelector("footer strong").textContent =
      "נבחרו " +
      list.length +
      " · " +
      money(list.reduce((a, r) => a + r.total, 0));
  };
  run.onclick = async () => {
    if (busy) return;
    const list = selected(),
      count = list.filter((x) => !x.pending).length;
    if (
      !list.length ||
      !window.confirm(
        count
          ? "לפצל " +
              count +
              " חשבונות ולבטל את המקוריים לאחר אימות המסמכים? המיילים יישמרו כטיוטות."
          : "להשלים את הטיוטות ב־Outlook?",
      )
    )
      return;
    busy = true;
    close.disabled = true;
    run.disabled = true;
    try {
      const invoke = await api.financeGefenSession();
      body.replaceChildren();
      const result = await executeGefenBatch(
        list,
        invoke,
        (t) => (status.textContent = t),
      );
      status.textContent = `פוצלו ${result.accounts} חשבונות · ${result.documents} מסמכים חדשים · ${result.drafts} טיוטות`;
      const errors = result.exceptions.concat(
        rows
          .filter((x) => x.problem)
          .map((x) => x.number + " · " + reasons[x.problem]),
      );
      if (errors.length)
        body.innerHTML =
          "<h3>לטיפול נוסף</h3>" +
          errors.map((t) => "<p>" + e(t) + "</p>").join("");
      await reload().catch(() => {
        status.textContent += " · נדרש רענון";
      });
    } catch {
      status.textContent = "יש להתחבר ל־Microsoft כדי להמשיך";
      run.disabled = false;
    } finally {
      busy = false;
      close.disabled = false;
    }
  };
}
