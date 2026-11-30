import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Commission signed-certificate PDF via the same Acrobat-safe JPEG-page mechanism
 * as proposal final PDFs: render HTML in Chromium, capture A4 JPEG screenshot(s),
 * assemble an image-only %PDF-1.4 (no text layer /ReversedChars).
 * Does not use the proposal document template; keeps commission HTML/CSS.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TIMEOUT_MS = 45_000;
const MAX_HTML_CHARS = 2_500_000;
const PAGE_WIDTH = 794;
const PAGE_HEIGHT = 1123;
const JPEG_WIDTH = 1588;
const JPEG_HEIGHT = 2246;
const MEDIA_WIDTH = 595.28;
const MEDIA_HEIGHT = 841.89;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function cleanEnv(name: string) {
  return String(Deno.env.get(name) ?? "").trim();
}

function requireBrowserlessConfig() {
  const browserlessUrl = cleanEnv("BROWSERLESS_URL");
  const browserlessToken = cleanEnv("BROWSERLESS_TOKEN");
  const missing: string[] = [];
  if (!browserlessUrl) missing.push("BROWSERLESS_URL");
  if (!browserlessToken) missing.push("BROWSERLESS_TOKEN");
  if (missing.length) {
    throw new Error(`browserless_not_configured:${missing.join(",")}`);
  }
  try {
    const parsed = new URL(browserlessUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("browserless_url_invalid_protocol");
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("browserless_")) throw error;
    throw new Error("browserless_url_invalid");
  }
  return { browserlessUrl, browserlessToken };
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function withPublicBase(html: string, publicBase: string) {
  const base = publicBase.endsWith("/") ? publicBase : `${publicBase}/`;
  const safeBase = base.replaceAll('"', "&quot;");
  if (/<base\s/i.test(html)) return html;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1><base href="${safeBase}">`);
  }
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><base href="${safeBase}"></head><body>${html}</body></html>`;
}

function readJpegSize(jpeg: Uint8Array) {
  let i = 2;
  while (i + 9 < jpeg.length) {
    if (jpeg[i] !== 0xff) break;
    const marker = jpeg[i + 1];
    const size = (jpeg[i + 2] << 8) | jpeg[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (jpeg[i + 5] << 8) | jpeg[i + 6];
      const width = (jpeg[i + 7] << 8) | jpeg[i + 8];
      return { width: width || JPEG_WIDTH, height: height || JPEG_HEIGHT };
    }
    i += 2 + size;
  }
  return { width: JPEG_WIDTH, height: JPEG_HEIGHT };
}

/** Same image-only PDF assembler as proposal / shared html-raster-pdf.js */
function assembleJpegPagesToPdf(pages: Uint8Array[]) {
  const jpegPages = pages.filter((page) => page.length > 0);
  if (!jpegPages.length) throw new Error("commission_pdf_pages_empty");
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let length = 0;
  const push = (value: string | Uint8Array) => {
    const bytes = typeof value === "string" ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  };
  push("%PDF-1.4\n");
  const objectCount = 2 + jpegPages.length * 3;
  const object = (id: number, body: string) => {
    offsets[id] = length;
    push(`${id} 0 obj\n${body}\nendobj\n`);
  };
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(
    2,
    `<< /Type /Pages /Count ${jpegPages.length} /Kids [${jpegPages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`,
  );
  jpegPages.forEach((jpeg, i) => {
    const pageId = 3 + i * 3;
    const imageId = pageId + 1;
    const contentId = pageId + 2;
    const { width, height } = readJpegSize(jpeg);
    object(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${MEDIA_WIDTH} ${MEDIA_HEIGHT}] /Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    offsets[imageId] = length;
    push(
      `${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    );
    push(jpeg);
    push("\nendstream\nendobj\n");
    const command = `q ${MEDIA_WIDTH} 0 0 ${MEDIA_HEIGHT} 0 0 cm /Im${i} Do Q`;
    object(contentId, `<< /Length ${command.length} >>\nstream\n${command}\nendstream`);
  });
  const xref = length;
  push(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objectCount; i += 1) {
    push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const pdf = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    pdf.set(chunk, offset);
    offset += chunk.length;
  }
  return pdf;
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
    const documentHtml = String(body?.documentHtml || body?.document_html || "").trim();
    if (!documentHtml) return json({ error: "missing_document_html" }, 400);
    if (documentHtml.length > MAX_HTML_CHARS) return json({ error: "document_html_too_large" }, 413);

    const { browserlessUrl, browserlessToken } = requireBrowserlessConfig();
    const publicBase = cleanEnv("DASHBOARD_PUBLIC_BASE_URL") ||
      "https://taasiyeda2026.github.io/dashboard_system/";

    const html = withPublicBase(documentHtml, publicBase);
    const endpoint = `${browserlessUrl.replace(/\/$/, "")}/screenshot?token=${encodeURIComponent(browserlessToken)}`;

    console.info("[commission-final-pdf]", {
      stage: "chromium-screenshot-request",
      userId: userData.user.id,
      htmlChars: documentHtml.length,
      browserlessHost: new URL(browserlessUrl).host,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("commission_pdf_timeout"), TIMEOUT_MS);
    const response = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        html,
        waitForTimeout: 1500,
        viewport: {
          width: PAGE_WIDTH,
          height: PAGE_HEIGHT,
          deviceScaleFactor: 2,
        },
        options: {
          type: "jpeg",
          quality: 94,
          // Single A4 viewport (commission certificates are one page). Matches
          // proposal JPEG-page MediaBox embedding without Chromium text PDF.
          fullPage: false,
          omitBackground: false,
        },
      }),
    }).finally(() => clearTimeout(timer));

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("[commission-final-pdf]", {
        stage: "chromium-screenshot-http",
        status: response.status,
        detail: detail.slice(0, 500),
      });
      return json({ error: `chromium_pdf_http_${response.status}` }, 502);
    }

    const jpeg = new Uint8Array(await response.arrayBuffer());
    if (jpeg.length < 3 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
      return json({ error: "commission_pdf_jpeg_invalid" }, 502);
    }

    const pdf = assembleJpegPagesToPdf([jpeg]);
    if (pdf.length < 5 || new TextDecoder().decode(pdf.slice(0, 5)) !== "%PDF-") {
      return json({ error: "chromium_pdf_invalid" }, 502);
    }

    console.info("[commission-final-pdf]", {
      stage: "completed",
      jpegBytes: jpeg.length,
      pdfBytes: pdf.length,
      mode: "jpeg-raster",
    });
    return json({ ok: true, pdfBase64: bytesToBase64(pdf), bytes: pdf.length, mode: "jpeg-raster" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[commission-final-pdf]", { stage: "failed", message });
    if (message.startsWith("browserless_not_configured")) {
      return json({ error: message }, 503);
    }
    if (message.startsWith("browserless_url_invalid")) {
      return json({ error: message }, 500);
    }
    const status = /timeout|abort/i.test(message) ? 504 : 500;
    return json({ error: message.slice(0, 300) || "commission_pdf_failed" }, status);
  }
});
