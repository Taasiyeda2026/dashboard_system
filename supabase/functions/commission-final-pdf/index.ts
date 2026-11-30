import { createClient } from "npm:@supabase/supabase-js@2";
import { PDFDocument, PDFFont, PDFPage, rgb, RGB } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";

/**
 * Native vector commission PDF (Yael / Israa) — same Hebrew text technique as
 * finance-transaction-accounts: live selectable Alef glyphs via drawLogicalRight,
 * vector table rules, embedded logo/signature images only for those assets.
 * No screenshot / canvas / full-page JPEG.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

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
const OFFICIAL = rgb(0.05, 0.21, 0.29); // #0d364b
const ACCENT = rgb(0, 0.65, 0.79); // #00a6c9
const TEXT = rgb(0.2, 0.29, 0.37); // #34495e
const BORDER = rgb(0.86, 0.89, 0.91); // #dce4e7
const TABLE_BG = rgb(0.9, 0.95, 0.98); // #e6f3fa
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

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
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

/** Same run splitter as finance-transaction-accounts — avoids fontkit double-bidi. */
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

/** LTR-centered draw for date ranges (matches on-screen dir="ltr"). */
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
  page.drawText(text, {
    x: (PAGE_W - width) / 2,
    y,
    size,
    font,
    color,
  });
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

  // Header: logo on visual left (low x), org text on the right.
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

  // Title + accent underline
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

  // Collections table
  const tableTop = titleY - 55;
  const colAmountW = 150;
  const colNameW = RIGHT - LEFT - colAmountW;
  const headerH = 26;
  const rowH = 22;

  page.drawRectangle({
    x: LEFT,
    y: tableTop - headerH,
    width: RIGHT - LEFT,
    height: headerH,
    color: TABLE_BG,
    borderWidth: 0.8,
    borderColor: BORDER,
  });
  drawLogicalRight(
    page,
    bold,
    "שם לקוח",
    tableTop - 18,
    10,
    RIGHT - 8,
    LEFT + colAmountW + 8,
    OFFICIAL,
  );
  drawLogicalRight(
    page,
    bold,
    "סכום גבייה (₪)",
    tableTop - 18,
    10,
    LEFT + colAmountW - 8,
    LEFT + 8,
    OFFICIAL,
  );

  let y = tableTop - headerH;
  const dataRows = rows.length
    ? rows
    : [{ clientName: "—", amountLabel: "0.00 ₪" }];

  for (const row of dataRows) {
    const name = clean(row?.clientName) || "—";
    const amount = clean(row?.amountLabel) || "0.00 ₪";
    const nameLines = wrapLines(regular, name, colNameW - 16, 9.5);
    const height = Math.max(rowH, 12 + nameLines.length * 12);

    if (y - height < 160) {
      // Keep certificate on one A4 page when possible; shrink remaining rows.
      break;
    }

    // RTL columns: client name on the right, amount on the left.
    page.drawRectangle({
      x: LEFT + colAmountW,
      y: y - height,
      width: colNameW,
      height,
      borderWidth: 0.7,
      borderColor: BORDER,
    });
    page.drawRectangle({
      x: LEFT,
      y: y - height,
      width: colAmountW,
      height,
      borderWidth: 0.7,
      borderColor: BORDER,
    });

    const firstBaseline = y - 14;
    nameLines.forEach((line, index) => {
      drawLogicalRight(
        page,
        regular,
        line,
        firstBaseline - index * 12,
        9.5,
        RIGHT - 8,
        LEFT + colAmountW + 8,
        TEXT,
      );
    });
    drawLogicalRight(
      page,
      regular,
      amount,
      y - height / 2 - 3,
      9.5,
      LEFT + colAmountW - 8,
      LEFT + 8,
      TEXT,
    );
    y -= height;
  }

  // Summary box
  y -= 18;
  const summaryRows = summary.length ? summary : [];
  const summaryRowH = 22;
  const boxH = Math.max(summaryRowH, summaryRows.length * summaryRowH + 12);
  const boxTop = y;
  const boxBottom = boxTop - boxH;

  page.drawRectangle({
    x: LEFT,
    y: boxBottom,
    width: RIGHT - LEFT,
    height: boxH,
    borderWidth: 1,
    borderColor: BORDER,
    color: rgb(0.99, 0.99, 0.99),
  });

  let sy = boxTop - 16;
  for (const item of summaryRows) {
    const label = clean(item?.label) || "—";
    const value = clean(item?.value) || "—";
    const emphasize = item?.emphasize === true;
    if (emphasize) {
      page.drawRectangle({
        x: LEFT + 4,
        y: sy - 12,
        width: RIGHT - LEFT - 8,
        height: summaryRowH - 2,
        color: SUMMARY_EMPHASIS,
        borderWidth: 0.8,
        borderColor: ACCENT,
      });
    }
    drawLogicalRight(
      page,
      emphasize ? bold : regular,
      label,
      sy,
      emphasize ? 10.5 : 10,
      RIGHT - 12,
      LEFT + 200,
      OFFICIAL,
    );
    drawLogicalRight(
      page,
      emphasize ? bold : regular,
      value,
      sy,
      emphasize ? 10.5 : 10,
      LEFT + 180,
      LEFT + 12,
      TEXT,
    );
    sy -= summaryRowH;
  }

  // Signature block near bottom
  const sigLabel = clean(certificate.signatureLabel) || 'עידן נחום, סמנכ"ל כספים';
  let sigY = 120;
  if (signature) {
    const scale = Math.min(240 / signature.width, 96 / signature.height);
    const sigW = signature.width * scale;
    const sigH = signature.height * scale;
    page.drawImage(signature, {
      x: (PAGE_W - sigW) / 2,
      y: sigY,
      width: sigW,
      height: sigH,
    });
    sigY -= 8;
  } else {
    sigY = 90;
  }
  page.drawLine({
    start: { x: PAGE_W / 2 - 90, y: sigY },
    end: { x: PAGE_W / 2 + 90, y: sigY },
    thickness: 0.8,
    color: BORDER,
  });
  drawCentered(page, regular, sigLabel, sigY - 16, 10, TEXT);

  // Disable object streams so fonts/ToUnicode stay plainly inspectable in Acrobat.
  const pdf = await doc.save({ useObjectStreams: false });
  return new Uint8Array(pdf);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  try {
    const auth = req.headers.get("Authorization") || "";
    if (!auth) return json({ error: "missing_authorization" }, 401);

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } }, auth: { persistSession: false } },
    );

    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData?.user) return json({ error: "unauthorized" }, 401);

    const permFlags = [
      "approve_proposals_agreements",
      "view_finance_yael_commissions",
      "view_finance_israa_commissions",
    ];
    let allowed = false;
    for (const flag of permFlags) {
      const { data: ok, error: permError } = await userClient.rpc("app_has_permission", { flag });
      if (permError) {
        console.error("[commission-final-pdf]", { stage: "permission-check", flag, message: permError.message });
        return json({ error: "permission_check_failed" }, 500);
      }
      if (ok === true) {
        allowed = true;
        break;
      }
    }
    if (!allowed) return json({ error: "commission_pdf_forbidden" }, 403);

    const body = await req.json();
    const certificate = (body?.certificate || body?.certificatePayload || body?.payload) as CertificatePayload | null;
    if (!certificate || typeof certificate !== "object") {
      return json({ error: "missing_certificate_payload" }, 400);
    }
    if (!Array.isArray(certificate.rows) && !Array.isArray(certificate.summary)) {
      return json({ error: "invalid_certificate_payload" }, 400);
    }

    console.info("[commission-final-pdf]", {
      stage: "native-pdf-lib",
      userId: userData.user.id,
      kind: clean(certificate.kind),
      rows: Array.isArray(certificate.rows) ? certificate.rows.length : 0,
    });

    const pdf = await buildCommissionNativePdf(certificate);
    if (pdf.length < 5 || new TextDecoder().decode(pdf.slice(0, 5)) !== "%PDF-") {
      return json({ error: "commission_pdf_invalid" }, 502);
    }

    console.info("[commission-final-pdf]", {
      stage: "completed",
      bytes: pdf.length,
      mode: "pdf-lib-native",
    });
    return json({
      ok: true,
      pdfBase64: bytesToBase64(pdf),
      bytes: pdf.length,
      mode: "pdf-lib-native",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[commission-final-pdf]", { stage: "failed", message });
    return json({ error: message.slice(0, 300) || "commission_pdf_failed" }, 500);
  }
});
