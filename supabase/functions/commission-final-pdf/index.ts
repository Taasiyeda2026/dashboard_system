import { createClient } from "npm:@supabase/supabase-js@2";
import {
  buildCommissionNativePdf,
  bytesToBase64,
  clean,
  type CertificatePayload,
} from "../_shared/commission-native-pdf.ts";

/**
 * Native vector commission PDF (Yael / Israa) — shared layout in
 * `_shared/commission-native-pdf.ts` (drawLogicalRight + Alef, centered half-width table).
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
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
