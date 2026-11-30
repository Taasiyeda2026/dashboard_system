import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Commission signed-certificate PDF via the same Browserless Chromium engine
 * used by proposal-final-pdf. Accepts already-built commission HTML (commission
 * template + styles, logo, and signature image) and returns a real A4 %PDF- as base64.
 * Does not use the proposal document template.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TIMEOUT_MS = 45_000;
const MAX_HTML_CHARS = 2_500_000;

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
    const endpoint = `${browserlessUrl.replace(/\/$/, "")}/pdf?token=${encodeURIComponent(browserlessToken)}`;

    console.info("[commission-final-pdf]", {
      stage: "chromium-request",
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
        options: {
          format: "A4",
          printBackground: true,
          preferCSSPageSize: true,
          timeout: TIMEOUT_MS,
        },
      }),
    }).finally(() => clearTimeout(timer));

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("[commission-final-pdf]", {
        stage: "chromium-http",
        status: response.status,
        detail: detail.slice(0, 500),
      });
      return json({ error: `chromium_pdf_http_${response.status}` }, 502);
    }

    const pdf = new Uint8Array(await response.arrayBuffer());
    if (pdf.length < 5 || new TextDecoder().decode(pdf.slice(0, 5)) !== "%PDF-") {
      return json({ error: "chromium_pdf_invalid" }, 502);
    }

    console.info("[commission-final-pdf]", { stage: "completed", bytes: pdf.length });
    return json({ ok: true, pdfBase64: bytesToBase64(pdf), bytes: pdf.length });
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
