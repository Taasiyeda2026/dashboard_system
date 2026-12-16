import {handleGefenSplit} from './gefen-split.ts';
import { handleInvoiceRevision, updateInvoiceDraft } from './revision-dispatch.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { PDFDocument, PDFFont, PDFPage, rgb } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import bidiFactory from "npm:bidi-js@1.0.3";

const cors = {
  "Access-Control-Allow-Origin": "*",
  // The browser's Supabase client always sends x-client-info. Without it Chrome
  // accepts OPTIONS but blocks the PDF POST before it reaches this function.
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage, x-microsoft-mail-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const clean = (value: unknown) => String(value ?? "").trim();
// Hebrew is placed explicitly from right to left in the PDF. Do not let
// fontkit re-run bidirectional layout on already-reversed mixed text.

// חשבונות עסקה - תשפז
// Site9 / Shared Documents / עידן - טוני / חשבונות עסקה - תשפז
const TRANSACTION_DRIVE_ID = "b!AtuGFxdZBk6FLP0KPlKdH27mOwNzeTRErL1YKP0yl5EP6fDqQimqQ4QpOG6yQbMh";
const TRANSACTION_FOLDER_ID = "01LT7GPE6FW7O7REM6WJBIXX6II2IDYTXM";

const money = (value: unknown) => `${Number(value || 0).toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₪`;
const date = (value: unknown) => {
  const match = clean(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : clean(value);
};
const base64 = (bytes: Uint8Array) => {
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
};

function recipientAddresses(value: unknown) {
  const unique = new Map<string, string>();
  for (const part of clean(value).split(/[;,]/)) {
    const email = clean(part);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    unique.set(email.toLowerCase(), email);
  }
  return [...unique.values()];
}

async function graphToken() {
  const tenant = clean(Deno.env.get("MS_TENANT_ID"));
  const client = clean(Deno.env.get("MS_CLIENT_ID"));
  const secret = clean(Deno.env.get("MS_CLIENT_SECRET"));
  if (!tenant || !client || !secret) throw new Error("graph_not_configured");
  const response = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client,
      client_secret: secret,
      grant_type: "client_credentials",
      scope: "https://graph.microsoft.com/.default"
    })
  });
  if (!response.ok) throw new Error("graph_auth_failed");
  return clean((await response.json()).access_token);
}

class GraphRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function graph(token: string, path: string, options: RequestInit = {}) {
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Prefer: 'IdType="ImmutableId"',
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  if (!response.ok) throw new GraphRequestError(response.status, `graph_request_failed:${response.status}:${(await response.text()).slice(0, 180)}`);
  return response.status === 204 ? null : response.json();
}

async function pdfHash(bytes: Uint8Array) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map((x) => x.toString(16).padStart(2, '0')).join('');
}
function invoiceSubject(base: string, numbers: string[]) {
  const suffix = [...new Set(numbers.map(clean).filter(Boolean))].join(', ');
  return base.replace(/\s*\|\s*מס[׳']\s+[^|]*$/u,'') + (suffix ? ' | מס׳ ' + suffix : '');
}
function reminderLines(account: any): string[] {
  return (account.previousBalances || []).map((entry: any) =>
    `חשבון ${clean(entry.number)}  |  תקופת חיוב ${clean(entry.period)}  |  יתרה לתשלום ${money(entry.balance)}`);
}
const reminderHeading = 'תזכורת ליתרות קודמות בפעילויות אלה בלבד (אינן כלולות בסכום החשבון הנוכחי)';
function draftContent(account: any) {
  const reminders = reminderLines(account);
  const note = reminders.length ? ['','',reminderHeading,...reminders].join('\n') : '';
  const periods = (account.finance_transaction_account_lines || []).map((l: any) => clean(l.performance_month)).filter(Boolean).sort();
  const period = periods.at(-1) || account.manual_draft?.source?.period || account.issue_date;
  const month = new Intl.DateTimeFormat('he-IL', {month:'long',year:'numeric',timeZone:'Asia/Jerusalem'})
    .format(new Date(`${clean(period).slice(0,7)}-15T12:00:00Z`));
  return {
    subject: invoiceSubject(`תעשיידע | חשבון עסקה – ${account.customer_name_snapshot} – ${month}`,[account.transaction_account_number]),
    body: {contentType:'Text',content:`שלום רב,\n\nמצורף חשבון עסקה עבור הפעילות שבוצעה במסגרת תוכניות תעשיידע.\n\n${account.collection_status==='paid' ? 'יתרת החשבון שולמה במלואה.' : 'נודה להסדרת התשלום בהתאם לפרטי החשבון.'}${note}\n\nבברכה,\nתעשיידע`}
  };
}
async function verifyDraft(token: string, mailbox: string, id: string, filename: string, hash: string, recipients: string[]) {
  const path = `/me/messages/${encodeURIComponent(id)}`;
  let message = await graph(token, `${path}?$select=id,isDraft,toRecipients,subject`);
  if (message.isDraft === false) return {id:message.id, isDraft:false};
  if (message.isDraft !== true) throw new Error('draft_state_verification_failed');
  const actual = recipientAddresses((message.toRecipients || []).map((r: any) => r.emailAddress?.address).join(';')).map(x=>x.toLowerCase()).sort();
  const expected = recipients.map(x=>x.toLowerCase()).sort();
  if (JSON.stringify(actual)!==JSON.stringify(expected)) {
    await graph(token,path,{method:'PATCH',body:JSON.stringify({toRecipients:recipients.map(address=>({emailAddress:{address}}))})});
    message = await graph(token, `${path}?$select=id,isDraft,toRecipients,subject`);
    if (message.isDraft !== true || JSON.stringify(recipientAddresses((message.toRecipients||[]).map((r:any)=>r.emailAddress?.address).join(';')).map(x=>x.toLowerCase()).sort())!==JSON.stringify(expected)) {
      throw new Error('draft_recipient_verification_failed');
    }
  }
  const attachments = await graph(token, `${path}/attachments`);
  let verified = false;
  for (const item of attachments.value || []) {
    if (item['@odata.type']!=='#microsoft.graph.fileAttachment' || item.contentType!=='application/pdf' || item.name!==filename || !item.contentBytes || item.isInline) continue;
    const bytes = Uint8Array.from(atob(item.contentBytes),(c)=>c.charCodeAt(0));
    if (await pdfHash(bytes)===hash) verified=true;
  }
  if (!verified) throw new Error('draft_pdf_verification_failed');
  const numbers = (attachments.value || []).flatMap((file:any) => {
    if(file.isInline || file.contentType!=='application/pdf') return [];
    const match = /^חשבון עסקה\s+([A-Za-z]*\d+)(?=\s|\.pdf$)/iu.exec(clean(file.name));
    return match ? [match[1]] : [];
  });
  if(numbers.length && message.subject) {
    const subject=invoiceSubject(message.subject,numbers);
    if(subject!==message.subject) await graph(token,path,{method:'PATCH',body:JSON.stringify({subject})});
  }
  return {id:message.id,isDraft:true};
}

function transactionTarget(supabaseUrl: string) {
  if (new URL(supabaseUrl).hostname === 'szinlhjuwyiyszdpsdop.supabase.co') {
    if (Deno.env.get('FINANCE_TEST_MODE') === 'true') throw new Error('finance_test_target_invalid');
    return { drive: TRANSACTION_DRIVE_ID, folder: TRANSACTION_FOLDER_ID, mailbox: '' };
  }
  const drive = clean(Deno.env.get('FINANCE_TEST_DRIVE_ID'));
  const folder = clean(Deno.env.get('FINANCE_TEST_FOLDER_ID'));
  const mailbox = clean(Deno.env.get('FINANCE_TEST_MAILBOX')).toLowerCase();
  if (Deno.env.get('FINANCE_TEST_MODE') !== 'true' || !drive || !folder || !mailbox || folder === TRANSACTION_FOLDER_ID) {
    throw new Error('finance_test_target_invalid');
  }
  return { drive, folder, mailbox };
}

async function validateTransactionFolder(token: string, drive: string, folder: string) {
  const item = await graph(
    token,
    `/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(folder)}?$select=id,name,folder,parentReference`
  );
  if (!item?.id || item.id !== folder || !item?.folder) throw new Error("transaction_sharepoint_folder_invalid");
  if (clean(item?.parentReference?.driveId) && clean(item.parentReference.driveId) !== drive) {
    throw new Error("transaction_sharepoint_folder_invalid");
  }
}

// pdf-lib/fontkit cannot reliably render a pre-reordered Hebrew + number string:
// it applies another bidi pass, reversing dates and dispersing glyphs. Place each
// Hebrew glyph explicitly RTL; leave contiguous Latin/numeric tokens in LTR order.
// This remains selectable/vector text in the PDF, not an image or screenshot.
function logicalRuns(value: unknown): string[] {
  return clean(value).match(/[A-Za-z0-9][A-Za-z0-9.,/@%:+\-]*|./gu) || [];
}
function logicalTextWidth(font: PDFFont, value: unknown, size: number): number {
  return logicalRuns(value).reduce((width, run) => width + font.widthOfTextAtSize(run, size), 0);
}
function drawLogicalRight(page: PDFPage, font: PDFFont, value: unknown, y: number, size: number, rightX: number, leftX: number, color = rgb(0.08, 0.12, 0.18)) {
  const runs = logicalRuns(value);
  const measured = logicalTextWidth(font, value, size);
  // Keep table values inside their actual column, rather than silently
  // overlapping the adjacent cell when a school or activity name is long.
  const effectiveSize = measured > rightX - leftX
    ? size * (rightX - leftX) / measured : size;
  let cursor = rightX;
  for (const run of runs) {
    cursor -= font.widthOfTextAtSize(run, effectiveSize);
    if (!run.trim()) continue;
    page.drawText(run, {
      x: cursor, y, size: effectiveSize, font,
      color
    });
  }
}
function drawRight(page: PDFPage, font: PDFFont, value: string, y: number, size = 9, rightX = 565) {
  drawLogicalRight(page, font, value, y, size, rightX, 30);
}
// Calculate wrapping once, then size each row to its real contents. Normal
// invoice rows stay compact; only long school/course names grow modestly.
function invoiceCellLines(font: PDFFont, value: string, width: number, size: number): string[] {
  const maxWidth = width - 10;
  const lines: string[] = [];
  for (const text of String(value ?? '').split('\n')) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && logicalTextWidth(font, candidate, size) > maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}
function invoiceRowHeight(font: PDFFont, values: string[], widths: number[], size = 8.5): number {
  const mostLines = Math.max(1, ...values.map((value, index) =>
    invoiceCellLines(font, value, widths[index], size).length));
  return 25 + (mostLines - 1) * 10.5;
}
function drawCell(page: PDFPage, font: PDFFont, value: string, x: number, y: number, width: number, size = 8.5, height = 25) {
  const parts = invoiceCellLines(font, value, width, size);
  const lineSpacing = 10.5;
  const firstBaseline = y + (height + (parts.length - 1) * lineSpacing) / 2 - 4;
  parts.forEach((line, index) =>
    drawLogicalRight(page, font, line, firstBaseline - index * lineSpacing, size, x + width - 5, x + 5));
}

function drawTableRow(page: PDFPage, font: PDFFont, values: string[], widths: number[], y: number, height = 24, fill = false) {
  let x = 565;
  values.forEach((value, index) => {
    const width = widths[index];
    x -= width;
    page.drawRectangle({
      x, y, width, height,
      borderWidth: 0.6,
      borderColor: rgb(0.72, 0.76, 0.8),
      ...(fill ? { color: rgb(0.95, 0.97, 0.98) } : {})
    });
    drawCell(page, font, value, x, y, width, fill ? 8.2 : 8.5, height);
  });
}


type InvoiceRenderRow = { category: string; name: string; school: string; authority: string; gefen: string; gefenFunding: boolean; quantity: number; hours: number; amount: number; unitPrice: number; hourlyPrice: number; dates: string[]; };
function isGefenInvoiceLine(line: any): boolean {
  if (clean(line.billing_rule).toLowerCase() === 'monthly') return true;
  // Legacy rows can omit billing_rule. Use the stored funding route, not
  // whether the activity is a course or has a Gefen catalogue number.
  const normalized = clean(line.funding_snapshot).toLowerCase()
    .replace(/["'׳״\s_.\/\\-]/g, '');
  return ['גפן', 'gefen', 'gafan'].includes(normalized);
}
// Customer-document-only equivalent of proposal-program-display.js.
// Keep the original activity number, accounting snapshots and program identity.
const HAELA_GREEN_INVOICE_IDS = new Set([
  'ACT-868f7688-a8a5-42d3-939f-0523b159dfe1',
  'ACT-bcedf1c6-d586-452b-8c5a-30283702fae4',
]);
function invoiceProposalProgramDisplay(line: any, service: boolean, gefenFunding: boolean) {
  // Customer document only. Operational activity name stays מנהיגות ירוקה / 67867.
  if (!service && HAELA_GREEN_INVOICE_IDS.has(clean(line.activity_row_id))) {
    return {name: 'ביומימיקרי', gefen: '6089'};
  }
  const name = clean(line.service_description_snapshot || line.activity_name_snapshot)
    .replace(/\s*[—–-]\s*מלוא\s+יתרת\s+הפעילות\s*$/u, '').trim();
  // Canonical identity for customer documents: רוקחים עולם is always Gefen 46091.
  // Do not let a mis-mapped 52279 on the activity row leak into the PDF.
  if (!service && /רוקחים\s*עולם/u.test(name)) {
    return {name, gefen: '46091'};
  }
  const gefen = clean(line.gefen_number_snapshot);
  const activityNo = clean(line.activity_no_from_source || line.activity_no_snapshot);
  const pricingKey = clean(line.source_pricing_key);
  if (service || !gefenFunding || gefen !== '3604'
    || (activityNo && activityNo !== '3604')
    || (pricingKey && !['3604', 'gefen:3604'].includes(pricingKey))) {
    return {name, gefen};
  }
  return {name: 'אופק פרימיום (פורצות דרך)', gefen: '52279'};
}

function invoiceRenderRows(lines: any[], keepDistinctActivities = false, preserveLines = false): { courses: InvoiceRenderRow[]; services: InvoiceRenderRow[] } {
  const courses = new Map<string, InvoiceRenderRow>();
  const services = new Map<string, InvoiceRenderRow>();
  for (const line of lines || []) {
    const category = clean(line.activity_type_snapshot || line.activity_type).toLowerCase();
    // Unknown legacy snapshots use the course layout; live issuance and
    // previews resolve every activity's actual type before calling buildPdf.
    const service = ['workshop', 'tour', 'סדנה', 'סיור'].includes(category);
    const gefenFunding = isGefenInvoiceLine(line);
    const amount = Number(line.amount || 0);
    const statedQty = Number(line.quantity_snapshot);
    const quantity = Number.isFinite(statedQty) && (statedQty > 0 || (line.billing_override_snapshot && statedQty === 0)) ? statedQty
      : (line.finance_transaction_account_meetings?.length || 1);
    // Performance billing uses the reserved hours and approved hourly snapshot,
    // including fractional hours when the funding ceiling caps the final slot.
    // Preserve the legacy full-funding presentation.
    const gefenPerformance = gefenFunding && !service && line.billing_coverage !== 'full_funding'
      && Number(line.hourly_rate_snapshot) > 0 && (Number(line.billed_hours) > 0 || !!line.billing_override_snapshot);
    const meetingHours = Number(line.meeting_hours_snapshot ?? line.course_meeting_hours ?? line.meetingHours) > 0
      ? Number(line.meeting_hours_snapshot ?? line.course_meeting_hours ?? line.meetingHours)
      : 1.5;
    const hours = gefenPerformance ? Number(line.billed_hours)
      : gefenFunding && !service ? quantity * meetingHours
      : Math.max(0, Number(line.billed_hours || 0));
    // Billing coverage belongs to the accounting record, never to the customer-facing course name.
    // Legacy snapshots may already include internal coverage text. Strip it
    // only from the customer-facing rendered name, never from stored data.
    const { name, gefen } = invoiceProposalProgramDisplay(line, service, gefenFunding);
    const school = clean(line.school_name_snapshot);
    const authority = clean(line.authority_name_snapshot);
    const unitPrice = Number(line.unit_price_snapshot) > 0
      ? Number(line.unit_price_snapshot) : amount / quantity;
    // Gefen course hourly must use THIS funder's share / planned meetings / billable hours,
    // never the full course price beside a partial amount on mixed funding.
    const plannedMeetings = Number(line.planned_sessions_from_source ?? line.planned_meeting_count_snapshot);
    const funderAmount = Number(line.funding_amount_snapshot);
    const gefenHourly = (() => {
      if (gefenPerformance) return Number(line.hourly_rate_snapshot);
      if (funderAmount > 0 && Number.isInteger(plannedMeetings) && plannedMeetings > 0) {
        return funderAmount / (plannedMeetings * meetingHours);
      }
      if (Number(line.hourly_rate_snapshot) > 0) return Number(line.hourly_rate_snapshot);
      return hours > 0 ? amount / hours : 0;
    })();
    const group = service ? services : courses;
    // Workshops/tours: identical items at the same unit price + school
    // combine into one quantity row, even across separate activity records.
    // Courses: one line per actual course ID, combining all billed meetings.
    const key = preserveLines ? JSON.stringify(['line',line.id,group.size]) : service
      ? (keepDistinctActivities && clean(line.activity_row_id)
        ? JSON.stringify(['activity', clean(line.activity_row_id), authority, gefenFunding, clean(line.funding_source_id) || clean(line.funding_snapshot)])
        : JSON.stringify([category, name, school, authority, gefenFunding, Number(unitPrice.toFixed(6))]))
      : JSON.stringify([clean(line.activity_row_id), name, school, authority, gefenFunding, clean(line.funding_source_id) || clean(line.funding_snapshot), gefenPerformance ? gefenHourly : null]);
    const dates = (line.finance_transaction_account_meetings || []).map((m: any)=>clean(m.meeting_date)).filter((d: string)=>/^\d{4}-\d{2}-\d{2}$/.test(d));
    const existing = group.get(key);
    if (existing) {
      existing.dates = [...new Set([...existing.dates,...dates])].sort();
      existing.quantity += quantity;
      existing.hours += hours;
      existing.amount += amount;
      existing.unitPrice = existing.amount / existing.quantity;
      if (!existing.gefenFunding || existing.category !== 'course') {
        existing.hourlyPrice = existing.hours > 0 ? existing.amount / existing.hours : 0;
      }
    } else {
      group.set(key, {
        category: service ? 'service' : 'course', name: preserveLines && line.performance_month ? name+' · '+clean(line.performance_month).slice(0,7) : name, school, authority, gefen, gefenFunding, dates: [...new Set<string>(dates)].sort(),
        quantity, hours, amount, unitPrice,
        hourlyPrice: gefenFunding && !service
          ? gefenHourly
          : Number(line.hourly_rate_snapshot)>0 ? Number(line.hourly_rate_snapshot) : hours>0 ? amount/hours : 0
      });
    }
  }
  return { courses: [...courses.values()], services: [...services.values()] };
}
function sponsorInvoiceRows(lines: any[]) {
  const groups = new Map<string, { name: string; schools: Set<string>; activities: Map<string, number>; price: number }>();
  for (const [index, line] of lines.entries()) {
    if (isGefenInvoiceLine(line)) continue;
    const name = clean(line.activity_name_snapshot) || clean(line.service_description_snapshot);
    const payer = clean(line.funding_source_id) || clean(line.funding_snapshot);
    const key = JSON.stringify([payer, name]);
    const price = Number(line.funding_amount_snapshot ?? line.activity_price_snapshot ?? line.amount);
    if (!groups.has(key)) groups.set(key, { name: clean(line.service_description_snapshot) || name, schools: new Set(), activities: new Map(), price });
    const group = groups.get(key)!;
    if (Math.round(group.price * 100) !== Math.round(price * 100)) throw new Error('different_prices_for_same_activity');
    const school = clean(line.school_name_snapshot);
    if (school) group.schools.add(school);
    const activity = clean(line.activity_row_id) || String(index);
    group.activities.set(activity, (group.activities.get(activity) || 0) + Number(line.amount));
  }
  return [...groups.values()].map(group => {
    const amounts = [...group.activities.values()];
    return {
      category: 'sponsor', name: group.name, school: [...group.schools].join(', '),
      authority: '', gefen: '', gefenFunding: false, dates: [], hours: 0, hourlyPrice: 0,
      quantity: amounts.length, amount: amounts.reduce((total, amount) => total + amount, 0),
      unitPrice: amounts.every(amount => Math.round(amount * 100) === Math.round(group.price * 100)) ? group.price : 0
    };
  });
}
async function attachActivityTypes(account: any, client: ReturnType<typeof createClient>) {
  const lines = account?.finance_transaction_account_lines || [];
  const ids = [...new Set(lines.map((line: any) => clean(line.activity_row_id)).filter(Boolean))];
  if (!ids.length) return account;
  const { data, error } = await client.from('activities')
    .select('row_id,activity_type,activity_season,authority_id,authority,price,sessions,activity_no').in('row_id', ids);
  if (error) throw new Error('invoice_activity_types_unavailable');
  const validActivities = (data || []).filter((a: any) => a.activity_season === 'school_2027');
  const byId = new Map(validActivities.map((a: any) => [clean(a.row_id), a]));
  const authorityIds = [...new Set(validActivities.map((a: any) => a.authority_id).filter((id: unknown) => id !== null && id !== undefined))];
  const authorities = new Map<string, string>();
  if (authorityIds.length) {
    const {data: names, error: namesError} = await client.from('authorities')
      .select('id,authority_name').in('id', authorityIds);
    if (namesError) throw new Error('invoice_authority_names_unavailable');
    (names || []).forEach((a: any) => authorities.set(clean(a.id), clean(a.authority_name)));
  }
  for (const line of lines) {
    const activity = byId.get(clean(line.activity_row_id));
    if (!activity) throw new Error('invoice_activity_type_missing');
    line.activity_type_snapshot = clean(activity.activity_type);
    line.activity_no_from_source = clean(activity.activity_no);
    // Read from All Activities, without modifying the stored invoice or activity.
    line.activity_price_from_source = activity.price;
    line.planned_sessions_from_source = activity.sessions;
    // Enrichment for rendering only, with no financial snapshot/database mutation.
    line.authority_name_snapshot = authorities.get(clean(activity.authority_id))
      || clean(activity.authority) || clean(line.authority_name_snapshot) || '';
  }
  return account;
}

// Licensed Assistant TTFs (SIL OFL 1.1) are pinned to a fixed upstream commit.
// Both font programs are fully embedded in the PDF below, so recipients do not
// need Assistant (or any other Hebrew font) installed on their machines.
const ASSISTANT_FONT_BASE = "https://raw.githubusercontent.com/TypeNetwork/Assistant/2b5ffdccb0216ccbdbdc8a623f3b935fc5b5e04a/fonts/ttf";
async function fetchPdfFont(url: string, failureCode: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(failureCode);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength < 1000) throw new Error(failureCode);
  return bytes;
}

async function buildPdf(account: any) {
  const [regularBytes, boldBytes, logoBytes] = await Promise.all([
    fetchPdfFont(`${ASSISTANT_FONT_BASE}/Assistant-Regular.ttf`, "pdf_assistant_regular_font_load_failed"),
    fetchPdfFont(`${ASSISTANT_FONT_BASE}/Assistant-Bold.ttf`, "pdf_assistant_bold_font_load_failed"),
    fetch("https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/logo1.png").then((r) => {
      if (!r.ok) throw new Error("pdf_logo_load_failed");
      return r.arrayBuffer();
    })
  ]);
  const doc = await PDFDocument.create();
  const snapshotTime = account.revision_created_at || account.created_at;
  if (snapshotTime) {
    doc.setCreationDate(new Date(snapshotTime));
    doc.setModificationDate(new Date(snapshotTime));
  }
  doc.registerFontkit(fontkit);
  // Full embedding (not merely a CSS font-family hint): the PDF contains both
  // Assistant font files and remains portable across Windows, Mac and mobile.
  const regular = await doc.embedFont(regularBytes, { subset: false });
  const bold = await doc.embedFont(boldBytes, { subset: false });
  const logo = await doc.embedPng(logoBytes);
  const draft = clean(account.transaction_account_number) === 'טיוטה';
  doc.setTitle(draft
    ? `טיוטת חשבון עסקה - ${clean(account.customer_name_snapshot)}`
    : `חשבון עסקה ${clean(account.transaction_account_number)} - ${clean(account.customer_name_snapshot)}`);
  // A single letterhead for every account type, matching the workshop invoice
  // reference: logo left, publisher details right, divider, document title,
  // date, customer and academic-year heading. Repeat on continuation pages.
  const drawInvoiceHeader = (targetPage: PDFPage, continuation = false): number => {
    const logoScale = Math.min(132 / logo.width, 70 / logo.height);
    const logoWidth = logo.width * logoScale;
    const logoHeight = logo.height * logoScale;
    targetPage.drawImage(logo, {
      x: 35, y: 804 - logoHeight, width: logoWidth, height: logoHeight
    });

    drawRight(targetPage, bold, 'תעשיידע – תעשייה למען חינוך מתקדם ע"ר', 797, 11);
    drawRight(targetPage, regular, 'דניאל פריש 3, תל אביב | טלפון: 055-4548890', 776, 9.5);
    drawRight(targetPage, regular, "עמותה מס': 580210094 | אימייל: toni@think.org.il", 758, 9.5);

    // Unlike the older course PDF, the dividing rule belongs below the
    // publisher's letterhead, not below the invoice title.
    targetPage.drawLine({
      start: { x: 30, y: 719 }, end: { x: 565, y: 719 },
      thickness: 1.2, color: rgb(0.83, 0.88, 0.92)
    });

    const donationKind = String(account.account_kind || account.accountKind || '').toLowerCase() === 'donation';
    const donationMarker = donationKind ? ' | תרומה' : '';
    drawRight(targetPage, bold, draft
      ? (continuation ? `טיוטת חשבון עסקה${donationMarker} | המשך` : `טיוטת חשבון עסקה${donationMarker} | לבדיקה בלבד`)
      : `חשבון עסקה מס׳ ${account.transaction_account_number}${donationMarker} | ${continuation ? 'המשך' : 'מקור'}`, 687, 17);
    drawRight(targetPage, regular, `תאריך הפקה: ${date(account.issue_date)}`, 659, 10);
    // Recipient/customer information belongs to the first page ONLY.
    // Do not repeat "לכבוד" above bank details on a continuation page.
    if (continuation) return 625;
    // Always address the paying party. Schools appear only in the line table.
    const addressee = clean(account.customer_name_snapshot) || clean(account.payer_identity_snapshot);
    drawRight(targetPage, bold, `לכבוד: ${addressee}`, 629, 11);

    if (clean(account.institution_symbol)) {
      const schoolBilling = account.finance_transaction_account_lines?.some(
        (line: { billing_rule?: string }) => line.billing_rule === 'monthly');
      drawRight(targetPage, regular,
        `${schoolBilling ? 'סמל מוסד' : 'מספר לקוח'}: ${clean(account.institution_symbol)}`, 608, 10);
    }
    drawRight(targetPage, bold, 'תוכניות חינוכיות – שנת תשפ"ז', 573, 13);
    return 551;
  };
  let page = doc.addPage([595, 842]);
  let y = drawInvoiceHeader(page);

  const lines = account.finance_transaction_account_lines || [];
  const isUnit = (line: any) => ['workshop','tour','סדנה','סיור'].includes(clean(line.activity_type_snapshot || line.activity_type).toLowerCase());
  const { courses, services } = invoiceRenderRows(lines.filter((line: any) => isGefenInvoiceLine(line) || isUnit(line)), true, Boolean(account.gefen_source_id));
  const sponsors = sponsorInvoiceRows(lines.filter((line: any) => !isUnit(line)));
  // Each section uses the appropriate, minimal accounting columns. Both
  // sections may appear on one invoice for the same payer.
  const drawSection = (title: string, columns: string[], widths: number[],
    rows: InvoiceRenderRow[], values: (row: InvoiceRenderRow) => string[], showDates = true) => {
    if (!rows.length) return;
    const headerHeight = columns.length === 8 ? 30 : 25;
    const detailLines = (row: InvoiceRenderRow) => showDates && row.dates.length ? invoiceCellLines(regular, `מועדי ביצוע: ${row.dates.map(date).join(', ')}`, 535, 8) : [];
    const firstDetails = detailLines(rows[0]);
    const firstRowHeight = invoiceRowHeight(regular, values(rows[0]), widths) + (firstDetails.length ? 8 + firstDetails.length * 10 : 0);
    if (y < 55 + headerHeight + firstRowHeight + 22) {
      page = doc.addPage([595, 842]);
      y = drawInvoiceHeader(page, true);
    }
    if (title) {
      drawRight(page, bold, title, y, 11);
      y -= 18;
    }
    drawTableRow(page, bold, columns, widths, y - headerHeight, headerHeight, true);
    y -= headerHeight;
    for (const row of rows) {
      const cellValues = values(row);
      const wrapped = cellValues.map((value,index) => invoiceCellLines(regular,value,widths[index],8.5));
      const lineCount = Math.max(...wrapped.map(lines => lines.length));
      // Keep grouped rows readable across continuation pages. Amounts appear on
      // the first segment only, so a continued school list cannot imply a duplicate charge.
      if (!showDates && lineCount > 40) {
        for (let start = 0; start < lineCount; start += 40) {
          const cells = wrapped.map(parts => parts.slice(start,start+40).join('\n'));
          const height = invoiceRowHeight(regular,cells,widths);
          if (y < 55 + height) {
            page = doc.addPage([595,842]);
            y = drawInvoiceHeader(page,true);
            drawTableRow(page,bold,columns,widths,y-headerHeight,headerHeight,true);
            y -= headerHeight;
          }
          drawTableRow(page,regular,cells,widths,y-height,height);
          y -= height;
        }
        continue;
      }
      const mainHeight = invoiceRowHeight(regular, cellValues, widths);
      const detail = detailLines(row);
      const detailHeight = detail.length ? 8 + detail.length * 10 : 0;
      const rowHeight = mainHeight + detailHeight;
      if (y < 55 + rowHeight) {
        page = doc.addPage([595, 842]);
        y = drawInvoiceHeader(page, true);
        drawTableRow(page, bold, columns, widths, y - headerHeight, headerHeight, true);
        y -= headerHeight;
      }
      drawTableRow(page, regular, cellValues, widths, y - mainHeight, mainHeight, false);
      if (detailHeight) {
        page.drawRectangle({x:30,y:y-rowHeight,width:535,height:detailHeight,borderWidth:0.6,borderColor:rgb(0.72,0.76,0.8)});
        detail.forEach((text,index)=>drawLogicalRight(page,regular,text,y-mainHeight-11-index*10,7.5,560,35,rgb(0.38,0.42,0.47)));
      }
      y -= rowHeight;
    }
    y -= 11;
  };
  const count = (number: number) => Number.isInteger(number)
    ? String(number) : String(Number(number.toFixed(2)));
  // Expanded meeting/hour columns are for Gefen COURSES only. Workshops and
  // tours — even when funded by Gefen — use the compact layout without hour price.
  const allRows = [...courses, ...services];
  const gefenCourses = allRows.filter(row => row.gefenFunding && row.category === 'course');
  const serviceRows = allRows.filter(row => row.category === 'service');
  const courseWidths = [83, 65, 101, 54, 38, 43, 68, 83]; // 535 points — tighter totals column
  const sponsorWidths = [195, 126, 47, 84, 83];
  const serviceWidths = [118, 150, 100, 62, 105]; // 535 points: school, name, authority, qty, total
  drawSection('',
    ['שם בית הספר', 'רשות', 'תוכנית / קורס', 'מספר גפ״ן', 'שעות', 'מפגשים', 'מחיר לשעה', 'סה״כ'],
    courseWidths, gefenCourses,
    (row) => [row.school || '—', row.authority || '—', row.name, row.gefen || '—',
      count(row.hours), count(row.quantity), money(row.hourlyPrice), money(row.amount)]);
  drawSection('',
    ['בתי ספר', 'פעילות', 'כמות', 'מחיר לפעילות', 'סה״כ'],
    sponsorWidths, sponsors,
    (row) => [row.school || '—', row.name, count(row.quantity), row.unitPrice ? money(row.unitPrice) : 'חיוב חלקי', money(row.amount)], false);
  // Workshops/tours: school, authority, name, total quantity, amount. Never hourly.
  drawSection('',
    ['שם בית הספר', 'סדנה / סיור', 'רשות', 'כמות', 'סה״כ'],
    serviceWidths, serviceRows,
    (row) => [row.school || '—', row.name, row.authority || '—', count(row.quantity), money(row.amount)], false);
  const serviceQuantity = serviceRows.reduce((total, row) => total + row.quantity, 0);
  if (serviceRows.length) {
    const types = (account.finance_transaction_account_lines || [])
      .map((line: any) => clean(line.activity_type_snapshot || line.activity_type).toLowerCase());
    const hasWorkshops = types.some((type: string) => ['workshop', 'סדנה'].includes(type));
    const hasTours = types.some((type: string) => ['tour', 'סיור'].includes(type));
    const serviceLabel = hasWorkshops && hasTours ? 'סדנאות וסיורים' : hasTours ? 'סיורים' : 'סדנאות';
    if (y < 225) { page = doc.addPage([595, 842]); y = drawInvoiceHeader(page, true); }
    y -= 13;
    drawRight(page, bold, `סה"כ כמות ${serviceLabel}: ${count(serviceQuantity)}`, y, 10);
    y -= 21;
  }
  // Informational only. Keep the heading with a row and repeat it after page breaks.
  let newSection = true;
  for (const reminder of reminderLines(account)) {
    if (y < (newSection ? 110 : 65)) {
      page = doc.addPage([595, 842]);
      y = drawInvoiceHeader(page, true);
      newSection = true;
    }
    if (newSection) {
      y -= 17;
      drawLogicalRight(page, bold, reminderHeading, y, 10, 565, 30);
      y -= 19;
      newSection = false;
    }
    drawLogicalRight(page, regular, reminder, y, 9, 565, 30);
    y -= 16;
  }

  // Keep payment details together. On a payment-only continuation page use
  // only the document heading, never a second "לכבוד" customer block.
  // Reserve enough space for the slightly airier payment footer on one page.
  // Keep a visible gap after the table (and quantity subtotal). The payment
  // header must never render into the bottom border of the last table row.
  if (y < 200) { page = doc.addPage([595, 842]); y = drawInvoiceHeader(page, true); }
  y -= 16;
  drawRight(page, bold, `סה"כ לתשלום: ${money(account.total_amount)}`, y, 14); y -= 26;
  drawRight(page, regular, `לתשלום עד: ${date(account.payment_due_date)}`, y, 10); y -= 24;
  page.drawLine({
    start: { x: 30, y: y + 6 }, end: { x: 565, y: y + 6 },
    thickness: 0.6, color: rgb(0.86, 0.89, 0.92)
  });
  y -= 14;
  drawRight(page, bold, 'פרטי חשבון בנק להעברה:', y, 10.5); y -= 16;
  drawRight(page, regular, 'בנק הפועלים 12  |  סניף 500 הרימון  |  חשבון 300120', y, 10); y -= 17;
  drawRight(page, regular, 'או בשיק לפקודת: תעשיידע - תעשייה למען חינוך מתקדם ע"ר', y, 10); y -= 17;
  drawRight(page, regular, 'יש לציין: "למוטב בלבד" עם קרוס.', y, 10);
  const pages = doc.getPages();
  pages.forEach((part, index) => {
    drawLogicalRight(part, regular, `עמוד ${index + 1} מתוך ${pages.length}`, 26, 8, 565, 30);
  });

  return new Uint8Array(await doc.save());
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  let accountId = "";
  let userClient: ReturnType<typeof createClient> | null = null;
  let graphAccessToken = "";
  let finalized = false;
  let uploadOutcomeUnknown = false;
  let admin: ReturnType<typeof createClient> | null = null;
  const dispatchToken = crypto.randomUUID();
  let leaseAcquired = false;
  let knownMessageId = '';
  let creationStarted = false;
  let creationRejected = false;
  let mailbox = '';
  let delegatedAccessToken = '';
  let recipients: string[] = [];

  const markOutlook = async (status: string, error: string | null = null) => {
    const result = await admin!.rpc('mark_finance_transaction_outlook', {
      p_account_id:accountId,p_status:status,p_message_id:knownMessageId || null,p_error:error,
      p_token:dispatchToken,p_recipients:recipients,p_mailbox:mailbox || null,p_creation_rejected:creationRejected
    });
    if (result.error) throw result.error;
  };

  try {
    const auth = req.headers.get("authorization") || "";
    const url = clean(Deno.env.get("SUPABASE_URL"));
    const anon = clean(Deno.env.get("SUPABASE_ANON_KEY"));
    const service = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
    if (!url || !anon || !service) throw new Error("supabase_function_not_configured");

    const target = transactionTarget(url);
    const body = await req.json();
    admin = createClient(url, service);
    userClient = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    // Retired server jobs have no delegated user grant and must not reach Graph.
    if (body.outlookJobToken) throw new Error('not_authorized');
    if (body.deleteAccount === true) {
      const deletionId = clean(body.accountId);
      const started = await userClient.rpc('begin_finance_account_deletion', { p_account_id: deletionId });
      if (started.error) throw started.error;
      const deletion = started.data;
      if (deletion.completed) return Response.json({ deleted: true }, { headers: cors });
      if (deletion.itemId && !deletion.retainDocument) {
        const token = await graphToken();
        const path = `/drives/${encodeURIComponent(deletion.driveId)}/items/${encodeURIComponent(deletion.itemId)}`;
        if (target.mailbox) {
          if (deletion.driveId !== target.drive) throw new Error('finance_test_target_invalid');
          const item = await graph(token, `${path}?$select=parentReference`).catch(error => {
            if (error instanceof GraphRequestError && error.status === 404) return null;
            throw error;
          });
          if (item && item.parentReference?.id !== target.folder) throw new Error('finance_test_target_invalid');
        }
        try { await graph(token, path, { method: 'DELETE' }); }
        catch (error) {
          if (!(error instanceof GraphRequestError) || error.status !== 404) throw new Error('finance_pdf_deletion_failed');
        }
      }
      const finished = await admin.rpc('finish_finance_account_deletion', {
        p_account_id: deletionId, p_operation_id: deletion.operationId
      });
      if (finished.error) throw finished.error;
      return Response.json(finished.data, { headers: cors });
    }
    const { data: allowed, error: allowError } = await userClient.rpc("finance_transaction_can_issue");
    if (allowError || !allowed) throw new Error("not_authorized");

    if(body.refreshDraft===true){
      const manager=await userClient.rpc('finance_is_manager');
      if(manager.error || manager.data!==true)throw Error('not_authorized');
    }
    if(body.gefenSplit){
      try {
        const result=await handleGefenSplit({invoiceSubject,target,graph,graphToken,validateTransactionFolder,fetch,buildPdf,attachActivityTypes,pdfHash,base64},admin,userClient,clean(req.headers.get('x-microsoft-mail-token')),body.gefenSplit);
        return Response.json(result,{headers:cors});
      } catch(error) {
        const code=String((error as Error).message);
        const safe=['numbers_changed','allocation','owner','connection','pdf','old_draft','uncertain','size','stale_plan','no_recipients','mail_group_conflict','dispatch_in_progress'];
        return Response.json({error:safe.includes(code)?code:'split_failed'},{headers:cors});
      }
    }
    if(body.revisionId){
      try {
        const result=await handleInvoiceRevision({buildPdf,attachActivityTypes,pdfHash,base64,graph,graphToken,validateTransactionFolder:(token: string)=>validateTransactionFolder(token,target.drive,target.folder),fetch,drive:target.drive,folder:target.folder},userClient,admin,body);
        return Response.json(result,{headers:cors});
      }catch(error){return Response.json({error:String((error as any)?.message||error),documentPreserved:true},{status:400,headers:cors});}
    }
    if (body.preview === true) {
      if (body.outlookJobToken) throw new Error('not_authorized');
      const consolidated = Array.isArray(body.funderBatch);
      const manual = body.manual || {};
      const { data: quote, error: quoteError } = body.gefenBilling
        ? await userClient.rpc("finance_gefen_billing_quote", {p_cutoff_date:body.gefenBilling.cutoffDate,p_groups:body.gefenBilling.groups})
        : consolidated
        ? await userClient.rpc("finance_funder_batch_quote", { p_items: body.funderBatch })
        : await userClient.rpc("finance_manual_account_quote", {
          p_activity: manual.activity, p_funder: manual.funder, p_month: manual.month, p_draft: manual.draft || {}
        });
      if (quoteError) throw quoteError;
      const previewAdmin = createClient(url, service);
      const reminders = await previewAdmin.rpc('finance_invoice_reminders', {p_quote:quote});
      if (reminders.error) throw reminders.error;
      quote.previousBalances = reminders.data;
      await attachActivityTypes(quote, previewAdmin);
      const previewBytes = await buildPdf(quote);
      return new Response(JSON.stringify({ quote, pdfBase64: base64(previewBytes) }), { headers: { ...cors, "Content-Type": "application/json" } });
    }
    accountId = clean(body.accountId);
    if (!accountId) throw new Error("account_required");

    admin = createClient(url, service);
    const { data: account, error } = await admin
      .from("finance_transaction_accounts")
      .select("*,finance_transaction_account_lines(*,finance_transaction_account_meetings(*))")
      .eq("id", accountId)
      .single();
    if (error) throw error;
    if (account.gefen_source_id && !account.outlook_message_id) throw Error('gefen_group_pending');
    if (account.document_status==='sent' || account.outlook_status==='already_sent') return Response.json({accountId,outlookStatus:'already_sent'},{headers:cors});
    if (!["generating", "issued", "mail_draft_ready"].includes(account.document_status)) throw new Error("account_not_dispatchable");

    const { error: leaseError } = await admin.rpc("acquire_finance_dispatch", { p_account_id: accountId, p_token: dispatchToken });
    if (leaseError) throw leaseError;
    leaseAcquired = true;
    // Read again after taking the lease: the previous worker may just have finished.
    const fresh = await admin.from('finance_transaction_accounts')
      .select('*,finance_transaction_account_lines(*,finance_transaction_account_meetings(*))').eq('id',accountId).single();
    if (fresh.error) throw fresh.error;
    Object.assign(account,fresh.data);
    finalized = account.document_status!=='generating';
    uploadOutcomeUnknown = !finalized && Boolean(account.dispatch_upload_hash);
    knownMessageId = clean(account.outlook_message_id);
    const resolveRecipients = async () => {
      const result = await admin!.rpc('finance_transaction_recipients', { p_account_id: accountId });
      if (result.error) throw result.error;
      recipients = recipientAddresses((result.data?.recipients || []).join(';'));
      return result.data?.invalidCount || 0;
    };
    let invalidRecipientCount = 0;
    if (!finalized) {
      const prepared = await admin.rpc('prepare_finance_dispatch', { p_account_id: accountId, p_token: dispatchToken });
      if (prepared.error) throw prepared.error;
      recipients = recipientAddresses((prepared.data?.recipients || []).join(';'));
      invalidRecipientCount = prepared.data?.invalidCount || 0;
      account.transaction_account_number = prepared.data?.accountNumber;
      account.previousBalances = prepared.data?.previousBalances;
      if (!recipients.length) throw new Error('no_valid_payer_email');
      if (!account.transaction_account_number) throw new Error('account_not_dispatchable');
    } else {
      const validation = await admin.rpc('validate_finance_dispatch', { p_account_id: accountId, p_token: dispatchToken });
      if (validation.error) throw validation.error;
      const reminders = await admin.rpc('finance_invoice_reminders', {p_account:accountId});
      if (reminders.error) throw reminders.error;
      account.previousBalances = reminders.data;
    }
    graphAccessToken = await graphToken();

    let bytes: Uint8Array;
    let filename = account.generated_filename;
    if (account.document_status === "generating") {
      await validateTransactionFolder(graphAccessToken,target.drive,target.folder);
      await attachActivityTypes(account, admin);
      bytes = await buildPdf(account);
      filename = `חשבון עסקה ${account.transaction_account_number} - ${clean(account.customer_name_snapshot).replace(/[\\/:*?\"<>|]/g, " ")} - ${date(account.issue_date)}.pdf`;
      // Historical corrected PDFs can retain the same customer-facing number.
      // Use the immutable account ID for the stored name so a recycled number
      // cannot collide with a prior version. Outlook still uses the display name.
      const storageFilename = filename.replace(/\.pdf$/, ` - ${accountId}.pdf`);
      const filePath = `/drives/${encodeURIComponent(target.drive)}/items/${encodeURIComponent(target.folder)}:/${encodeURIComponent(storageFilename)}`;
      const hash = await pdfHash(bytes);
      const staged = await admin.rpc('finance_stage_pdf_upload', {
        p_account_id: accountId, p_token: dispatchToken, p_hash: hash
      });
      if (staged.error) throw staged.error;
      uploadOutcomeUnknown = true;
      const upload = await fetch(`https://graph.microsoft.com/v1.0${filePath}:/content?@microsoft.graph.conflictBehavior=fail`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${graphAccessToken}`, "Content-Type": "application/pdf" },
        body: bytes
      });
      let item;
      if (upload.ok) {
        item = await upload.json();
      } else if (upload.status === 409) {
        item = await graph(graphAccessToken, filePath);
        const existing = await fetch(
          `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(target.drive)}/items/${encodeURIComponent(item.id)}/content`,
          { headers: { Authorization: `Bearer ${graphAccessToken}` } }
        );
        if (!existing.ok || await pdfHash(new Uint8Array(await existing.arrayBuffer())) !== hash) {
          throw new Error('finance_pdf_upload_outcome_unknown');
        }
      } else {
        // A 5xx can follow a successful remote write. Keep the reservation so
        // a retry can reconcile the same immutable upload by file hash.
        if ([400, 401, 403, 404, 413, 415].includes(upload.status) && !account.dispatch_upload_hash) {
          const cleared = await admin.rpc('finance_clear_failed_pdf_upload', {
            p_account_id: accountId, p_token: dispatchToken, p_hash: hash
          });
          if (!cleared.error) uploadOutcomeUnknown = false;
        }
        throw new Error(`sharepoint_upload_failed:${upload.status}`);
      }
      if (!clean(item.id)) throw new Error('finance_pdf_upload_outcome_unknown');
      const { data: finalizedAccount, error: finalizeError } = await admin.rpc("finalize_finance_billing", {
        p_token: dispatchToken,
        p_account_id: accountId,
        p_filename: filename,
        p_pdf_sha256: hash,
        p_drive_id: target.drive,
        p_folder_item_id: target.folder,
        p_item_id: item.id,
        p_web_url: item.webUrl
      });
      if (finalizeError) throw finalizeError;
      Object.assign(account, finalizedAccount);
      finalized = true;
      uploadOutcomeUnknown = false;
    } else {
      finalized = true;
      if (target.mailbox && (account.sharepoint_drive_id !== target.drive || account.sharepoint_folder_item_id !== target.folder)) {
        throw new Error('finance_test_target_invalid');
      }
      const stored = await fetch(`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(account.sharepoint_drive_id)}/items/${encodeURIComponent(account.sharepoint_item_id)}/content`, { headers: { Authorization: `Bearer ${graphAccessToken}` } });
      if (!stored.ok) throw new Error("issued_pdf_download_failed");
      bytes = new Uint8Array(await stored.arrayBuffer());
      const storedHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map((x) => x.toString(16).padStart(2, "0")).join("");
      if (storedHash !== account.pdf_sha256) throw new Error("issued_pdf_hash_mismatch");
    }

    // Document finalization queues a durable job in the same DB transaction.
    // Every issuance also attempts the draft immediately; the browser need not click again.
    // Resolve ONLY the issuer captured by the reservation trigger. A worker or
    // another finance user's retry must never supply or replace the mailbox.
    const mailboxResult = await admin.rpc('resolve_finance_outlook_mailbox',{
      p_account_id:accountId,p_token:dispatchToken
    });
    if (mailboxResult.error) throw mailboxResult.error;
    mailbox = clean(mailboxResult.data);
    if (target.mailbox && target.mailbox !== mailbox.toLowerCase()) throw new Error('finance_test_target_invalid');
    if (!/^[^\s@]+@think\.org\.il$/.test(mailbox)) throw new Error('invoice_mailbox_not_authorized');
    const owner = await userClient.rpc('finance_delegated_account_owner',{p_account_id:accountId});
    if (owner.error) throw owner.error;
    delegatedAccessToken = clean(req.headers.get('x-microsoft-mail-token'));
    if (owner.data!==true || !delegatedAccessToken) {
      await markOutlook('waiting_connection',owner.data!==true ? 'invoice_original_issuer_required' : 'invoice_microsoft_connection_required');
      return Response.json({accountId,filename,outlookStatus:'waiting_connection',documentPreserved:true},{headers:cors});
    }
    // Graph validates the opaque access token. Matching the immutable own and
    // expected Drafts folder IDs proves mailbox identity without User.Read or
    // trusting a loginHint, client claims, or access to a shared mailbox.
    const ownFolder = await graph(delegatedAccessToken,'/me/mailFolders/drafts?$select=id');
    const expectedFolder = await graph(delegatedAccessToken,`/users/${encodeURIComponent(mailbox)}/mailFolders/drafts?$select=id`);
    if (!clean(ownFolder.id) || ownFolder.id!==expectedFolder.id) throw new Error('invoice_microsoft_account_mismatch');
    if (!recipients.length) invalidRecipientCount = await resolveRecipients();
    if (!recipients.length) {
      await markOutlook('missing_recipient','no_valid_payer_email');
      return Response.json({accountId,filename,outlookStatus:'missing_recipient',invalidRecipientCount},{headers:cors});
    }
    if (target.mailbox && recipients.some(address => address.toLowerCase() !== target.mailbox)) throw new Error('finance_test_target_invalid');
    const propertyId = 'String {fe840b5e-3427-421b-a522-224fbb1c2c65} Name FinanceAccountId';
    const mailboxPath = '/me/messages';
    if (!knownMessageId) {
      const filter = `singleValueExtendedProperties/Any(ep: ep/id eq '${propertyId}' and ep/value eq '${accountId}')`;
      const previous = await graph(delegatedAccessToken, `${mailboxPath}?$filter=${encodeURIComponent(filter)}&$select=id,isDraft&$top=2`);
      if (previous['@odata.nextLink'] || (previous.value || []).length>1) throw new Error('multiple_account_messages_require_review');
      knownMessageId = clean(previous.value?.[0]?.id);
    }
    // A revision must update the same draft or stop for reconciliation.
    if (!knownMessageId && account.document_revision > 0) throw new Error('invoice_mailbox_existing_draft_mismatch');
    if (!knownMessageId) {
      // An unknown POST outcome must never be retried as another POST. A later
      // invocation reconciles the account property first, then requests review.
      if (account.outlook_creation_started_at) throw new Error('draft_creation_uncertain');
      if (bytes.byteLength>=3*1024*1024) throw new Error('draft_pdf_too_large');
      const intent = await admin.rpc('begin_finance_outlook_creation',{
        p_account_id:accountId,p_token:dispatchToken,p_mailbox:mailbox,p_recipients:recipients
      });
      if (intent.error) throw intent.error;
      if (intent.data!==true) throw new Error('draft_creation_uncertain');
      creationStarted = true;
      try {
        const draft = await graph(delegatedAccessToken,mailboxPath,{
          method:'POST',body:JSON.stringify({
            ...draftContent(account),
            singleValueExtendedProperties:[{id:propertyId,value:accountId}],
            toRecipients:recipients.map(address=>({emailAddress:{address}})),
            attachments:[{'@odata.type':'#microsoft.graph.fileAttachment',name:filename,contentType:'application/pdf',contentBytes:base64(bytes)}]
          })
        });
        knownMessageId = clean(draft.id);
        if (!knownMessageId) throw new Error('draft_creation_uncertain');
      } catch (error) {
        // A definitive client rejection means no message was created. Network,
        // timeout and server errors keep the intent and cannot create duplicates.
        creationRejected = error instanceof GraphRequestError && error.status>=400 && error.status<500 && ![408,429].includes(error.status);
        throw error;
      }
    }
    if (body.refreshDraft===true && knownMessageId && !account.document_revision && !account.replaces_account_id) {
      const path='/me/messages/'+encodeURIComponent(knownMessageId);
      const current=await graph(delegatedAccessToken,path+'?$select=isDraft');
      if(current.isDraft===true){
        const attachments=await graph(delegatedAccessToken,path+'/attachments');
        if(!attachments['@odata.nextLink'] && !attachments.value.some((file:any)=>file.name===filename)){
          await graph(delegatedAccessToken,path+'/attachments',{method:'POST',body:JSON.stringify({
            '@odata.type':'#microsoft.graph.fileAttachment',name:filename,contentType:'application/pdf',contentBytes:base64(bytes)
          })});
        }
      }
    }
    if(knownMessageId && (account.document_revision>0 || account.replaces_account_id)){
      const previous=await admin.rpc('finance_invoice_pdf_versions',{p_account_id:accountId});
      if(previous.error)throw previous.error;
      await updateInvoiceDraft({graph,draftContent,pdfHash,base64,verifyDraft},delegatedAccessToken,{...account,outlook_message_id:knownMessageId},bytes,filename,recipients,previous.data||[]);
    }
    const verified = await verifyDraft(delegatedAccessToken,mailbox,knownMessageId,filename,account.pdf_sha256,recipients);
    const outlookStatus = verified.isDraft ? 'draft_ready' : 'already_sent';
    await markOutlook(outlookStatus);
    return Response.json({accountId,filename,outlookStatus,messageId:knownMessageId,recipientCount:recipients.length,
      invalidRecipientCount},{headers:cors});
  } catch (error) {
    const message = uploadOutcomeUnknown ? 'finance_pdf_upload_outcome_unknown'
      : mailbox && error instanceof GraphRequestError && [401,403,404].includes(error.status)
      ? 'invoice_mailbox_access_denied' : clean((error as Error).message) || "transaction_dispatch_failed";
    if (leaseAcquired && finalized && accountId && admin) {
      const review = message==='draft_creation_uncertain' || message==='multiple_account_messages_require_review'
        || message==='invoice_mailbox_existing_draft_mismatch' || message==='invoice_mailbox_identity_changed'
        || (creationStarted && !knownMessageId && !creationRejected);
      const outlookStatus = message==='invoice_mailbox_access_denied' ? 'waiting_connection' : review ? 'needs_review' : 'failed';
      try { await markOutlook(outlookStatus,message); }
      catch { return Response.json({accountId,error:'outlook_status_persistence_failed',documentPreserved:true},{status:500,headers:cors}); }
      return Response.json({accountId,outlookStatus,outlookError:message,documentPreserved:true,
        warning:message.startsWith('invoice_mailbox_')
          ? 'החשבון נשמר. לא ניתן ליצור טיוטה בתיבת המשתמש המקורי. יש לבדוק את כתובתו הארגונית ואת הרשאות Microsoft 365; לא נעשה שימוש בתיבה חלופית.'
          : 'החשבון נשמר. יצירת טיוטת הדוא״ל לא הושלמה; ניתן לראות את המצב בהיסטוריה.'},{headers:cors});
    }
    if (leaseAcquired && !finalized && !uploadOutcomeUnknown && accountId && admin) {
      try {
        await admin.rpc("cancel_finance_dispatch", {
          p_token: dispatchToken,
          p_account_id: accountId,
          p_reason: `dispatch_failed:${message.slice(0, 240)}`
        });
      } catch { /* preserve any document whose cancellation was not confirmed */ }
    }
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...cors, "Content-Type": "application/json" }
    });
  } finally {
    if (leaseAcquired && admin) {
      try { await admin.rpc("release_finance_dispatch", { p_account_id: accountId, p_token: dispatchToken }); }
      catch { /* the bounded lease expires; never replace a completed response */ }
    }
  }
});
