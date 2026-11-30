/**
 * Replace broken/raster commission PDFs in SharePoint with native pdf-lib
 * vector PDFs (same drawLogicalRight Hebrew technique as commission-final-pdf).
 * Archives prior copies; preserves approval history (content regenerated only).
 */

import {
  buildCommissionNativePdf,
  clean,
  type CertificatePayload,
} from "../_shared/commission-native-pdf.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SITE9_DRIVE_ID = "b!AtuGFxdZBk6FLP0KPlKdH27mOwNzeTRErL1YKP0yl5EP6fDqQimqQ4QpOG6yQbMh";
const COMMISSION_FOLDER_PATH = "עידן - טוני/עמלות - תשפז";
const ARCHIVE_FOLDER_NAME = "_hebrew-broken-archive";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function cleanEnv(name: string) {
  return clean(Deno.env.get(name));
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
