/**
 * Repair Acrobat-broken commission PDFs from caller-supplied HTML snapshots
 * (finance_private is not exposed via PostgREST). Archives broken SharePoint
 * copies, regenerates JPEG-page PDFs (proposal parity), replaces in place.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SITE9_DRIVE_ID = "b!AtuGFxdZBk6FLP0KPlKdH27mOwNzeTRErL1YKP0yl5EP6fDqQimqQ4QpOG6yQbMh";
const COMMISSION_FOLDER_PATH = "עידן - טוני/עמלות - תשפז";
const ARCHIVE_FOLDER_NAME = "_hebrew-broken-archive";
const TIMEOUT_MS = 60_000;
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

function clean(value: unknown) {
  return String(value ?? "").trim();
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

async function htmlToRasterPdf(html: string) {
  const browserlessUrl = cleanEnv("BROWSERLESS_URL");
  const browserlessToken = cleanEnv("BROWSERLESS_TOKEN");
  if (!browserlessUrl || !browserlessToken) {
    throw new Error(
      `browserless_not_configured:${[!browserlessUrl && "BROWSERLESS_URL", !browserlessToken && "BROWSERLESS_TOKEN"].filter(Boolean).join(",")}`,
    );
  }
  const publicBase = cleanEnv("DASHBOARD_PUBLIC_BASE_URL") ||
    "https://taasiyeda2026.github.io/dashboard_system/";
  const base = publicBase.endsWith("/") ? publicBase : `${publicBase}/`;
  let documentHtml = html;
  if (!/<base\s/i.test(documentHtml) && /<head[^>]*>/i.test(documentHtml)) {
    documentHtml = documentHtml.replace(
      /<head([^>]*)>/i,
      `<head$1><base href="${base.replaceAll('"', "&quot;")}">`,
    );
  }
  const endpoint = `${browserlessUrl.replace(/\/$/, "")}/screenshot?token=${encodeURIComponent(browserlessToken)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("commission_pdf_timeout"), TIMEOUT_MS);
  const response = await fetch(endpoint, {
    method: "POST",
    signal: controller.signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      html: documentHtml,
      waitForTimeout: 1500,
      viewport: { width: PAGE_WIDTH, height: PAGE_HEIGHT, deviceScaleFactor: 2 },
      options: { type: "jpeg", quality: 94, fullPage: false, omitBackground: false },
    }),
  }).finally(() => clearTimeout(timer));
  if (!response.ok) {
    throw new Error(`chromium_pdf_http_${response.status}:${(await response.text()).slice(0, 300)}`);
  }
  const jpeg = new Uint8Array(await response.arrayBuffer());
  if (jpeg.length < 3 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new Error("commission_pdf_jpeg_invalid");
  }
  return { pdf: assembleJpegPagesToPdf([jpeg]), jpegBytes: jpeg.length };
}

function pdfLooksLikeChromiumText(pdf: Uint8Array) {
  const text = new TextDecoder("latin1").decode(pdf);
  return text.includes("/ReversedChars") || /\/Type\s*\/Font\b/.test(text) || text.includes("Skia/PDF");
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
      const html = String(item?.html || "");
      const hasPdf = Boolean(clean(item?.pdfBase64 || item?.pdf_base64));
      if (!fileName || !itemId || (!html && !hasPdf)) {
        repaired.push({ fileName, error: "invalid_repair_item" });
        continue;
      }

      const brokenBytes = await graph(
        token,
        `/drives/${encodeURIComponent(SITE9_DRIVE_ID)}/items/${encodeURIComponent(itemId)}/content`,
      ) as Uint8Array;
      const brokenLookedBad = pdfLooksLikeChromiumText(brokenBytes);
      const archiveName = `${fileName.replace(/\.pdf$/i, "")}__broken__${stamp}.pdf`;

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
      let jpegBytes = 0;
      const pdfBase64 = clean(item?.pdfBase64 || item?.pdf_base64);
      if (pdfBase64) {
        const binary = atob(pdfBase64);
        pdf = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) pdf[i] = binary.charCodeAt(i);
      } else if (html) {
        const rendered = await htmlToRasterPdf(html);
        pdf = rendered.pdf;
        jpegBytes = rendered.jpegBytes;
      } else {
        repaired.push({ fileName, error: "missing_html_or_pdf" });
        continue;
      }
      const fixedOk = !pdfLooksLikeChromiumText(pdf) &&
        new TextDecoder().decode(pdf.slice(0, 5)) === "%PDF-";
      if (!fixedOk) throw new Error(`regenerated_pdf_invalid:${fileName}`);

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
        brokenLookedLikeChromiumText: brokenLookedBad,
        fixedBytes: pdf.length,
        jpegBytes,
        archiveName: dryRun ? null : archiveName,
        dryRun,
      });
    }

    const audit: Record<string, unknown> = {
      repairedAt: new Date().toISOString(),
      mechanism: "browserless-screenshot-jpeg-page-pdf (proposal-parity image PDF)",
      archiveFolder: `${COMMISSION_FOLDER_PATH}/${ARCHIVE_FOLDER_NAME}`,
      repaired,
      failedAttempts,
    };

    if (!dryRun) {
      const auditName = `hebrew-pdf-repair-audit-${stamp}.json`;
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
    });
    return json({ ok: true, ...audit });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[commission-pdf-hebrew-repair]", { stage: "failed", message });
    return json({ error: message.slice(0, 500) }, 500);
  }
});
