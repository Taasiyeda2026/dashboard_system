import { createClient } from "npm:@supabase/supabase-js@2";
import { PDFDocument, rgb } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import bidiFactory from "npm:bidi-js@1.0.3";

/**
 * Commission certificate PDF via the same in-process pdf-lib + Alef approach
 * used by payroll/finance invoice PDFs (A4, Hebrew RTL, vector text).
 * No Browserless / Chromium dependency. Does not change proposal-final-pdf.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TIMEOUT_MS = 45_000;
const MAX_ROWS = 200;
const ALEF_REGULAR_URL =
  "https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/fonts/Alef-Regular.ttf";
const ALEF_BOLD_URL =
  "https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/fonts/Alef-Bold.ttf";
const LOGO_URL =
  "https://raw.githubusercontent.com/Taasiyeda2026/dashboard_system/main/frontend/assets/invitations/logos/taasiyeda-logo.png";

const bidi = bidiFactory();
let alefRegularPromise: Promise<Uint8Array> | null = null;
let alefBoldPromise: Promise<Uint8Array> | null = null;
let logoPromise: Promise<Uint8Array | null> | null = null;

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

function pdfRtlText(value: unknown) {
  const text = clean(value);
  if (!text) return "";
  const embeddingLevels = bidi.getEmbeddingLevels(text);
  return bidi.getReorderedString(text, embeddingLevels);
}

async function loadFontBytes(url: string, cache: "regular" | "bold") {
  const existing = cache === "regular" ? alefRegularPromise : alefBoldPromise;
  if (existing) return existing;
  const promise = (async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`commission_font_fetch_failed_${cache}_${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  })();
  if (cache === "regular") alefRegularPromise = promise;
  else alefBoldPromise = promise;
  return promise;
}

async function loadLogoBytes() {
  if (logoPromise) return logoPromise;
  logoPromise = (async () => {
    try {
      const response = await fetch(LOGO_URL);
      if (!response.ok) return null;
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      return null;
    }
  })();
  return logoPromise;
}

function decodeDataUrl(dataUrl: string): { bytes: Uint8Array; mime: string } | null {
  const raw = clean(dataUrl);
  const match = raw.match(/^data:([^;,]+)?(;base64)?,(.*)$/i);
  if (!match) return null;
  const mime = clean(match[1] || "application/octet-stream");
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || "";
  try {
    if (isBase64) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return { bytes, mime };
    }
    const decoded = decodeURIComponent(payload);
    const bytes = new TextEncoder().encode(decoded);
    return { bytes, mime };
  } catch {
    return null;
  }
}

type CertificateRow = { clientName: string; amountLabel: string };
type SummaryRow = { label: string; value: string; emphasize?: boolean };
type CertificatePayload = {
  kind: "yael" | "israa";
  title: string;
  orgLines: string[];
  documentDateLabel: string;
  dateRangeLabel: string;
  rows: CertificateRow[];
  summary: SummaryRow[];
  signatureLabel: string;
  signatureImageDataUrl?: string;
};

function normalizeCertificate(body: Record<string, unknown>): CertificatePayload {
  const kindRaw = clean(body?.kind || body?.marketer).toLowerCase();
  const kind: "yael" | "israa" = kindRaw === "israa" || kindRaw === "esraa" ? "israa" : "yael";
  const certificate = (body?.certificate && typeof body.certificate === "object"
    ? body.certificate
    : body) as Record<string, unknown>;

  const rowsIn = Array.isArray(certificate.rows) ? certificate.rows : [];
  if (rowsIn.length > MAX_ROWS) throw new Error("commission_pdf_too_many_rows");
  const rows: CertificateRow[] = rowsIn.map((row) => {
    const item = row && typeof row === "object" ? row as Record<string, unknown> : {};
    return {
      clientName: clean(item.clientName || item.client_name || item.name) || "—",
      amountLabel: clean(item.amountLabel || item.amount_label || item.amount) || "0.00",
    };
  });
  if (!rows.length) rows.push({ clientName: "—", amountLabel: "0.00" });

  const summaryIn = Array.isArray(certificate.summary) ? certificate.summary : [];
  const summary: SummaryRow[] = summaryIn.map((row) => {
    const item = row && typeof row === "object" ? row as Record<string, unknown> : {};
    return {
      label: clean(item.label) || "—",
      value: clean(item.value) || "—",
      emphasize: Boolean(item.emphasize || item.total),
    };
  });

  const orgLines = Array.isArray(certificate.orgLines)
    ? certificate.orgLines.map((line) => clean(line)).filter(Boolean)
    : [
      "תעשיידע - תעשייה למען חינוך מתקדם",
      'ע"ר 580210094',
    ];

  return {
    kind,
    title: clean(certificate.title) || (kind === "israa" ? "איסראא – אישור ביצוע" : "יעל אביב - אישור ביצוע"),
    orgLines,
    documentDateLabel: clean(certificate.documentDateLabel || certificate.documentDate || certificate.document_date),
    dateRangeLabel: clean(certificate.dateRangeLabel || certificate.dateRange || certificate.date_range),
    rows,
    summary,
    signatureLabel: clean(certificate.signatureLabel) || 'עידן נחום, סמנכ"ל כספים',
    signatureImageDataUrl: clean(certificate.signatureImageDataUrl || certificate.signatureImageUrl || body?.signatureImageDataUrl) || undefined,
  };
}

async function buildCommissionPdf(certificate: CertificatePayload) {
  const [regularBytes, boldBytes, logoBytes] = await Promise.all([
    loadFontBytes(ALEF_REGULAR_URL, "regular"),
    loadFontBytes(ALEF_BOLD_URL, "bold"),
    loadLogoBytes(),
  ]);

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(regularBytes, { subset: true });
  const bold = await pdf.embedFont(boldBytes, { subset: true });

  const PAGE_W = 595.28; // A4
  const PAGE_H = 841.89;
  const RIGHT = 555;
  const LEFT = 40;
  const CONTENT_W = RIGHT - LEFT;
  const navy = rgb(0.05, 0.21, 0.29);
  const text = rgb(0.2, 0.29, 0.37);
  const line = rgb(0.75, 0.82, 0.86);
  const fill = rgb(0.95, 0.97, 0.98);

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = 800;

  const drawRtl = (
    logicalText: unknown,
    xRight: number,
    yPos: number,
    size: number,
    font = regular,
    color = text,
  ) => {
    const rendered = pdfRtlText(logicalText);
    if (!rendered) return;
    const width = font.widthOfTextAtSize(rendered, size);
    page.drawText(rendered, {
      x: Math.max(LEFT, xRight - width),
      y: yPos,
      size,
      font,
      color,
    });
  };

  const ensureSpace = (needed: number) => {
    if (y - needed > 48) return;
    page = pdf.addPage([PAGE_W, PAGE_H]);
    y = 800;
    drawRtl(certificate.title + " – המשך", RIGHT, y, 12, bold, navy);
    y -= 22;
  };

  // Header: org text (right) + logo (left), matching the on-screen certificate.
  let logoEmbedded: Awaited<ReturnType<typeof pdf.embedPng>> | null = null;
  if (logoBytes) {
    try {
      logoEmbedded = await pdf.embedPng(logoBytes);
    } catch {
      try {
        logoEmbedded = await pdf.embedJpg(logoBytes);
      } catch {
        logoEmbedded = null;
      }
    }
  }
  if (logoEmbedded) {
    const scale = Math.min(78 / logoEmbedded.width, 62 / logoEmbedded.height);
    page.drawImage(logoEmbedded, {
      x: LEFT,
      y: y - 48,
      width: logoEmbedded.width * scale,
      height: logoEmbedded.height * scale,
    });
  }
  for (const orgLine of certificate.orgLines.slice(0, 3)) {
    drawRtl(orgLine, RIGHT, y, 10, regular, navy);
    y -= 14;
  }
  y -= 8;
  if (certificate.documentDateLabel) {
    drawRtl(certificate.documentDateLabel, RIGHT, y, 10, regular, text);
    y -= 16;
  }
  drawRtl(certificate.title, RIGHT, y, 18, bold, navy);
  y -= 18;
  if (certificate.dateRangeLabel) {
    // Date range is LTR visually in the UI; keep digits stable via bidi.
    drawRtl(certificate.dateRangeLabel, RIGHT, y, 11, regular, text);
    y -= 20;
  }

  // Table header
  const colClient = CONTENT_W * 0.68;
  const colAmount = CONTENT_W - colClient;
  const headerH = 22;
  ensureSpace(headerH + 30);
  page.drawRectangle({
    x: LEFT,
    y: y - headerH,
    width: CONTENT_W,
    height: headerH,
    color: fill,
    borderColor: line,
    borderWidth: 0.8,
  });
  drawRtl("שם לקוח", LEFT + colClient - 6, y - 15, 10, bold, navy);
  drawRtl("סכום גבייה (₪)", RIGHT - 6, y - 15, 10, bold, navy);
  y -= headerH;

  for (const row of certificate.rows) {
    const rowH = 20;
    ensureSpace(rowH + 8);
    page.drawRectangle({
      x: LEFT,
      y: y - rowH,
      width: CONTENT_W,
      height: rowH,
      borderColor: line,
      borderWidth: 0.6,
    });
    page.drawLine({
      start: { x: LEFT + colClient, y: y },
      end: { x: LEFT + colClient, y: y - rowH },
      thickness: 0.6,
      color: line,
    });
    drawRtl(row.clientName, LEFT + colClient - 6, y - 14, 9.5, regular, text);
    drawRtl(row.amountLabel, RIGHT - 6, y - 14, 9.5, regular, text);
    y -= rowH;
  }

  y -= 16;
  ensureSpace(24 + certificate.summary.length * 18 + 80);
  drawRtl("סיכום", RIGHT, y, 12, bold, navy);
  y -= 14;
  for (const item of certificate.summary) {
    ensureSpace(20);
    const font = item.emphasize ? bold : regular;
    const size = item.emphasize ? 11 : 10;
    drawRtl(item.label, RIGHT, y, size, font, navy);
    drawRtl(item.value, LEFT + 160, y, size, font, navy);
    y -= 16;
  }

  y -= 28;
  ensureSpace(90);
  if (certificate.signatureImageDataUrl) {
    const decoded = decodeDataUrl(certificate.signatureImageDataUrl);
    if (decoded?.bytes?.length) {
      try {
        const image = decoded.mime.includes("jpeg") || decoded.mime.includes("jpg")
          ? await pdf.embedJpg(decoded.bytes)
          : await pdf.embedPng(decoded.bytes);
        const maxW = 160;
        const maxH = 64;
        const scale = Math.min(maxW / image.width, maxH / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        page.drawImage(image, {
          x: RIGHT - width,
          y: y - height,
          width,
          height,
        });
        y -= height + 8;
      } catch (error) {
        console.warn("[commission-final-pdf]", { stage: "signature-embed-failed", message: String(error) });
      }
    }
  }
  page.drawLine({
    start: { x: RIGHT - 180, y },
    end: { x: RIGHT, y },
    thickness: 1,
    color: navy,
  });
  y -= 14;
  drawRtl(certificate.signatureLabel, RIGHT, y, 10, regular, navy);

  return pdf.save();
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
    const certificate = normalizeCertificate(body || {});

    console.info("[commission-final-pdf]", {
      stage: "pdf-lib-render",
      userId: userData.user.id,
      kind: certificate.kind,
      rows: certificate.rows.length,
      hasSignature: Boolean(certificate.signatureImageDataUrl),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("commission_pdf_timeout"), TIMEOUT_MS);
    let pdf: Uint8Array;
    try {
      // Keep AbortSignal available for future fetch-bound work; render itself is local.
      if (controller.signal.aborted) throw new Error("commission_pdf_timeout");
      pdf = await buildCommissionPdf(certificate);
    } finally {
      clearTimeout(timer);
    }

    if (pdf.length < 5 || new TextDecoder().decode(pdf.slice(0, 5)) !== "%PDF-") {
      return json({ error: "commission_pdf_invalid" }, 502);
    }

    console.info("[commission-final-pdf]", { stage: "completed", bytes: pdf.length, engine: "pdf-lib" });
    return json({ ok: true, pdfBase64: bytesToBase64(pdf), bytes: pdf.length, engine: "pdf-lib" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[commission-final-pdf]", { stage: "failed", message });
    const status = /timeout|abort/i.test(message) ? 504 : 500;
    return json({ error: message.slice(0, 300) || "commission_pdf_failed" }, status);
  }
});
