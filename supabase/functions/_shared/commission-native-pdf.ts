/**
 * Shared native vector PDF builder for Yael / Israa commission certificates.
 * Live Alef text via drawLogicalRight, vector tables, embedded logo/signature only.
 *
 * CPU note: Edge Functions have a hard CPU budget (HTTP 546). This module avoids
 * pngjs pixel scans and GitHub font fetches — fonts/logo are embedded locally and
 * signature padding is handled geometrically.
 */
import { PDFDocument, PDFFont, PDFPage, rgb, RGB } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import {
  ALEF_BOLD_BASE64,
  ALEF_REGULAR_BASE64,
  LOGO_PNG_BASE64,
} from "./commission-pdf-embedded-assets.ts";

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
/** Full-bleed content margins (logo/org only). */
export const RIGHT = 565;
export const LEFT = 30;
/** Table/summary use half the previous content width, centered. */
export const TABLE_CONTENT_W = (RIGHT - LEFT) * 0.5;
export const TABLE_LEFT = (PAGE_W - TABLE_CONTENT_W) / 2;
export const TABLE_RIGHT = TABLE_LEFT + TABLE_CONTENT_W;
/** Max gap between trimmed signature ink and the signature line (~2.5 mm). */
export const SIGNATURE_LINE_GAP_PT = 2.5 * (72 / 25.4);
/** Uniform inner padding from cell / summary borders. */
export const CELL_PAD = 8;
/**
 * Signature draw box: previous max 240×96, reduced ~20% while keeping aspect ratio.
 */
export const SIGNATURE_MAX_W = 240 * 0.8;
export const SIGNATURE_MAX_H = 96 * 0.8;
/**
 * Transparent padding ratios for `signature-idan-nahum.png`.
 * Used only when the client still sends the uncropped stamp.
 */
export const SIGNATURE_CONTENT_BOX = {
  left: 0.0963,
  top: 0.1693,
  right: 0.9069,
  bottom: 0.7941,
};

type AssetCache = {
  regular?: Uint8Array;
  bold?: Uint8Array;
  logo?: Uint8Array;
};
const assetCache: AssetCache = ((globalThis as any).__commissionPdfAssetCache ||= {});

export const OFFICIAL = rgb(0.05, 0.21, 0.29);
export const ACCENT = rgb(0, 0.65, 0.79);
export const TEXT = rgb(0.2, 0.29, 0.37);
export const BORDER = rgb(0.86, 0.89, 0.91);
export const TABLE_BG = rgb(0.9, 0.95, 0.98);
export const SUMMARY_EMPHASIS = rgb(0.9, 0.95, 0.98);

export type CertificateRow = { clientName?: string; amountLabel?: string };
export type CertificateSummary = { label?: string; value?: string; emphasize?: boolean };
export type CertificatePayload = {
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

export function clean(value: unknown) {
  return String(value ?? "").trim();
}

export function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  const raw = clean(dataUrl);
  const match = raw.match(/^data:([^;]+);base64,(.+)$/i);
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function embeddedRegularFont(): Uint8Array {
  if (!assetCache.regular) assetCache.regular = base64ToBytes(ALEF_REGULAR_BASE64);
  return assetCache.regular;
}

function embeddedBoldFont(): Uint8Array {
  if (!assetCache.bold) assetCache.bold = base64ToBytes(ALEF_BOLD_BASE64);
  return assetCache.bold;
}

function embeddedLogoPng(): Uint8Array {
  if (!assetCache.logo) assetCache.logo = base64ToBytes(LOGO_PNG_BASE64);
  return assetCache.logo;
}

/**
 * Parenthetical islands stay LTR so "(₪)" / "(10%)" render with correct
 * paren shapes. Hebrew interiors are reversed inside the island so letter
 * order stays readable when the island is drawn LTR.
 */
export function logicalRuns(value: unknown): string[] {
  const text = clean(value);
  const raw = text.match(/\([^()]{0,80}\)|[A-Za-z0-9][A-Za-z0-9.,/@%:+\-]*|[₪$€£]|./gu) || [];
  return raw.map((run) => {
    if (run.length >= 2 && run.startsWith("(") && run.endsWith(")")) {
      const inner = run.slice(1, -1);
      if (/^[\d\s.,/%:+\-₪$€£A-Za-z]+$/.test(inner)) return run;
      if (/[\u0590-\u05FF]/.test(inner)) {
        return `(${Array.from(inner).reverse().join("")})`;
      }
    }
    return run;
  });
}

export function logicalTextWidth(font: PDFFont, value: unknown, size: number): number {
  return logicalRuns(value).reduce((width, run) => width + font.widthOfTextAtSize(run, size), 0);
}

export function drawLogicalRight(
  page: PDFPage,
  font: PDFFont,
  value: unknown,
  y: number,
  size: number,
  rightX: number,
  leftX: number,
  color: RGB = TEXT,
  { allowShrink = false }: { allowShrink?: boolean } = {},
) {
  const runs = logicalRuns(value);
  const measured = logicalTextWidth(font, value, size);
  const maxWidth = Math.max(8, rightX - leftX);
  const effectiveSize = allowShrink && measured > maxWidth
    ? size * maxWidth / measured
    : size;
  let cursor = rightX;
  for (const run of runs) {
    cursor -= font.widthOfTextAtSize(run, effectiveSize);
    if (!run.trim()) continue;
    page.drawText(run, { x: cursor, y, size: effectiveSize, font, color });
  }
}

export function drawCentered(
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

/** Center live logical text inside a column (amounts). */
export function drawLogicalCenteredInColumn(
  page: PDFPage,
  font: PDFFont,
  value: unknown,
  y: number,
  size: number,
  colLeft: number,
  colRight: number,
  color: RGB = TEXT,
) {
  const width = logicalTextWidth(font, value, size);
  const mid = (colLeft + colRight) / 2;
  const startRight = mid + width / 2;
  drawLogicalRight(page, font, value, y, size, startRight, colLeft + 2, color);
}

export function drawCenteredLtr(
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

/** Word-wrap; long unbroken tokens are split so font size never shrinks. */
export function wrapLines(font: PDFFont, value: string, maxWidth: number, size: number): string[] {
  const words = clean(value).split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let current = "";

  const pushWord = (word: string) => {
    if (logicalTextWidth(font, word, size) <= maxWidth) {
      if (current && logicalTextWidth(font, `${current} ${word}`, size) > maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
      return;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    let chunk = "";
    for (const ch of Array.from(word)) {
      const next = chunk + ch;
      if (chunk && logicalTextWidth(font, next, size) > maxWidth) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = next;
      }
    }
    current = chunk;
  };

  for (const word of words) pushWord(word);
  if (current) lines.push(current);
  return lines.length ? lines : [""];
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

/**
 * Corrupt/truncated PNGs can make pdf-lib embedPng spin until Edge CPU 546.
 * Bound embed time and fall back to a known-good asset.
 */
async function embedImageBounded(
  doc: PDFDocument,
  bytes: Uint8Array | null,
  fallback: Uint8Array | null = null,
  timeoutMs = 2500,
) {
  const attempt = async (candidate: Uint8Array | null) => {
    if (!candidate?.length) return null;
    return await Promise.race([
      embedImage(doc, candidate),
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  };
  const primary = await attempt(bytes);
  if (primary) return primary;
  if (fallback && fallback !== bytes) {
    console.warn("[commission-final-pdf]", { stage: "image-embed-fallback" });
    return await attempt(fallback);
  }
  return null;
}

/**
 * Detect likely uncropped Idan stamp (large with transparent padding).
 * Prefer client-trimmed assets; this only adjusts placement geometry.
 */
export function signatureLooksPadded(bytes: Uint8Array | null): boolean {
  if (!bytes?.length) return false;
  // Original stamp is 945×709 (~209KB). Trimmed commission asset is ~99KB / 480×278.
  return bytes.length > 150_000;
}

export async function buildCommissionNativePdf(certificate: CertificatePayload) {
  const started = Date.now();
  const mark = (stage: string) => {
    console.info("[commission-final-pdf]", { stage, ms: Date.now() - started });
  };

  const regularBytes = embeddedRegularFont();
  const boldBytes = embeddedBoldFont();
  mark("fonts-ready");

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(regularBytes, { subset: false });
  const bold = await doc.embedFont(boldBytes, { subset: false });
  mark("fonts-embedded");

  const defaultLogo = embeddedLogoPng();
  const logoBytes = dataUrlToBytes(clean(certificate.logoDataUrl));
  // Prefer the local valid logo; client data URLs may still be the truncated PNG
  // that previously caused Edge HTTP 546.
  const logo = (await embedImageBounded(doc, defaultLogo, null, 2500))
    || (await embedImageBounded(doc, logoBytes, null, 2500));
  const rawSignatureBytes = dataUrlToBytes(clean(certificate.signatureImageDataUrl));
  const paddedSignature = signatureLooksPadded(rawSignatureBytes);
  const signature = await embedImageBounded(doc, rawSignatureBytes, null, 4000);
  mark("images-embedded");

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
  const dataRows = rows.length ? rows : [{ clientName: "—", amountLabel: "0.00 ₪" }];
  const amountHeader = "סכום גבייה (₪)";
  let colAmountW = logicalTextWidth(bold, amountHeader, 10) + 20;
  for (const row of dataRows) {
    colAmountW = Math.max(
      colAmountW,
      logicalTextWidth(regular, clean(row?.amountLabel) || "0.00 ₪", 9.5) + 20,
    );
  }
  colAmountW = Math.min(Math.max(colAmountW, 72), TABLE_CONTENT_W * 0.4);
  const colNameW = TABLE_CONTENT_W - colAmountW;
  const headerH = 26;
  const rowH = 22;
  const nameFontSize = 9.5;

  const amountColLeft = TABLE_LEFT;
  const amountColRight = TABLE_LEFT + colAmountW;
  const nameColLeft = amountColRight;
  const nameColRight = TABLE_RIGHT;

  page.drawRectangle({
    x: TABLE_LEFT,
    y: tableTop - headerH,
    width: TABLE_CONTENT_W,
    height: headerH,
    color: TABLE_BG,
    borderWidth: 0.8,
    borderColor: BORDER,
  });
  // Name header/cells: right-aligned with uniform CELL_PAD from the cell edge.
  // Amount header/cells: centered in the amount column.
  const nameHeader = "שם לקוח";
  drawLogicalRight(
    page,
    bold,
    nameHeader,
    tableTop - 18,
    10,
    nameColRight - CELL_PAD,
    nameColLeft + CELL_PAD,
    OFFICIAL,
  );
  drawLogicalCenteredInColumn(
    page,
    bold,
    amountHeader,
    tableTop - 18,
    10,
    amountColLeft,
    amountColRight,
    OFFICIAL,
  );

  let y = tableTop - headerH;

  for (const row of dataRows) {
    const name = clean(row?.clientName) || "—";
    const amount = clean(row?.amountLabel) || "0.00 ₪";
    const nameLines = wrapLines(regular, name, colNameW - CELL_PAD * 2, nameFontSize);
    const height = Math.max(rowH, 12 + nameLines.length * 12);

    if (y - height < 160) break;

    page.drawRectangle({
      x: nameColLeft,
      y: y - height,
      width: colNameW,
      height,
      borderWidth: 0.7,
      borderColor: BORDER,
    });
    page.drawRectangle({
      x: amountColLeft,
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
        nameFontSize,
        nameColRight - CELL_PAD,
        nameColLeft + CELL_PAD,
        TEXT,
      );
    });
    drawLogicalCenteredInColumn(
      page,
      regular,
      amount,
      y - height / 2 - 3,
      nameFontSize,
      amountColLeft,
      amountColRight,
      TEXT,
    );
    y -= height;
  }

  y -= 18;
  const summaryRows = summary.length ? summary : [];
  const summaryRowH = 22;
  const boxH = Math.max(summaryRowH, summaryRows.length * summaryRowH + 12);
  const boxTop = y;
  const boxBottom = boxTop - boxH;

  // Summary box matches table width and stays centered with the table.
  page.drawRectangle({
    x: TABLE_LEFT,
    y: boxBottom,
    width: TABLE_CONTENT_W,
    height: boxH,
    borderWidth: 1,
    borderColor: BORDER,
    color: rgb(0.99, 0.99, 0.99),
  });

  let sy = boxTop - 16;
  const valueColW = Math.min(96, TABLE_CONTENT_W * 0.36);
  const valueColLeft = TABLE_LEFT;
  const valueColRight = TABLE_LEFT + valueColW;
  const labelColLeft = valueColRight;
  const labelColRight = TABLE_RIGHT;
  for (const item of summaryRows) {
    const label = clean(item?.label) || "—";
    const value = clean(item?.value) || "—";
    const emphasize = item?.emphasize === true;
    const labelSize = emphasize ? 10.5 : 10;
    const labelFont = emphasize ? bold : regular;
    if (emphasize) {
      page.drawRectangle({
        x: TABLE_LEFT + 4,
        y: sy - 12,
        width: TABLE_CONTENT_W - 8,
        height: summaryRowH - 2,
        color: SUMMARY_EMPHASIS,
        borderWidth: 0.8,
        borderColor: ACCENT,
      });
    }
    drawLogicalRight(
      page,
      labelFont,
      label,
      sy,
      labelSize,
      labelColRight - CELL_PAD,
      labelColLeft + CELL_PAD,
      OFFICIAL,
    );
    drawLogicalCenteredInColumn(
      page,
      labelFont,
      value,
      sy,
      labelSize,
      valueColLeft,
      valueColRight,
      TEXT,
    );
    sy -= summaryRowH;
  }

  const sigLabel = clean(certificate.signatureLabel) || 'עידן נחום, סמנכ"ל כספים';
  const lineY = 78;
  if (signature) {
    const scale = Math.min(SIGNATURE_MAX_W / signature.width, SIGNATURE_MAX_H / signature.height);
    const sigW = signature.width * scale;
    const sigH = signature.height * scale;
    // Pull visual ink down to the line when the PNG still has bottom padding.
    const bottomPadRatio = paddedSignature ? (1 - SIGNATURE_CONTENT_BOX.bottom) : 0;
    const drawY = lineY + SIGNATURE_LINE_GAP_PT - bottomPadRatio * sigH;
    page.drawImage(signature, {
      x: (PAGE_W - sigW) / 2,
      y: drawY,
      width: sigW,
      height: sigH,
    });
  }
  page.drawLine({
    start: { x: PAGE_W / 2 - 90, y: lineY },
    end: { x: PAGE_W / 2 + 90, y: lineY },
    thickness: 0.8,
    color: BORDER,
  });
  drawCentered(page, regular, sigLabel, lineY - 16, 10, TEXT);

  const pdf = await doc.save({ useObjectStreams: false });
  mark("pdf-saved");
  return new Uint8Array(pdf);
}
