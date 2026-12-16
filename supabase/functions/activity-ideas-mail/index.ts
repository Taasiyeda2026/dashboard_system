import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildMail } from "./mail-content.js";

// Sends the central notification mails for the idea approval module.
// One mail per event and recipient (never per student group). The caller must be the
// user who triggered the event; rows are claimed before sending so a retry cannot duplicate.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MAX_ATTEMPTS = 5;
const CLAIM_TTL_MS = 5 * 60 * 1000;
const BATCH_LIMIT = 20;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

async function graphToken() {
  const tenant = Deno.env.get("MS_TENANT_ID");
  const client = Deno.env.get("MS_CLIENT_ID");
  const secret = Deno.env.get("MS_CLIENT_SECRET");
  if (!tenant || !client || !secret) throw new Error("graph_not_configured");
  const response = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client, client_secret: secret, grant_type: "client_credentials",
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  if (!response.ok) throw new Error(`graph_token_${response.status}`);
  const payload = await response.json();
  if (!payload?.access_token) throw new Error("graph_token_missing");
  return String(payload.access_token);
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const authorization = request.headers.get("Authorization") ?? "";
    const caller = createClient(url, anonKey, { global: { headers: { Authorization: authorization } } });
    const { data: userData, error: userError } = await caller.auth.getUser();
    if (userError || !userData?.user?.id) return json({ ok: false, error: "unauthorized" }, 401);
    const callerId = userData.user.id;

    const db = createClient(url, serviceKey, { auth: { persistSession: false } });
    const sender = Deno.env.get("MS_MAIL_SENDER");
    if (!sender) return json({ ok: false, error: "mail_not_configured" }, 503);

    const staleBefore = new Date(Date.now() - CLAIM_TTL_MS).toISOString();
    const { data: queued, error: queueError } = await db.from("activity_idea_mail_queue")
      .select("id").eq("requested_by", callerId).is("sent_at", null).lt("attempts", MAX_ATTEMPTS)
      .or(`claimed_at.is.null,claimed_at.lt.${staleBefore}`).order("id").limit(BATCH_LIMIT);
    if (queueError) throw queueError;
    if (!queued?.length) return json({ ok: true, sent: 0, failed: 0 });

    let token: string | null = null;
    let sent = 0;
    let failed = 0;
    for (const { id } of queued) {
      // Claim: only one concurrent invocation can move this row from unclaimed/stale to claimed.
      const { data: claimed } = await db.from("activity_idea_mail_queue")
        .update({ claimed_at: new Date().toISOString() })
        .eq("id", id).is("sent_at", null).or(`claimed_at.is.null,claimed_at.lt.${staleBefore}`)
        .select("id, event_id, recipient_user_id, attempts");
      const row = claimed?.[0];
      if (!row) continue;
      const attempts = row.attempts + 1;
      try {
        const { data: event } = await db.from("activity_idea_events")
          .select("kind, summary, activity_id").eq("id", row.event_id).single();
        const { data: activity } = await db.from("activities")
          .select("row_id, school, activity_name, grade, class_group, instructor_name, instructor_name_2")
          .eq("id", event!.activity_id).single();
        const { data: recipient } = await db.from("users")
          .select("email, auth_email, is_active").eq("user_id", row.recipient_user_id).single();
        const address = String(recipient?.email || recipient?.auth_email || "").trim();
        if (!recipient?.is_active || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
          await db.from("activity_idea_mail_queue")
            .update({ attempts: MAX_ATTEMPTS, claimed_at: null, last_error: "recipient_email_missing" }).eq("id", id);
          failed++;
          continue;
        }
        const mail = buildMail({ kind: event!.kind, activity: activity!, summary: event!.summary });
        token ??= await graphToken();
        const response = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            message: {
              subject: mail.subject,
              body: { contentType: "HTML", content: mail.html },
              toRecipients: [{ emailAddress: { address } }],
            },
            saveToSentItems: false,
          }),
        });
        if (!response.ok) throw new Error(`graph_send_${response.status}`);
        await db.from("activity_idea_mail_queue")
          .update({ sent_at: new Date().toISOString(), attempts, last_error: null }).eq("id", id);
        sent++;
      } catch (error) {
        failed++;
        await db.from("activity_idea_mail_queue").update({
          claimed_at: null, attempts, last_error: String(error instanceof Error ? error.message : error).slice(0, 200),
        }).eq("id", id);
      }
    }
    return json({ ok: true, sent, failed });
  } catch (error) {
    console.error("activity-ideas-mail failed", error);
    return json({ ok: false, error: "internal_error" }, 500);
  }
});
