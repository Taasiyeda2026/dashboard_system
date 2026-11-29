import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Upload Yael/Israa commission certificate PDFs to Site9 Shared Documents
 * under: עידן - טוני/עמלות - תשפז
 * Reuses the same MS Graph app credentials as finance-transaction-accounts.
 * PDFs are stored ONLY in SharePoint — never in Supabase Storage.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Site9 / Shared Documents — same drive as transaction accounts (עידן - טוני sibling folder).
const SITE9_DRIVE_ID = "b!AtuGFxdZBk6FLP0KPlKdH27mOwNzeTRErL1YKP0yl5EP6fDqQimqQ4QpOG6yQbMh";
const COMMISSION_FOLDER_PATH = "עידן - טוני/עמלות - תשפז";
const COMMISSION_FOLDER_NAME = "עמלות - תשפז";

function clean(value: unknown) {
  return String(value ?? "").trim();
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function base64ToBytes(b64: string) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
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
  return response.arrayBuffer();
}

async function resolveCommissionFolder(token: string) {
  const encodedPath = COMMISSION_FOLDER_PATH
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  try {
    const item = await graph(
      token,
      `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/root:/${encodedPath}?$select=id,name,folder,webUrl,parentReference`,
    );
    if (!item?.id || !item?.folder) throw new Error("commission_sharepoint_folder_invalid");
    if (clean(item.name) !== COMMISSION_FOLDER_NAME) {
      throw new Error("commission_sharepoint_folder_name_mismatch");
    }
    return { driveId: SITE9_DRIVE_ID, folderId: clean(item.id), webUrl: clean(item.webUrl) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes(":404:")) throw error;
    // Ensure the designated folder under עידן - טוני (not an alternate path).
    const parentPath = encodeURIComponent("עידן - טוני");
    const parent = await graph(
      token,
      `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/root:/${parentPath}?$select=id,name,folder`,
    );
    if (!parent?.id || !parent?.folder) throw new Error("commission_sharepoint_parent_missing");
    const created = await graph(
      token,
      `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(parent.id)}/children`,
      {
        method: "POST",
        body: JSON.stringify({
          name: COMMISSION_FOLDER_NAME,
          folder: {},
          "@microsoft.graph.conflictBehavior": "fail",
        }),
      },
    );
    if (!created?.id) throw new Error("commission_sharepoint_folder_create_failed");
    return {
      driveId: SITE9_DRIVE_ID,
      folderId: clean(created.id),
      webUrl: clean(created.webUrl),
    };
  }
}

async function uploadPdf(token: string, folderId: string, fileName: string, bytes: Uint8Array, mode: "create" | "replace", itemId = "") {
  if (mode === "replace" && itemId) {
    const response = await fetch(
      `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(itemId)}/content`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/pdf",
        },
        body: bytes,
      },
    );
    if (!response.ok) {
      throw new Error(`sharepoint_replace_failed_${response.status}:${(await response.text()).slice(0, 300)}`);
    }
    return response.json();
  }

  const response = await fetch(
    `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(fileName)}:/content?@microsoft.graph.conflictBehavior=fail`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/pdf",
      },
      body: bytes,
    },
  );
  if (!response.ok) {
    throw new Error(`sharepoint_upload_failed_${response.status}:${(await response.text()).slice(0, 300)}`);
  }
  return response.json();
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

    const body = await req.json();
    const action = clean(body?.action || "upload");
    const token = await graphToken();
    const folder = await resolveCommissionFolder(token);

    if (action === "resolve_folder") {
      return json({ ok: true, ...folder, path: COMMISSION_FOLDER_PATH });
    }

    if (action === "list_versions") {
      const marketer = clean(body?.marketer || body?.kind).toUpperCase();
      const year = Number(body?.year || body?.periodYear || 0);
      const month = Number(body?.month || body?.periodMonth || 0);
      const monthCodes = ["", "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
      const code = monthCodes[month] || "";
      if (!["YAEL", "ESRAA"].includes(marketer) || !code || !year) {
        return json({ error: "invalid_list_versions_query" }, 400);
      }
      const listPerm = marketer === "YAEL"
        ? "view_finance_yael_commissions"
        : "view_finance_israa_commissions";
      const { data: canList } = await userClient.rpc("app_has_permission", { flag: listPerm });
      const { data: canSignList } = await userClient.rpc("app_has_permission", {
        flag: "approve_proposals_agreements",
      });
      if (canList !== true && canSignList !== true) {
        return json({ error: "commission_sharepoint_forbidden" }, 403);
      }
      const prefix = `${marketer}-${code}${year}-`;
      const children = await graph(
        token,
        `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(folder.folderId)}/children?$select=id,name,webUrl&$top=200`,
      );
      let maxVersion = 0;
      const files: Array<{ name: string; id: string; webUrl: string; version: number }> = [];
      for (const item of children?.value || []) {
        const name = clean(item?.name);
        const match = name.match(new RegExp(`^${prefix}(\\d+)\\.pdf$`, "i"));
        if (!match) continue;
        const version = Number(match[1]);
        if (!Number.isFinite(version)) continue;
        maxVersion = Math.max(maxVersion, version);
        files.push({ name, id: clean(item.id), webUrl: clean(item.webUrl), version });
      }
      return json({
        ok: true,
        ...folder,
        path: COMMISSION_FOLDER_PATH,
        prefix,
        maxVersion,
        nextVersion: maxVersion + 1,
        files,
      });
    }

    const pdfBase64 = clean(body?.pdfBase64 || body?.pdf_base64);
    if (!pdfBase64) return json({ error: "missing_pdf" }, 400);
    const bytes = base64ToBytes(pdfBase64);
    if (bytes.length < 5 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
      return json({ error: "invalid_pdf" }, 400);
    }

    const fileName = clean(body?.fileName || body?.finalPdfFileName);
    if (!fileName || !/^(YAEL|ESRAA)-[A-Z]{3}\d{4}-\d+\.pdf$/.test(fileName)) {
      return json({ error: "invalid_file_name" }, 400);
    }

    const mode = clean(body?.mode) === "replace" ? "replace" : "create";
    const existingItemId = clean(body?.sharepointItemId || body?.itemId);
    if (mode === "replace" && !existingItemId) {
      return json({ error: "missing_sharepoint_item_id" }, 400);
    }

    // Permission: viewers may generate; signers may replace signed content.
    const permFlag = fileName.startsWith("YAEL-")
      ? "view_finance_yael_commissions"
      : "view_finance_israa_commissions";
    const { data: canView } = await userClient.rpc("app_has_permission", { flag: permFlag });
    const { data: canSign } = await userClient.rpc("app_has_permission", {
      flag: "approve_proposals_agreements",
    });
    if (canView !== true && canSign !== true) {
      return json({ error: "commission_sharepoint_forbidden" }, 403);
    }
    if (mode === "replace" && canSign !== true) {
      return json({ error: "commission_sign_forbidden" }, 403);
    }

    console.info("[commission-sharepoint]", {
      stage: "upload",
      action,
      mode,
      fileName,
      bytes: bytes.length,
      userId: userData.user.id,
    });

    const uploaded = await uploadPdf(
      token,
      folder.folderId,
      fileName,
      bytes,
      mode,
      existingItemId,
    );

    const itemId = clean(uploaded?.id);
    const webUrl = clean(uploaded?.webUrl);
    if (!itemId || !webUrl) return json({ error: "sharepoint_upload_incomplete" }, 502);

    return json({
      ok: true,
      sharepointDriveId: folder.driveId,
      sharepointItemId: itemId,
      sharepointWebUrl: webUrl,
      fileName,
      folderPath: COMMISSION_FOLDER_PATH,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[commission-sharepoint]", { stage: "failed", message });
    const status = /forbidden|unauthorized/i.test(message)
      ? 403
      : /folder_missing|folder_invalid|folder_name/i.test(message)
      ? 404
      : 500;
    return json({ error: message.slice(0, 400) }, status);
  }
});
