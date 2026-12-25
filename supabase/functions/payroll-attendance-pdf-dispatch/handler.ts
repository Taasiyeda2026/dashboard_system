import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { PDFDocument, rgb } from "npm:pdf-lib@^1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import bidiFactory from "npm:bidi-js@1.0.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_DRIVE_ID = "b!7yHSW8aMokunngKw03vHhB5QSRQPWQ1JhXcgoDOvU2BFY5HnYLNMTZS2gZux2CMR";
const SHAREPOINT_HOST = "think365orgil.sharepoint.com";
const SHAREPOINT_SITE_PATH = "/sites/taasiyeda2027";
const PAYROLL_SUBFOLDER = "04 דוחות שכר";
// From this month the employee receives the report only after the admin sends it to payroll.
const PAYROLL_SUMMARY_START_MONTH = "2026-12";
const ALEF_REGULAR_URL = "https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/fonts/Alef-Regular.ttf";
const ALEF_BOLD_URL = "https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/fonts/Alef-Bold.ttf";
const HEBREW_MONTH_NAMES = [
  "ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
  "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר",
];
const bidi = bidiFactory();
let alefRegularPromise: Promise<Uint8Array> | null = null;
let alefBoldPromise: Promise<Uint8Array> | null = null;

function clean(value: unknown) {
  return String(value ?? "").trim();
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function safeFileNamePart(value: string, fallback = "עובד") {
  const normalized = clean(value).replace(/[\/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return normalized || fallback;
}

function encodePath(path: string) {
  return path
    .split("/")
    .map((segment) => clean(segment))
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function monthKeyParts(monthKey: string) {
  const match = clean(monthKey).match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  return { year: match[1], month: Number(match[2]) };
}

function schoolYearFromMonthKey(monthKey: string) {
  const parts = monthKeyParts(monthKey);
  if (!parts) return "";
  return parts.month >= 9 ? String(Number(parts.year) + 1) : parts.year;
}

function hebrewMonthName(monthKey: string) {
  const parts = monthKeyParts(monthKey);
  return parts ? (HEBREW_MONTH_NAMES[parts.month - 1] || clean(monthKey)) : clean(monthKey);
}

function hebrewMonthYearLabel(monthKey: string) {
  const parts = monthKeyParts(monthKey);
  const name = hebrewMonthName(monthKey);
  return parts ? `${name} ${parts.year}` : name;
}

function payrollApprovalPdfFileName(employeeName: string, monthKey: string, version = 1) {
  const base = `דוח נוכחות - ${safeFileNamePart(employeeName)} - ${hebrewMonthYearLabel(monthKey)} - מאושר`;
  return version > 1 ? `${base} - ${version}.pdf` : `${base}.pdf`;
}

async function restRpcAuth(url: string, anonKey: string, authorization: string, rpc: string, payload: Record<string, unknown>) {
  const response = await fetch(`${url}/rest/v1/rpc/${rpc}`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: authorization,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${rpc}_failed:${response.status}:${detail.slice(0, 180)}`);
  }
  return await response.json();
}

async function restReadService(url: string, serviceKey: string, tableOrPath: string) {
  const response = await fetch(`${url}/rest/v1/${tableOrPath}`, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`service_read_failed:${response.status}:${detail.slice(0, 180)}`);
  }
  return await response.json();
}

async function graphToken() {
  const tenant = clean(Deno.env.get("MS_TENANT_ID"));
  const client = clean(Deno.env.get("MS_CLIENT_ID"));
  const secret = clean(Deno.env.get("MS_CLIENT_SECRET"));
  if (!tenant || !client || !secret) throw new Error("graph_not_configured");
  const body = new URLSearchParams({
    client_id: client,
    client_secret: secret,
    grant_type: "client_credentials",
    scope: "https://graph.microsoft.com/.default",
  });
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) throw new Error(`graph_auth_failed:${response.status}`);
  const payload = await response.json();
  const token = clean(payload?.access_token);
  if (!token) throw new Error("graph_auth_missing_token");
  return token;
}

async function graphRequest(token: string, path: string, options: RequestInit = {}, allow404 = false) {
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  if (allow404 && response.status === 404) return null;
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`graph_request_failed:${response.status}:${detail.slice(0, 220)}`);
  }
  if (response.status === 204) return null;
  return await response.json();
}

function graphShareId(url: string) {
  const bytes = new TextEncoder().encode(url);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return `u!${btoa(binary).replace(/=+$/g, "").replace(/\//g, "_").replace(/\+/g, "-")}`;
}

function looksLikeSharingLink(folderWebUrl: string) {
  try {
    const url = new URL(folderWebUrl);
    return url.pathname.includes("/:f:/") || url.pathname.includes("/:u:/") || url.searchParams.has("e");
  } catch {
    return false;
  }
}

function normalizeDecodedPath(path: string) {
  try {
    return decodeURIComponent(path).replace(/\/+$/, "");
  } catch {
    return path.replace(/\/+$/, "");
  }
}

/** Convert SharePoint Forms/view.aspx?id=... links into canonical folder URLs. */
function normalizeFolderWebUrl(folderWebUrl: string) {
  const raw = clean(folderWebUrl);
  if (!raw) return raw;
  try {
    const url = new URL(raw);
    const path = url.pathname.toLowerCase();
    const isFormsView = path.includes("/forms/view.aspx") || path.includes("/forms/allitems.aspx");
    if (!isFormsView) return raw;
    const folderId = url.searchParams.get("id") || url.searchParams.get("RootFolder") || "";
    if (!folderId) return raw;
    let decoded = folderId;
    try {
      decoded = decodeURIComponent(folderId);
    } catch {
      decoded = folderId;
    }
    if (!decoded.startsWith("/")) return raw;
    return `${url.origin}${decoded}`;
  } catch {
    return raw;
  }
}

async function resolveSharedFolderRoot(token: string, folderWebUrl: string) {
  if (!looksLikeSharingLink(folderWebUrl)) return null;
  const payload = await graphRequest(
    token,
    `/shares/${encodeURIComponent(graphShareId(folderWebUrl))}/driveItem?$select=id,name,webUrl,parentReference,folder,remoteItem`,
    {},
    true,
  );
  if (!payload) return null;
  const item = payload?.remoteItem || payload;
  const driveId = clean(item?.parentReference?.driveId || payload?.parentReference?.driveId);
  const itemId = clean(item?.id || payload?.id);
  const webUrl = clean(item?.webUrl || payload?.webUrl);
  if (!driveId || !itemId) return null;
  return { driveId, itemId, webUrl };
}

async function resolveCanonicalFolderRoot(token: string, folderWebUrl: string, fallbackDriveId: string) {
  const folderUrl = new URL(normalizeFolderWebUrl(folderWebUrl));
  const targetPath = normalizeDecodedPath(folderUrl.pathname);
  const site = await graphRequest(token, `/sites/${SHAREPOINT_HOST}:${SHAREPOINT_SITE_PATH}?$select=id,webUrl`);
  const siteId = clean(site?.id);
  if (!siteId) throw new Error("sharepoint_site_not_found");
  const drives = await graphRequest(token, `/sites/${encodeURIComponent(siteId)}/drives?$select=id,name,webUrl,driveType`);
  const driveRows = Array.isArray(drives?.value) ? drives.value : [];
  let drive = driveRows.find((row: { webUrl?: string }) => {
    if (!row?.webUrl) return false;
    try {
      const drivePath = normalizeDecodedPath(new URL(row.webUrl).pathname);
      return targetPath === drivePath || targetPath.startsWith(`${drivePath}/`);
    } catch {
      return false;
    }
  });
  drive ||= driveRows.find((row: { driveType?: string }) => clean(row?.driveType) === "documentLibrary");
  const driveId = clean(drive?.id) || fallbackDriveId;
  if (!driveId || !drive?.webUrl) throw new Error("sharepoint_document_library_not_found");
  const drivePath = normalizeDecodedPath(new URL(drive.webUrl).pathname);
  if (!(targetPath === drivePath || targetPath.startsWith(`${drivePath}/`))) {
    throw new Error("employee_folder_not_in_document_library");
  }
  const employeeRoot = targetPath.slice(drivePath.length).replace(/^\/+/, "");
  if (!employeeRoot) throw new Error("employee_folder_path_missing");
  const item = await graphRequest(
    token,
    `/drives/${encodeURIComponent(driveId)}/root:/${encodePath(employeeRoot)}?$select=id,name,webUrl,folder`,
    {},
    true,
  );
  const itemId = clean(item?.id);
  if (!itemId) throw new Error("employee_personal_folder_not_found");
  return { driveId, itemId, webUrl: clean(item?.webUrl) };
}

async function resolveEmployeeFolderRoot(token: string, folderWebUrl: string, fallbackDriveId: string) {
  const normalized = normalizeFolderWebUrl(folderWebUrl);
  const shared = await resolveSharedFolderRoot(token, normalized).catch(() => null);
  if (shared) return shared;
  return await resolveCanonicalFolderRoot(token, normalized, fallbackDriveId);
}

async function restRpcService(url: string, serviceKey: string, rpc: string, payload: Record<string, unknown>) {
  const response = await fetch(`${url}/rest/v1/rpc/${rpc}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${rpc}_failed:${response.status}:${detail.slice(0, 180)}`);
  }
  return await response.json();
}

async function verifyTriggerSecret(req: Request, url: string, serviceKey: string) {
  const provided = clean(req.headers.get("x-av2-trigger-secret"));
  if (!provided) return false;
  const expectedEnv = clean(Deno.env.get("AV2_TRIGGER_SECRET"));
  if (expectedEnv && provided === expectedEnv) return true;
  try {
    const verified = await restRpcService(url, serviceKey, "av2_verify_trigger_secret", { p_secret: provided });
    return verified === true;
  } catch {
    return false;
  }
}

async function ensureChildFolder(token: string, driveId: string, parentItemId: string, name: string) {
  const existing = await graphRequest(
    token,
    `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(parentItemId)}:/${encodePath(name)}?$select=id,name,webUrl,folder`,
    {},
    true,
  );
  if (existing?.id && existing?.folder) {
    return { id: clean(existing.id), webUrl: clean(existing.webUrl), name: clean(existing.name) };
  }
  try {
    const created = await graphRequest(
      token,
      `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(parentItemId)}/children`,
      {
        method: "POST",
        body: JSON.stringify({ name, folder: {}, "@microsoft.graph.conflictBehavior": "fail" }),
      },
    );
    return { id: clean(created?.id), webUrl: clean(created?.webUrl), name: clean(created?.name) };
  } catch (error) {
    const raced = await graphRequest(
      token,
      `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(parentItemId)}:/${encodePath(name)}?$select=id,name,webUrl,folder`,
      {},
      true,
    );
    if (raced?.id && raced?.folder) {
      return { id: clean(raced.id), webUrl: clean(raced.webUrl), name: clean(raced.name) };
    }
    throw error;
  }
}

async function uploadUniquePdf(
  token: string,
  driveId: string,
  folderItemId: string,
  employeeName: string,
  monthKey: string,
  startVersion: number,
  pdfBytes: Uint8Array,
) {
  let version = Math.max(1, startVersion);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const fileName = payrollApprovalPdfFileName(employeeName, monthKey, version);
    const existing = await graphRequest(
      token,
      `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(folderItemId)}:/${encodePath(fileName)}?$select=id,name`,
      {},
      true,
    );
    if (existing?.id) {
      version += 1;
      continue;
    }
    const uploadResponse = await fetch(
      `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(folderItemId)}:/${encodePath(fileName)}:/content?@microsoft.graph.conflictBehavior=fail`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/pdf" },
        body: pdfBytes,
      },
    );
    if (uploadResponse.status === 409) {
      version += 1;
      continue;
    }
    if (!uploadResponse.ok) {
      const detail = await uploadResponse.text();
      throw new Error(`sharepoint_upload_failed:${uploadResponse.status}:${detail.slice(0, 220)}`);
    }
    const uploaded = await uploadResponse.json();
    return {
      fileName,
      version,
      sharepointItemId: clean(uploaded?.id),
      sharepointWebUrl: clean(uploaded?.webUrl),
    };
  }
  throw new Error("sharepoint_unique_filename_exhausted");
}

async function loadEmployeeFolderMapping(url: string, serviceKey: string, employeeId: string, monthKey: string) {
  const rows = await restReadService(
    url,
    serviceKey,
    `instructor_employee_folders?select=emp_id,school_year,folder_web_url,updated_at&emp_id=eq.${encodeURIComponent(employeeId)}&order=updated_at.desc`,
  );
  const mappings = (Array.isArray(rows) ? rows : []).filter((row) => clean(row?.folder_web_url));
  if (!mappings.length) throw new Error("employee_personal_folder_not_mapped");
  const schoolYear = schoolYearFromMonthKey(monthKey);
  const matchingYear = mappings.find((row) => clean(row?.school_year) === schoolYear);
  return matchingYear || mappings[0];
}

async function loadFontBytes(url: string, cache: "regular" | "bold") {
  const existing = cache === "regular" ? alefRegularPromise : alefBoldPromise;
  if (existing) return existing;
  const promise = fetch(url).then(async (response) => {
    if (!response.ok) throw new Error(`pdf_font_load_failed:${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  });
  if (cache === "regular") alefRegularPromise = promise;
  else alefBoldPromise = promise;
  return promise;
}

function rtlVisual(value: unknown) {
  const source = clean(value).replace(/\s+/g, " ");
  if (!source) return "";
  const chars = source.split("");
  const levels = bidi.getEmbeddingLevels(source, "rtl");
  const segments = bidi.getReorderSegments(source, levels);
  for (const [start, end] of segments) {
    let left = start;
    let right = end;
    while (left < right) {
      const temp = chars[left];
      chars[left] = chars[right];
      chars[right] = temp;
      left += 1;
      right -= 1;
    }
  }
  return chars.join("");
}

function pdfRtlText(value: unknown) {
  const source = clean(value).replace(/\s+/g, " ");
  // Fontkit lays out numeric and Latin-only text left to right.
  if (!/[\u0590-\u05FF]/u.test(source)) return source;
  const visual = rtlVisual(source);
  if (!visual) return "";
  // pdf-lib/fontkit applies RTL glyph ordering for the embedded Hebrew font.
  // Feed it the reverse of the Unicode visual order so the final PDF renders
  // the intended RTL order while keeping LTR runs (dates, times, IDs) intact.
  return Array.from(visual).reverse().join("");
}

function formatDate(value: unknown) {
  const source = clean(value);
  const match = source.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : source;
}

function attendanceDateSortKey(value: unknown) {
  const source = clean(value);
  const iso = source.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const display = source.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})/);
  if (display) {
    return `${display[3]}-${display[2].padStart(2, "0")}-${display[1].padStart(2, "0")}`;
  }
  return "9999-99-99";
}

function formatApprovalTime(value: unknown) {
  const source = clean(value);
  if (!source) return "—";
  const date = new Date(source);
  if (Number.isNaN(date.getTime())) return source;
  return new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function toNumber(value: unknown) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function formatDurationHours(value: unknown) {
  const totalMinutes = Math.max(0, Math.round(toNumber(value) * 60));
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
}

async function buildPdfBytes(payload: {
  employeeName: string;
  employeeId: string;
  monthKey: string;
  employeeApprovalName: string;
  employeeApprovalAt: string;
  managerApprovalName: string;
  managerApprovalAt: string;
  approvedSnapshot: Record<string, unknown>;
  bonusTotal?: number;
}) {
  const [regularBytes, boldBytes] = await Promise.all([
    loadFontBytes(ALEF_REGULAR_URL, "regular"),
    loadFontBytes(ALEF_BOLD_URL, "bold"),
  ]);

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Alef subsets cleanly with pdf-lib/fontkit. Arimo subset:true produced a
  // corrupt Hebrew glyph map while subset:false crashed fontkit during save.
  const regular = await pdf.embedFont(regularBytes, { subset: true });
  const bold = await pdf.embedFont(boldBytes, { subset: true });
  const PAGE_W = 595;
  const PAGE_H = 842;
  const RIGHT = 555;
  const LEFT = 40;
  const CONTENT_W = RIGHT - LEFT;
  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = 792;

  const drawRtl = (logicalText: unknown, xRight: number, yPos: number, size: number, font = regular, color = rgb(0.13, 0.16, 0.22)) => {
    const pdfText = pdfRtlText(logicalText);
    const width = font.widthOfTextAtSize(pdfText, size);
    page.drawText(pdfText, { x: Math.max(LEFT, xRight - width), y: yPos, size, font, color });
  };

  // Match the approved visual reference: logo, large right-aligned title,
  // turquoise separator and a pale employee/month strip.
  let logo: Awaited<ReturnType<typeof pdf.embedPng>> | null = null;
  try {
    const source = await fetch('https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/invitations/logos/taasiyeda-logo.png');
    if (source.ok) logo = await pdf.embedPng(new Uint8Array(await source.arrayBuffer()));
  } catch (error) {
    console.warn('[payroll-attendance-pdf-dispatch] branding logo unavailable', error);
  }
  const turquoise = rgb(0.025, 0.56, 0.7);
  const paleBlue = rgb(0.93, 0.97, 0.98);
  const darkNavy = rgb(0.065, 0.12, 0.21);
  const drawCentered = (value: unknown, center: number, atY: number, size: number, font = regular, color = darkNavy) => {
    const rendered = pdfRtlText(value);
    page.drawText(rendered, { x: center - font.widthOfTextAtSize(rendered, size) / 2, y: atY, size, font, color });
  };
  const drawHeader = (first = true) => {
    if (logo) {
      const scale = Math.min(73 / logo.width, 58 / logo.height);
      page.drawImage(logo, { x: LEFT + 2, y: 744, width: logo.width * scale, height: logo.height * scale });
    } else {
      drawRtl('תעשיידע', LEFT + 76, 783, 10, bold, darkNavy);
    }
    drawRtl(first ? 'דוח נוכחות חודשי' : 'דוח נוכחות חודשי – המשך', RIGHT, 765, first ? 22 : 15, bold, darkNavy);
    page.drawRectangle({ x: LEFT, y: 734, width: CONTENT_W, height: 3.5, color: turquoise });
    if (first) {
      const parts = monthKeyParts(payload.monthKey);
      const firstDay = parts ? `01.${String(parts.month).padStart(2, '0')}.${parts.year}` : '';
      const lastDay = parts ? `${new Date(Number(parts.year), parts.month, 0).getDate()}.${String(parts.month).padStart(2, '0')}.${parts.year}` : '';
      page.drawRectangle({ x: LEFT, y: 696, width: CONTENT_W, height: 29, color: paleBlue });
      drawCentered(`שם העובד: ${payload.employeeName} | מספר עובד ${payload.employeeId} | חודש ${hebrewMonthName(payload.monthKey)} (${firstDay}–${lastDay})`, PAGE_W / 2, 705, 10.1, bold);
      y = 685;
    } else {
      drawRtl(`שם העובד: ${payload.employeeName} | ${hebrewMonthYearLabel(payload.monthKey)}`, RIGHT, 711, 9, regular, darkNavy);
      y = 690;
    }
  };

  drawHeader(true);
  const snapshotRows = Array.isArray(payload.approvedSnapshot?.rows)
    ? payload.approvedSnapshot.rows as Record<string, unknown>[]
    : [];
  const rows = snapshotRows
    .map((row, sourceIndex) => ({ row, sourceIndex }))
    .sort((left, right) => {
      const dateCompare = attendanceDateSortKey(left.row.date).localeCompare(attendanceDateSortKey(right.row.date));
      if (dateCompare) return dateCompare;
      // Generated rows such as travel-time cancellation have no start time;
      // keep them after the timed activity for the same calendar day.
      const leftTime = clean(left.row.startTime) || "99:99";
      const rightTime = clean(right.row.startTime) || "99:99";
      const timeCompare = leftTime.localeCompare(rightTime);
      return timeCompare || left.sourceIndex - right.sourceIndex;
    })
    .map(({ row }) => row);
  const totalHours = rows.reduce((sum, row) => sum + toNumber(row.workHours), 0);
  const usesPublicTransport = (row: Record<string, unknown>) =>
    row.publicTransport === true || row.publicTransport === "true" || row.publicTransport === 1;
  const isMixedDaily = (row: Record<string, unknown>) =>
    clean(row.generationKind) === "daily_travel_cancellation";
  const totalKm = rows.reduce((sum, row) => {
    return (usesPublicTransport(row) && !isMixedDaily(row)) ? sum : sum + toNumber(row.kilometers);
  }, 0);
  const totalPublicTransportCost = rows.reduce((sum, row) =>
    (usesPublicTransport(row) || (isMixedDaily(row) && toNumber(row.publicTransportCost) > 0))
      ? sum + toNumber(row.publicTransportCost)
      : sum, 0);
  const totalExpenses = rows.reduce((sum, row) => sum + toNumber(row.expenses), 0);
  // Six summary boxes, arranged RTL in two rows like the shared reference.
  // Only source-approved values are used. Cancellation remains a separate type.
  const workDays = new Set(rows.filter(row => clean(row.activityType) !== 'ביטול זמן')
    .map(row => clean(row.date)).filter(Boolean)).size;
  const hoursFor = (predicate: (type: string) => boolean) => rows.reduce((sum, row) =>
    sum + (predicate(clean(row.activityType)) ? toNumber(row.workHours) : 0), 0);
  const instruction = hoursFor(type => /^(קורס|סדנה|סדנאות)/.test(type));
  const training = hoursFor(type => type === 'הכשרה');
  const operations = hoursFor(type => type === 'תפעול');
  const cancellation = hoursFor(type => type === 'ביטול זמן');
  const other = totalHours - instruction - training - operations - cancellation;
  const values: Array<[string, string]> = [
    ['ימי עבודה', String(workDays)],
    ['סה״כ קילומטר', String(Number(totalKm.toFixed(1)))],
    ['סה״כ הוצאות', `₪${totalExpenses.toFixed(2)}`],
    ['סה״כ שעות הדרכה', formatDurationHours(instruction)],
    ['סה״כ שעות תפעול', formatDurationHours(operations)],
    ['סה״כ שעות הכשרה', formatDurationHours(training)],
  ];
  const boxWidth = 131;
  const boxGap = 15;
  const firstBoxX = (PAGE_W - (3 * boxWidth + 2 * boxGap)) / 2;
  for (let i = 0; i < values.length; i += 1) {
    const col = 2 - i % 3;
    const row = Math.floor(i / 3);
    const x = firstBoxX + col * (boxWidth + boxGap);
    const top = 674 - row * 78;
    page.drawRectangle({ x, y: top - 65, width: boxWidth, height: 65,
      borderColor: darkNavy, borderWidth: 1.1, color: rgb(1, 1, 1) });
    drawCentered(values[i][0], x + boxWidth / 2, top - 24, 10.2, bold);
    drawCentered(values[i][1], x + boxWidth / 2, top - 50, 12.2, bold);
  }
  // Additional work categories are retained in the detailed rows.
  // Do not silently fold travel cancellation into teaching/training.
  const extras = [
    rows.some(usesPublicTransport) ? `סה״כ עלות תחבורה ציבורית: ₪${totalPublicTransportCost.toFixed(2)}` : '',
    cancellation > 0 ? `ביטול זמן: ${formatDurationHours(cancellation)}` : '',
    other > 0.001 ? `סוגי פעילות נוספים: ${formatDurationHours(other)}` : '',
  ].filter(Boolean);
  const bonusTotal = toNumber(payload.bonusTotal);
  if (bonusTotal > 0) {
    drawRtl(`בונוסים מאושרים – סה״כ ${Number.isInteger(bonusTotal) ? bonusTotal : bonusTotal.toFixed(2)} ₪`, RIGHT, 518, 9.5, bold, darkNavy);
  }
  if (extras.length) drawRtl(extras.join(' | '), RIGHT, 507, 8.5, regular, rgb(0.31, 0.4, 0.48));
  drawRtl('פירוט דיווחי נוכחות:', RIGHT, 489, 12.5, bold, darkNavy);
  y = 474;
  const cellEdges = [RIGHT, 490, 429, 230, 145, 90, LEFT];
  const headers = ['תאריך', 'סוג', 'פעילות / פרטים', 'שעות דיווח', 'משך', 'נסיעה'];
  const headerTable = () => {
    page.drawRectangle({ x: LEFT, y: y - 25, width: CONTENT_W, height: 25, color: paleBlue });
    for (let i = 0; i < headers.length; i += 1) {
      drawCentered(headers[i], (cellEdges[i] + cellEdges[i + 1]) / 2, y - 17, 8.4, bold, rgb(0.23, 0.37, 0.43));
    }
    page.drawLine({ start: { x: LEFT, y: y - 25 }, end: { x: RIGHT, y: y - 25 }, thickness: 0.85, color: turquoise });
    y -= 25;
  };
  headerTable();
  const fitCell = (value: unknown, maxWidth: number, size: number, font = regular) => {
    const source = clean(value);
    if (font.widthOfTextAtSize(pdfRtlText(source), size) <= maxWidth) return source;
    let low = 0;
    let high = source.length;
    while (low < high) {
      const n = Math.ceil((low + high) / 2);
      if (font.widthOfTextAtSize(pdfRtlText(source.slice(0, n) + '…'), size) <= maxWidth) low = n;
      else high = n - 1;
    }
    return source.slice(0, low).trimEnd() + '…';
  };
  const continuePage = () => {
    page = pdf.addPage([PAGE_W, PAGE_H]);
    drawHeader(false);
    headerTable();
  };
  if (!rows.length) {
    drawCentered('לא קיימים דיווחים בחודש זה', PAGE_W / 2, y - 24, 10);
    y -= 40;
  }
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] || {};
    const type = clean(row.activityType) || 'פעילות';
    const program = clean(row.program) || clean(row.activityNameSnapshot);
    const parts = [program || '—'];
    if (type === 'קורס' && clean(row.school)) parts.push(clean(row.school));
    if (type === 'קורס' && clean(row.meetingNo)) parts.push(`מפגש ${clean(row.meetingNo)}`);
    const description = parts.filter(Boolean).join(' · ');
    const maxDescription = cellEdges[2] - cellEdges[3] - 10;
    const needsTwoLines = regular.widthOfTextAtSize(pdfRtlText(description), 7.6) > maxDescription;
    const rowHeight = needsTwoLines ? 25 : 19;
    if (y - rowHeight < 155) continuePage();
    page.drawRectangle({ x: LEFT, y: y - rowHeight, width: CONTENT_W, height: rowHeight,
      color: index % 2 === 0 ? rgb(1, 1, 1) : rgb(0.96, 0.98, 0.99) });
    const baseline = y - (rowHeight + 8) / 2;
    drawCentered(formatDate(row.date), (cellEdges[0] + cellEdges[1]) / 2, baseline, 7.7);
    drawCentered(fitCell(type, cellEdges[1] - cellEdges[2] - 7, 7.8),
      (cellEdges[1] + cellEdges[2]) / 2, baseline, 7.8);
    if (needsTwoLines) {
      const words = description.split(/\s+/);
      let first = '';
      let cursor = 0;
      while (cursor < words.length && regular.widthOfTextAtSize(
        pdfRtlText([first, words[cursor]].filter(Boolean).join(' ')), 7.6) <= maxDescription) {
        first = [first, words[cursor]].filter(Boolean).join(' ');
        cursor += 1;
      }
      if (!first) first = fitCell(description, maxDescription, 7.6);
      const second = fitCell(words.slice(cursor).join(' '), maxDescription, 7.6);
      drawCentered(first, (cellEdges[2] + cellEdges[3]) / 2, y - 11, 7.6);
      if (second) drawCentered(second, (cellEdges[2] + cellEdges[3]) / 2, y - 21, 7.6);
    } else {
      drawCentered(description, (cellEdges[2] + cellEdges[3]) / 2, baseline, 7.6);
    }
    const startTime = clean(row.startTime);
    const endTime = clean(row.endTime);
    drawCentered(startTime && endTime ? `${startTime.slice(0, 5)}–${endTime.slice(0, 5)}` : '—',
      (cellEdges[3] + cellEdges[4]) / 2, baseline, 7.6);
    drawCentered(formatDurationHours(row.workHours),
      (cellEdges[4] + cellEdges[5]) / 2, baseline, 8);
    const km = (usesPublicTransport(row) && !isMixedDaily(row)) ? 0 : toNumber(row.kilometers);
    const ptCost = toNumber(row.publicTransportCost);
    const hasPt = usesPublicTransport(row) || (isMixedDaily(row) && ptCost > 0);
    const travelCenter = (cellEdges[5] + cellEdges[6]) / 2;
    if (hasPt && km > 0) {
      const mixed = `${Number(km.toFixed(1))} ק״מ + ₪${ptCost.toFixed(2)}`;
      drawCentered(mixed, travelCenter, baseline, 7.2);
    } else if (hasPt) {
      const fare = `₪${ptCost.toFixed(2)}`;
      page.drawText(fare, { x: travelCenter - regular.widthOfTextAtSize(fare, 8) / 2,
        y: baseline, size: 8, font: regular, color: darkNavy });
    } else {
      drawCentered(km > 0 ? `${Number(km.toFixed(1))} ק״מ` : '—', travelCenter, baseline, 8);
    }
    page.drawLine({ start: { x: LEFT, y: y - rowHeight },
      end: { x: RIGHT, y: y - rowHeight }, thickness: 0.4, color: rgb(0.83, 0.88, 0.9) });
    y -= rowHeight;
  }

  // Approval data is the existing approved snapshot; no signatures are invented.
  if (y < 155) {
    page = pdf.addPage([PAGE_W, PAGE_H]);
    drawHeader(false);
    y = 679;
  }
  const approvalTop = Math.min(151, y - 20);
  drawRtl('אישור וחתימה', RIGHT, approvalTop, 12.8, bold, darkNavy);
  page.drawLine({ start: { x: LEFT, y: approvalTop - 8 },
    end: { x: RIGHT, y: approvalTop - 8 }, thickness: 0.9, color: turquoise });
  const workerX = RIGHT - 128;
  const managerX = LEFT + 128;
  drawCentered('אישור המדריך:', workerX, approvalTop - 31, 9.6, bold);
  drawCentered(`חתימה דיגיטלית של ${payload.employeeApprovalName || payload.employeeName}`,
    workerX, approvalTop - 50, 8.7);
  drawCentered(formatApprovalTime(payload.employeeApprovalAt) || 'לא אושר',
    workerX, approvalTop - 65, 8.2, regular, rgb(0.3, 0.39, 0.47));
  drawCentered('אישור המנהל:', managerX, approvalTop - 31, 9.6, bold);
  drawCentered(`חתימה דיגיטלית של ${payload.managerApprovalName || '—'}`,
    managerX, approvalTop - 50, 8.7);
  drawCentered(formatApprovalTime(payload.managerApprovalAt) || 'לא אושר',
    managerX, approvalTop - 65, 8.2, regular, rgb(0.3, 0.39, 0.47));
  const bytes = await pdf.save();
  return new Uint8Array(bytes);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let diagnosticStage = "initialization";
  let diagnosticEmployeeId = "";
  let diagnosticMonthKey = "";
  try {
    const supabaseUrl = clean(Deno.env.get("SUPABASE_URL"));
    const supabaseAnonKey = clean(Deno.env.get("SUPABASE_ANON_KEY"));
    const supabaseServiceRole = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
    const authorization = clean(req.headers.get("authorization"));
    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRole || !authorization) {
      throw new Error("supabase_env_not_configured");
    }

    const body = await req.json().catch(() => ({}));
    const employeeId = clean(body?.employeeId || body?.employee_id);
    const employeeNameInput = clean(body?.employeeName || body?.employee_name);
    const monthKey = clean(body?.monthKey || body?.month_key);
    diagnosticEmployeeId = employeeId;
    diagnosticMonthKey = monthKey;
    let managerApprovalName = clean(body?.managerApprovalName || body?.manager_approval_name);
    let managerApprovalAt = clean(body?.managerApprovalAt || body?.manager_approval_at);
    let employeeApprovalName = clean(body?.employeeApprovalName || body?.employee_approval_name);
    let employeeApprovalAt = clean(body?.employeeApprovalAt || body?.employee_approval_at);
    let approvedSnapshot = (body?.approvedSnapshot && typeof body.approvedSnapshot === "object")
      ? body.approvedSnapshot as Record<string, unknown>
      : {};
    const wantsRetry = body?.retry === true || body?.retry === "true" || body?.mode === "retry";
    const wantsForceRegenerate = body?.forceRegenerate === true || body?.force_regenerate === true;
    const suppressEmail = body?.suppressEmail === true || body?.suppress_email === true;
    const wantsPayrollSummary = body?.mode === "payroll_summary";
    const payrollDispatchId = clean(body?.dispatchId || body?.dispatch_id);
    const bearerToken = authorization.replace(/^Bearer\s+/i, "").trim();
    const isServiceCaller = bearerToken === supabaseServiceRole;
    const isSecretRetry = wantsRetry && await verifyTriggerSecret(req, supabaseUrl, supabaseServiceRole);
    const isRetryCaller = wantsRetry && (isSecretRetry || isServiceCaller);
    if (wantsRetry && !isRetryCaller) throw new Error("not_authorized");
    if (wantsForceRegenerate && !isRetryCaller) throw new Error("not_authorized");
    if (wantsPayrollSummary && (!isRetryCaller || !payrollDispatchId)) throw new Error("not_authorized");

    if (!employeeId || !monthKey) throw new Error("employee_id_and_month_required");

    let currentUser: Record<string, unknown> | null = null;
    if (!isRetryCaller) {
      const currentUserRows = await restRpcAuth(supabaseUrl, supabaseAnonKey, authorization, "get_current_app_user", {});
      currentUser = (Array.isArray(currentUserRows) ? currentUserRows[0] : currentUserRows) as Record<string, unknown>;
      const role = clean(currentUser?.role).toLowerCase();
      if (!currentUser?.is_active || !["admin", "operation_manager", "activities_manager", "manager", "instructor_manager"].includes(role)) {
        throw new Error("not_authorized");
      }
      // A logged-in admin may repair a missing PDF without emailing the employee.
      // This does not allow force regeneration or changing an existing approval.
      if (suppressEmail && role !== "admin") throw new Error("not_authorized");
    }

    diagnosticStage = "read-month-approval";
    const monthApprovalRows = await restReadService(
      supabaseUrl,
      supabaseServiceRole,
      `attendance_month_approvals?select=status,submitted_at,submitted_by_name,manager_approved_at,manager_approved_by_user_id,manager_approved_by_name,manager_approved_snapshot,manager_pdf_sharepoint_url,manager_pdf_sharepoint_item_id,manager_pdf_file_name,manager_pdf_version&emp_id=eq.${encodeURIComponent(employeeId)}&month_key=eq.${encodeURIComponent(monthKey)}&limit=1`,
    );
    const approvalRow = Array.isArray(monthApprovalRows) ? monthApprovalRows[0] : null;
    if (!approvalRow) throw new Error("attendance_month_not_found");

    const approvalStatus = clean(approvalRow.status).toLowerCase();
    const existingPdfUrl = clean(approvalRow.manager_pdf_sharepoint_url);
    const existingPdfItemId = clean(approvalRow.manager_pdf_sharepoint_item_id);
    const existingPdfFileName = clean(approvalRow.manager_pdf_file_name);
    const existingPdfVersion = Number(approvalRow.manager_pdf_version || 0);
    const isLockedApproval = approvalStatus === "locked" && Boolean(clean(approvalRow.manager_approved_at));
    const isSubmittedApproval = approvalStatus === "submitted";
    if (suppressEmail && !isRetryCaller && (!isLockedApproval || existingPdfUrl)) {
      throw new Error("not_authorized");
    }

    if (!isSubmittedApproval && !isLockedApproval) {
      throw new Error("employee_month_not_submitted");
    }

    // After manager approval the month is locked. PDF generation/retry must use
    // the locked approved snapshot so artifacts cannot drift from the approval.
    if (isLockedApproval) {
      const signedAt = clean(approvalRow.manager_approved_at);
      if (managerApprovalAt && Date.parse(managerApprovalAt) !== Date.parse(signedAt)) {
        throw new Error("attendance_manager_signature_changed");
      }
      managerApprovalAt = signedAt;
      if (approvalRow.manager_approved_snapshot && typeof approvalRow.manager_approved_snapshot === "object") {
        approvedSnapshot = approvalRow.manager_approved_snapshot as Record<string, unknown>;
      }
      managerApprovalName = managerApprovalName || clean(approvalRow.manager_approved_by_name);
      employeeApprovalName = employeeApprovalName || clean(approvalRow.submitted_by_name);
      employeeApprovalAt = employeeApprovalAt || clean(approvalRow.submitted_at);
      if (isRetryCaller) {
        const approverUserId = clean(approvalRow.manager_approved_by_user_id);
        if (approverUserId) {
          const approverRows = await restReadService(
            supabaseUrl,
            supabaseServiceRole,
            `users?select=auth_user_id,full_name,name,email,auth_email,is_active&auth_user_id=eq.${encodeURIComponent(approverUserId)}&is_active=eq.true&limit=1`,
          );
          currentUser = (Array.isArray(approverRows) ? approverRows[0] : null) as Record<string, unknown> | null;
        }
      }
    } else if (!isRetryCaller) {
      const monthRows = await restRpcAuth(supabaseUrl, supabaseAnonKey, authorization, "get_payroll_attendance_month_statuses", {
        p_month_key: monthKey,
        p_employee_ids: [employeeId],
      });
      const monthRow = Array.isArray(monthRows) ? monthRows[0] : null;
      if (!monthRow) throw new Error("employee_month_not_visible_to_user");
      employeeApprovalName = employeeApprovalName || clean(monthRow.submitted_by_name);
      employeeApprovalAt = employeeApprovalAt || clean(monthRow.submitted_at);
    }

    if (!managerApprovalName) throw new Error("manager_name_required");
    managerApprovalAt = managerApprovalAt || new Date().toISOString();

    let bonusTotal = 0;
    if (wantsPayrollSummary) {
      diagnosticStage = "read-payroll-dispatch";
      if (!isLockedApproval) throw new Error("employee_month_not_signed");
      const dispatchRows = await restReadService(
        supabaseUrl,
        supabaseServiceRole,
        `payroll_attendance_dispatches?select=id,approval_id,summary_mailed_at&id=eq.${encodeURIComponent(payrollDispatchId)}&employee_id=eq.${encodeURIComponent(employeeId)}&month_key=eq.${encodeURIComponent(monthKey)}&limit=1`,
      );
      const dispatch = Array.isArray(dispatchRows) ? dispatchRows[0] : null;
      if (!dispatch) throw new Error("payroll_dispatch_not_found");
      if (clean(dispatch.summary_mailed_at)) {
        return json({ employeeId, monthKey, payrollSummary: true, alreadyMailed: true, mailSent: false });
      }
      const bonusRows = await restReadService(
        supabaseUrl,
        supabaseServiceRole,
        `attendance_course_bonuses?select=amount&emp_id=eq.${encodeURIComponent(employeeId)}&month_key=eq.${encodeURIComponent(monthKey)}&decision=eq.approved&payroll_approval_id=eq.${encodeURIComponent(clean(dispatch.approval_id))}`,
      );
      bonusTotal = (Array.isArray(bonusRows) ? bonusRows : []).reduce((sum, row) => sum + toNumber(row?.amount), 0);
    }

    // Idempotent retry: never upload a second PDF once metadata is attached.
    if (isLockedApproval && existingPdfUrl && existingPdfFileName && !wantsForceRegenerate && !wantsPayrollSummary) {
      return json({
        employeeId,
        employeeName: safeFileNamePart(employeeNameInput || clean((approvedSnapshot as { employeeName?: string })?.employeeName) || `עובד ${employeeId}`, `עובד ${employeeId}`),
        monthKey,
        fileName: existingPdfFileName,
        managerPdfVersion: Number.isFinite(existingPdfVersion) ? existingPdfVersion : 1,
        sharepointItemId: existingPdfItemId,
        sharepointWebUrl: existingPdfUrl,
        sharepointFolderWebUrl: "",
        employeeEmail: "",
        reusedExistingPdf: true,
        mailSent: false,
        mailError: "",
        mailedAt: "",
        attachedToApproval: true,
      });
    }

    diagnosticStage = "read-employee-details";
    const contactRows = await restReadService(
      supabaseUrl,
      supabaseServiceRole,
      `contacts_instructors?select=emp_id,full_name,email&emp_id=eq.${encodeURIComponent(employeeId)}&limit=1`,
    );
    const userRows = await restReadService(
      supabaseUrl,
      supabaseServiceRole,
      `users?select=emp_id,full_name,name,email,auth_email,is_active&emp_id=eq.${encodeURIComponent(employeeId)}&is_active=eq.true&limit=1`,
    );
    const contact = Array.isArray(contactRows) ? contactRows[0] : null;
    const user = Array.isArray(userRows) ? userRows[0] : null;
    const employeeName = safeFileNamePart(
      employeeNameInput
      || clean((approvedSnapshot as { employeeName?: string })?.employeeName)
      || clean(contact?.full_name)
      || clean(user?.full_name)
      || clean(user?.name)
      || `עובד ${employeeId}`,
      `עובד ${employeeId}`,
    );
    const employeeEmail = clean(contact?.email || user?.auth_email || user?.email).toLowerCase();
    const mailDeferred = !wantsPayrollSummary && !suppressEmail && monthKey >= PAYROLL_SUMMARY_START_MONTH;
    const mailSuppressed = suppressEmail || mailDeferred;
    if (!employeeEmail && !mailSuppressed) throw new Error("employee_email_missing");

    const monthText = hebrewMonthYearLabel(monthKey);
    const monthFolderName = hebrewMonthName(monthKey);
    const nextVersion = Number.isFinite(existingPdfVersion) && existingPdfVersion > 0 ? existingPdfVersion + 1 : 1;
    diagnosticStage = "render-pdf";
    const pdfBytes = await buildPdfBytes({
      employeeName,
      employeeId,
      monthKey,
      employeeApprovalName: employeeApprovalName || employeeName,
      employeeApprovalAt,
      managerApprovalName,
      managerApprovalAt,
      approvedSnapshot,
      bonusTotal,
    });

    diagnosticStage = "resolve-employee-folder";
    const mapping = await loadEmployeeFolderMapping(supabaseUrl, supabaseServiceRole, employeeId, monthKey);
    const folderWebUrl = clean(mapping?.folder_web_url);
    if (!folderWebUrl) throw new Error("employee_personal_folder_not_mapped");

    diagnosticStage = "microsoft-graph-auth";
    const graphAccessToken = await graphToken();
    const fallbackDriveId = clean(Deno.env.get("MS_SHAREPOINT_DRIVE_ID")) || DEFAULT_DRIVE_ID;
    diagnosticStage = "resolve-sharepoint-folder";
    const employeeRoot = await resolveEmployeeFolderRoot(graphAccessToken, folderWebUrl, fallbackDriveId);
    const payrollFolder = await ensureChildFolder(graphAccessToken, employeeRoot.driveId, employeeRoot.itemId, PAYROLL_SUBFOLDER);
    const monthFolder = await ensureChildFolder(graphAccessToken, employeeRoot.driveId, payrollFolder.id, monthFolderName);
    if (!monthFolder.id) throw new Error("sharepoint_month_folder_missing");

    // Upload a new unique PDF for this approval snapshot. Duplicate prevention for
    // retries is enforced by returning existing manager_pdf_* metadata above and
    // by attach_manager_attendance_month_pdf idempotency in the database.
    diagnosticStage = "upload-sharepoint-pdf";
    const uploaded = await uploadUniquePdf(
      graphAccessToken,
      employeeRoot.driveId,
      monthFolder.id,
      employeeName,
      monthKey,
      nextVersion,
      pdfBytes,
    );
    if (!uploaded.sharepointWebUrl || !uploaded.sharepointItemId) throw new Error("sharepoint_upload_missing_url");

    let attachedToApproval = false;
    if (isLockedApproval && !wantsPayrollSummary) {
      diagnosticStage = "attach-pdf-to-approval";
      const attached = await restRpcService(supabaseUrl, supabaseServiceRole, "store_manager_attendance_pdf_for_approval", {
        p_employee_id: employeeId,
        p_month_key: monthKey,
        p_expected_signed_at: clean(approvalRow.manager_approved_at),
        p_replace: wantsForceRegenerate,
        p_manager_pdf_sharepoint_url: uploaded.sharepointWebUrl,
        p_manager_pdf_sharepoint_item_id: uploaded.sharepointItemId,
        p_manager_pdf_file_name: uploaded.fileName,
        p_manager_pdf_version: uploaded.version,
      });
      attachedToApproval = attached?.attached === true || attached?.already_attached === true;
      if (!wantsForceRegenerate && attached?.already_attached === true && clean(attached?.manager_pdf_sharepoint_url)) {
        return json({
          employeeId,
          employeeName,
          monthKey,
          fileName: clean(attached.manager_pdf_file_name) || uploaded.fileName,
          managerPdfVersion: Number(attached.manager_pdf_version || uploaded.version),
          sharepointItemId: clean(attached.manager_pdf_sharepoint_item_id) || uploaded.sharepointItemId,
          sharepointWebUrl: clean(attached.manager_pdf_sharepoint_url),
          sharepointFolderWebUrl: monthFolder.webUrl,
          employeeEmail,
          reusedExistingPdf: true,
          mailSent: false,
          mailError: "",
          mailedAt: "",
          attachedToApproval: true,
        });
      }
    }

    // Email delivery is best-effort and must not invalidate approval or PDF.
    // Forced regenerations may explicitly suppress delivery so repaired artifacts
    // can be verified before any employee receives a replacement.
    let mailedAt = "";
    let mailError = "";
    const sender = clean(Deno.env.get("MS_MAIL_SENDER")).toLowerCase();
    if (mailSuppressed) {
      console.info("[payroll-attendance-pdf-dispatch] email suppressed", {
        employeeId,
        monthKey,
        managerPdfVersion: uploaded.version,
        deferredToPayroll: mailDeferred,
      });
    } else if (!sender) {
      mailError = "mail_sender_not_configured";
    } else {
      try {
        const emailBody = [
          "שלום,",
          "",
          "מצורף דוח הנוכחות המאושר לחודש המבוקש.",
          `חודש: ${monthText}`,
          `קישור SharePoint: ${uploaded.sharepointWebUrl}`,
          "",
          "בברכה",
          "מערכת הנוכחות",
        ].join("\n");
        const mailResponse = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`, {
          method: "POST",
          headers: { Authorization: `Bearer ${graphAccessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            message: {
              subject: `דוח נוכחות מאושר - ${employeeName} - ${monthText}`,
              body: { contentType: "Text", content: emailBody },
              toRecipients: [{ emailAddress: { address: employeeEmail } }],
              attachments: [{
                "@odata.type": "#microsoft.graph.fileAttachment",
                name: uploaded.fileName,
                contentType: "application/pdf",
                contentBytes: toBase64(pdfBytes),
              }],
            },
            saveToSentItems: false,
          }),
        });
        if (!mailResponse.ok) {
          const detail = await mailResponse.text();
          mailError = `mail_send_failed:${mailResponse.status}:${detail.slice(0, 220)}`;
        } else {
          mailedAt = new Date().toISOString();
        }
      } catch (error) {
        mailError = `mail_send_failed:network:${clean((error as Error)?.message).slice(0, 220)}`;
      }
    }
    if (mailError) {
      console.error("[payroll-attendance-pdf-dispatch] email delivery failed after PDF persistence", {
        employeeId,
        monthKey,
        error: mailError,
      });
    }
    if (wantsPayrollSummary) {
      diagnosticStage = "store-payroll-summary";
      await restRpcService(supabaseUrl, supabaseServiceRole, "store_payroll_summary_result", {
        p_dispatch_id: payrollDispatchId,
        p_mailed_at: mailedAt || null,
        p_pdf_sharepoint_url: uploaded.sharepointWebUrl,
        p_error: mailError ? mailError.split(":").slice(0, 2).join(":") : null,
      });
    }

    return json({
      employeeId,
      employeeName,
      monthKey,
      fileName: uploaded.fileName,
      managerPdfVersion: uploaded.version,
      sharepointItemId: uploaded.sharepointItemId,
      sharepointWebUrl: uploaded.sharepointWebUrl,
      sharepointFolderWebUrl: monthFolder.webUrl,
      employeeEmail,
      reusedExistingPdf: false,
      mailSent: !mailSuppressed && !mailError,
      mailSuppressed,
      mailDeferred,
      payrollSummary: wantsPayrollSummary,
      mailError: mailError ? mailError.split(":").slice(0, 2).join(":") : "",
      mailedAt,
      attachedToApproval,
    });
  } catch (error) {
    const message = clean((error as Error)?.message) || "payroll_attendance_pdf_dispatch_failed";
    console.error("[payroll-attendance-pdf-dispatch] failed", {
      employeeId: diagnosticEmployeeId, monthKey: diagnosticMonthKey,
      stage: diagnosticStage, error: message,
      stack: (error as Error)?.stack?.slice(0, 1200) || "",
    });
    const status = message === "not_authorized" ? 403 : 500;
    return json({ error: message }, status);
  }
});
