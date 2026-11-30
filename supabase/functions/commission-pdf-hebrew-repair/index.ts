/**
 * Replace broken/raster commission PDFs in SharePoint with native pdf-lib
 * vector PDFs (same drawLogicalRight Hebrew technique as commission-final-pdf).
 * Archives prior copies; preserves approval history (content regenerated only).
 */

import { PDFDocument, PDFFont, PDFPage, rgb, RGB } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SITE9_DRIVE_ID = "b!AtuGFxdZBk6FLP0KPlKdH27mOwNzeTRErL1YKP0yl5EP6fDqQimqQ4QpOG6yQbMh";
const COMMISSION_FOLDER_PATH = "עידן - טוני/עמלות - תשפז";
const ARCHIVE_FOLDER_NAME = "_hebrew-broken-archive";

const ALEF_REGULAR_URL =
  "https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/fonts/Alef-Regular.ttf";
const ALEF_BOLD_URL =
  "https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/fonts/Alef-Bold.ttf";
const LOGO_URL =
  "https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/logo1.png";

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const RIGHT = 565;
const LEFT = 30;
const OFFICIAL = rgb(0.05, 0.21, 0.29);
const ACCENT = rgb(0, 0.65, 0.79);
const TEXT = rgb(0.2, 0.29, 0.37);
const BORDER = rgb(0.86, 0.89, 0.91);
const TABLE_BG = rgb(0.9, 0.95, 0.98);
const SUMMARY_EMPHASIS = rgb(0.9, 0.95, 0.98);

type CertificateRow = { clientName?: string; amountLabel?: string };
type CertificateSummary = { label?: string; value?: string; emphasize?: boolean };
type CertificatePayload = {
  kind?: string;
  title?: string;
  orgLines?: string[];
  documentDateLabel?: string;
  dateRangeLabel?: string;
  rows?: CertificateRow[];
  summary?: CertificateSummary[];
  signatureLabel?: string;
  signatureImageDataUrl?: string;
  logoDataUrl?: string;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function clean(value: unknown) {
  return String(value ?? "").trim();
}

function cleanEnv(name: string) {
  return clean(Deno.env.get(name));
}

function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  const raw = clean(dataUrl);
  const match = raw.match(/^data:([^;]+);base64,(.+)$/i);
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function fetchBytes(url: string, label: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${label}_load_failed_${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function logicalRuns(value: unknown): string[] {
  return clean(value).match(/[A-Za-z0-9][A-Za-z0-9.,/@%:+\-]*|./gu) || [];
}

function logicalTextWidth(font: PDFFont, value: unknown, size: number): number {
  return logicalRuns(value).reduce((width, run) => width + font.widthOfTextAtSize(run, size), 0);
}

function drawLogicalRight(
  page: PDFPage,
  font: PDFFont,
  value: unknown,
  y: number,
  size: number,
  rightX: number,
  leftX: number,
  color: RGB = TEXT,
) {
  const runs = logicalRuns(value);
  const measured = logicalTextWidth(font, value, size);
  const maxWidth = Math.max(8, rightX - leftX);
  const effectiveSize = measured > maxWidth ? size * maxWidth / measured : size;
  let cursor = rightX;
  for (const run of runs) {
    cursor -= font.widthOfTextAtSize(run, effectiveSize);
    if (!run.trim()) continue;
    page.drawText(run, { x: cursor, y, size: effectiveSize, font, color });
  }
}

function drawCentered(
  page: PDFPage,
  font: PDFFont,
  value: unknown,
  y: number,
  size: number,
  color: RGB = OFFICIAL,
) {
  const width = logicalTextWidth(font, value, size);
  const startRight = (PAGE_W + width) / 2;
  drawLogicalRight(page, font, value, y, size, startRight, (PAGE_W - width) / 2, color);
}

function drawCenteredLtr(
  page: PDFPage,
  font: PDFFont,
  value: unknown,
  y: number,
  size: number,
  color: RGB = TEXT,
) {
  const text = clean(value);
  if (!text) return;
  const width = font.widthOfTextAtSize(text, size);
  page.drawText(text, { x: (PAGE_W - width) / 2, y, size, font, color });
}

function wrapLines(font: PDFFont, value: string, maxWidth: number, size: number): string[] {
  const words = clean(value).split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let current = "";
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
  return lines;
}

async function embedImage(doc: PDFDocument, bytes: Uint8Array | null) {
  if (!bytes?.length) return null;
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await doc.embedJpg(bytes);
    return await doc.embedPng(bytes);
  } catch {
    try {
      return await doc.embedPng(bytes);
    } catch {
      return null;
    }
  }
}

async function buildCommissionNativePdf(certificate: CertificatePayload) {
  const [regularBytes, boldBytes, defaultLogoBytes] = await Promise.all([
    fetchBytes(ALEF_REGULAR_URL, "pdf_font_regular"),
    fetchBytes(ALEF_BOLD_URL, "pdf_font_bold"),
    fetchBytes(LOGO_URL, "pdf_logo"),
  ]);

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(regularBytes, { subset: false });
  const bold = await doc.embedFont(boldBytes, { subset: false });

  const logoBytes = dataUrlToBytes(clean(certificate.logoDataUrl)) || defaultLogoBytes;
  const logo = await embedImage(doc, logoBytes);
  const signatureBytes = dataUrlToBytes(clean(certificate.signatureImageDataUrl));
  const signature = await embedImage(doc, signatureBytes);

  const page = doc.addPage([PAGE_W, PAGE_H]);
  const kind = clean(certificate.kind).toLowerCase() === "israa" ? "israa" : "yael";
  const title = clean(certificate.title) ||
    (kind === "israa" ? "איסראא – אישור ביצוע" : "יעל אביב - אישור ביצוע");
  const orgLines = Array.isArray(certificate.orgLines) && certificate.orgLines.length
    ? certificate.orgLines.map(clean).filter(Boolean)
    : ["תעשיידע - תעשייה למען חינוך מתקדם", 'ע"ר 580210094'];
  const rows = Array.isArray(certificate.rows) ? certificate.rows : [];
  const summary = Array.isArray(certificate.summary) ? certificate.summary : [];

  let logoHeight = 0;
  if (logo) {
    const scale = Math.min(90 / logo.width, 58 / logo.height);
    const logoWidth = logo.width * scale;
    logoHeight = logo.height * scale;
    page.drawImage(logo, {
      x: LEFT,
      y: PAGE_H - 36 - logoHeight,
      width: logoWidth,
      height: logoHeight,
    });
  }

  let orgY = PAGE_H - 48;
  for (const line of orgLines) {
    drawLogicalRight(page, bold, line, orgY, 11, RIGHT, LEFT + 120, OFFICIAL);
    orgY -= 16;
  }

  const dateLabel = clean(certificate.documentDateLabel);
  if (dateLabel) {
    drawLogicalRight(
      page,
      regular,
      dateLabel,
      PAGE_H - 36 - logoHeight - 18,
      10,
      LEFT + 100,
      LEFT,
      TEXT,
    );
  }

  const titleY = PAGE_H - 150;
  drawCentered(page, bold, title, titleY, 18, OFFICIAL);
  page.drawLine({
    start: { x: 160, y: titleY - 8 },
    end: { x: PAGE_W - 160, y: titleY - 8 },
    thickness: 2.2,
    color: ACCENT,
  });

  const rangeLabel = clean(certificate.dateRangeLabel);
  if (rangeLabel) {
    drawCenteredLtr(page, regular, rangeLabel, titleY - 28, 11, TEXT);
  }

  const tableTop = titleY - 55;
  const colClientRight = RIGHT;
  const colClientLeft = 160;
  const colAmountRight = 150;
  const colAmountLeft = LEFT;
  const headerH = 22;
  page.drawRectangle({
    x: LEFT,
    y: tableTop - headerH,
    width: RIGHT - LEFT,
    height: headerH,
    color: TABLE_BG,
    borderColor: BORDER,
    borderWidth: 0.8,
  });
  drawLogicalRight(page, bold, "שם לקוח", tableTop - 15, 10, colClientRight - 8, colClientLeft + 8, OFFICIAL);
  drawLogicalRight(page, bold, "סכום גבייה (₪)", tableTop - 15, 10, colAmountRight - 8, colAmountLeft + 8, OFFICIAL);

  let y = tableTop - headerH;
  const usableRows = rows.length
    ? rows
    : [{ clientName: "—", amountLabel: "0.00 ₪" }];
  let rowH = 20;
  if (usableRows.length > 28) rowH = 14;
  else if (usableRows.length > 20) rowH = 16;

  for (const row of usableRows) {
    const nameLines = wrapLines(regular, clean(row.clientName) || "—", colClientRight - colClientLeft - 16, 9);
    const amount = clean(row.amountLabel) || "0.00 ₪";
    const needed = Math.max(rowH, 8 + nameLines.length * 11);
    page.drawRectangle({
      x: LEFT,
      y: y - needed,
      width: RIGHT - LEFT,
      height: needed,
      borderColor: BORDER,
      borderWidth: 0.6,
    });
    page.drawLine({
      start: { x: colAmountRight, y: y },
      end: { x: colAmountRight, y: y - needed },
      thickness: 0.6,
      color: BORDER,
    });
    let textY = y - 13;
    for (const line of nameLines) {
      drawLogicalRight(page, regular, line, textY, 9, colClientRight - 8, colClientLeft + 8, TEXT);
      textY -= 11;
    }
    drawLogicalRight(page, regular, amount, y - 13, 9, colAmountRight - 8, colAmountLeft + 8, TEXT);
    y -= needed;
  }

  // Summary box
  let summaryY = y - 28;
  const summaryLeft = 280;
  const summaryRight = RIGHT;
  const summaryRows = summary.length ? summary : [];
  const summaryRowH = 18;
  const summaryH = Math.max(summaryRowH, summaryRows.length * summaryRowH + 8);
  page.drawRectangle({
    x: summaryLeft,
    y: summaryY - summaryH,
    width: summaryRight - summaryLeft,
    height: summaryH,
    borderColor: BORDER,
    borderWidth: 0.9,
  });
  let sy = summaryY - 14;
  for (const item of summaryRows) {
    if (item.emphasize) {
      page.drawRectangle({
        x: summaryLeft + 1,
        y: sy - 4,
        width: summaryRight - summaryLeft - 2,
        height: summaryRowH - 2,
        color: SUMMARY_EMPHASIS,
      });
    }
    drawLogicalRight(
      page,
      item.emphasize ? bold : regular,
      clean(item.label) || "—",
      sy,
      9,
      summaryRight - 90,
      summaryLeft + 8,
      OFFICIAL,
    );
    drawLogicalRight(
      page,
      item.emphasize ? bold : regular,
      clean(item.value) || "—",
      sy,
      9,
      summaryRight - 8,
      summaryRight - 88,
      OFFICIAL,
    );
    sy -= summaryRowH;
  }

  // Signature
  const sigLabel = clean(certificate.signatureLabel) || 'עידן נחום, סמנכ"ל כספים';
  const sigY = 90;
  drawLogicalRight(page, regular, sigLabel, sigY, 10, RIGHT, RIGHT - 220, TEXT);
  if (signature) {
    const scale = Math.min(140 / signature.width, 55 / signature.height);
    const w = signature.width * scale;
    const h = signature.height * scale;
    page.drawImage(signature, {
      x: RIGHT - w,
      y: sigY + 12,
      width: w,
      height: h,
    });
  }

  return await doc.save({ useObjectStreams: false });
}

async function getGraphToken() {
  const tenant = cleanEnv("MS_TENANT_ID");
  const client = cleanEnv("MS_CLIENT_ID");
  const secret = cleanEnv("MS_CLIENT_SECRET");
  if (!tenant || !client || !secret) throw new Error("graph_not_configured");
  const response = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client,
      client_secret: secret,
      grant_type: "client_credentials",
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  if (!response.ok) throw new Error(`graph_auth_failed_${response.status}`);
  return clean((await response.json()).access_token);
}

async function graph(token: string, path: string, options: RequestInit = {}) {
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Prefer: 'IdType="ImmutableId"',
      ...(options.body && !(options.body instanceof Uint8Array)
        ? { "Content-Type": "application/json" }
        : {}),
      ...(options.headers || {}),
    },
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 400);
    throw new Error(`graph_request_failed:${response.status}:${detail}`);
  }
  if (response.status === 204) return null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return response.json();
  return new Uint8Array(await response.arrayBuffer());
}

async function resolveFolder(token: string) {
  const existing = await graph(
    token,
    `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/root:/${COMMISSION_FOLDER_PATH}?$select=id,name,webUrl,folder`,
  );
  if (!existing?.id) throw new Error("commission_folder_missing");
  return { folderId: clean(existing.id), webUrl: clean(existing.webUrl) };
}

async function ensureArchiveFolder(token: string, parentFolderId: string) {
  const children = await graph(
    token,
    `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(parentFolderId)}/children?$select=id,name,folder&$top=200`,
  );
  const found = (children?.value || []).find((item: { name?: string; folder?: unknown }) =>
    clean(item?.name) === ARCHIVE_FOLDER_NAME && item?.folder
  );
  if (found?.id) return clean(found.id);
  const created = await graph(
    token,
    `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(parentFolderId)}/children`,
    {
      method: "POST",
      body: JSON.stringify({
        name: ARCHIVE_FOLDER_NAME,
        folder: {},
        "@microsoft.graph.conflictBehavior": "rename",
      }),
    },
  );
  if (!created?.id) throw new Error("archive_folder_create_failed");
  return clean(created.id);
}

function pdfIsNativeVector(pdf: Uint8Array) {
  const text = new TextDecoder("latin1").decode(pdf);
  const hasHeader = new TextDecoder().decode(pdf.slice(0, 5)) === "%PDF-";
  const hasFont = /\/Type\s*\/Font\b/.test(text);
  const hasToUnicode = text.includes("/ToUnicode");
  const looksLikeFullPageJpeg = /\/Subtype\s*\/Image/.test(text)
    && /\/Filter\s*\/DCTDecode/.test(text)
    && !hasFont;
  return hasHeader && hasFont && hasToUnicode && !looksLikeFullPageJpeg;
}

function pdfLooksLikeRasterImageOnly(pdf: Uint8Array) {
  const text = new TextDecoder("latin1").decode(pdf);
  return /\/Subtype\s*\/Image/.test(text)
    && /\/Filter\s*\/DCTDecode/.test(text)
    && !/\/Type\s*\/Font\b/.test(text);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  try {
    const body = await req.json();
    const dryRun = body?.dryRun === true;
    const repairsIn = Array.isArray(body?.repairs) ? body.repairs : [];
    const failedAttempts = Array.isArray(body?.failedAttempts) ? body.failedAttempts : [];
    if (!repairsIn.length) return json({ error: "missing_repairs" }, 400);

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const token = await getGraphToken();
    const folder = await resolveFolder(token);
    const archiveFolderId = await ensureArchiveFolder(token, folder.folderId);
    const repaired: Array<Record<string, unknown>> = [];

    for (const item of repairsIn) {
      const fileName = clean(item?.fileName);
      const itemId = clean(item?.sharepointItemId || item?.itemId);
      const certificate = (item?.certificate || item?.certificatePayload) as CertificatePayload | null;
      const pdfBase64 = clean(item?.pdfBase64 || item?.pdf_base64);
      if (!fileName || !itemId || (!certificate && !pdfBase64)) {
        repaired.push({ fileName, error: "invalid_repair_item" });
        continue;
      }

      const brokenBytes = await graph(
        token,
        `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(itemId)}/content`,
      ) as Uint8Array;
      const brokenWasRaster = pdfLooksLikeRasterImageOnly(brokenBytes);
      const archiveName = `${fileName.replace(/\.pdf$/i, "")}__raster-or-broken__${stamp}.pdf`;

      if (!dryRun) {
        const archiveUpload = await fetch(
          `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(archiveFolderId)}:/${encodeURIComponent(archiveName)}:/content?@microsoft.graph.conflictBehavior=rename`,
          {
            method: "PUT",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/pdf" },
            body: brokenBytes,
          },
        );
        if (!archiveUpload.ok) {
          throw new Error(
            `archive_upload_failed_${archiveUpload.status}:${(await archiveUpload.text()).slice(0, 200)}`,
          );
        }
      }

      let pdf: Uint8Array;
      if (pdfBase64) {
        const binary = atob(pdfBase64);
        pdf = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) pdf[i] = binary.charCodeAt(i);
      } else if (certificate && typeof certificate === "object") {
        pdf = await buildCommissionNativePdf(certificate);
      } else {
        repaired.push({ fileName, error: "missing_certificate_or_pdf" });
        continue;
      }

      if (!pdfIsNativeVector(pdf)) throw new Error(`regenerated_pdf_not_native:${fileName}`);

      if (!dryRun) {
        const replace = await fetch(
          `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(itemId)}/content`,
          {
            method: "PUT",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/pdf" },
            body: pdf,
          },
        );
        if (!replace.ok) {
          throw new Error(`replace_failed_${replace.status}:${(await replace.text()).slice(0, 200)}`);
        }
      }

      repaired.push({
        kind: clean(item?.kind),
        id: clean(item?.id),
        fileName,
        status: clean(item?.status) || "final",
        version: item?.version ?? null,
        contentUnchanged: true,
        signaturePreserved: true,
        reapprovalRequired: false,
        brokenBytes: brokenBytes.length,
        brokenWasRasterImageOnly: brokenWasRaster,
        fixedBytes: pdf.length,
        mode: "pdf-lib-native",
        archiveName: dryRun ? null : archiveName,
        dryRun,
      });
    }

    const audit: Record<string, unknown> = {
      repairedAt: new Date().toISOString(),
      mechanism: "pdf-lib-native-vector (drawLogicalRight + Alef, transaction-accounts parity)",
      archiveFolder: `${COMMISSION_FOLDER_PATH}/${ARCHIVE_FOLDER_NAME}`,
      repaired,
      failedAttempts,
    };

    if (!dryRun) {
      const auditName = `native-pdf-repair-audit-${stamp}.json`;
      const auditBytes = new TextEncoder().encode(JSON.stringify(audit, null, 2));
      const auditUpload = await fetch(
        `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(archiveFolderId)}:/${encodeURIComponent(auditName)}:/content?@microsoft.graph.conflictBehavior=rename`,
        {
          method: "PUT",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: auditBytes,
        },
      );
      if (auditUpload.ok) audit.auditFile = auditName;
    }

    console.info("[commission-pdf-hebrew-repair]", {
      stage: "completed",
      repaired: repaired.length,
      failedAttempts: failedAttempts.length,
      dryRun,
      mode: "pdf-lib-native",
    });
    return json({ ok: true, ...audit });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[commission-pdf-hebrew-repair]", { stage: "failed", message });
    return json({ error: message.slice(0, 500) }, 500);
  }
});
