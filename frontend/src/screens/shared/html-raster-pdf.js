/**
 * Shared Acrobat-safe PDF pipeline used by proposal final PDFs:
 * HTML (RTL/Hebrew via the browser) → SVG foreignObject → canvas JPEG pages →
 * image-only %PDF-1.4. No PDF text layer, no /ReversedChars, no manual bidi reverse.
 */

export const HTML_RASTER_PDF_PAGE_WIDTH = 794;
export const HTML_RASTER_PDF_PAGE_HEIGHT = 1123;
export const HTML_RASTER_PDF_MEDIA_WIDTH = 595.28;
export const HTML_RASTER_PDF_MEDIA_HEIGHT = 841.89;
export const HTML_RASTER_PDF_JPEG_WIDTH = 1588;
export const HTML_RASTER_PDF_JPEG_HEIGHT = 2246;

async function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('html_raster_pdf_data_url_failed'));
    reader.readAsDataURL(blob);
  });
}

export async function htmlRasterAssetUrlToDataUrl(value, label = 'asset') {
  const rawUrl = String(value || '').trim();
  if (!rawUrl || /^(?:data:|blob:|#)/i.test(rawUrl)) return rawUrl;
  let absoluteUrl;
  try {
    absoluteUrl = new URL(rawUrl, window.location.href);
  } catch {
    throw new Error(`html_raster_pdf_external_asset_unresolved:${label}`);
  }
  if (!/^https?:$/i.test(absoluteUrl.protocol)) return rawUrl;
  let response;
  try {
    response = await fetch(absoluteUrl.href, {
      mode: 'cors',
      credentials: absoluteUrl.origin === window.location.origin ? 'same-origin' : 'omit'
    });
  } catch {
    throw new Error(`html_raster_pdf_external_asset_unresolved:${label}`);
  }
  if (!response.ok) throw new Error(`html_raster_pdf_asset_fetch_failed:${label}:${response.status}`);
  const dataUrl = await blobToDataUrl(await response.blob());
  if (!dataUrl.startsWith('data:')) throw new Error(`html_raster_pdf_external_asset_unresolved:${label}`);
  return dataUrl;
}

export async function inlineHtmlRasterCssUrls(value, label = 'css') {
  const cssValue = String(value || '');
  const matches = [...cssValue.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)];
  let result = cssValue;
  for (let index = 0; index < matches.length; index += 1) {
    const original = matches[index][2].trim();
    if (!original || /^(?:data:|blob:|#)/i.test(original)) continue;
    const replacement = await htmlRasterAssetUrlToDataUrl(original, `${label}-${index + 1}`);
    result = result.split(matches[index][0]).join(`url("${replacement}")`);
  }
  return result;
}

/** Assemble JPEG page bytes into the same image-only PDF structure proposals use. */
export function assembleJpegPagesToPdfBlob(pages = []) {
  const jpegPages = (Array.isArray(pages) ? pages : [])
    .map((page) => (page instanceof Uint8Array ? page : new Uint8Array(page || [])))
    .filter((page) => page.length > 0);
  if (!jpegPages.length) throw new Error('html_raster_pdf_pages_empty');

  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let length = 0;
  const push = (value) => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  };
  push('%PDF-1.4\n');
  const objectCount = 2 + jpegPages.length * 3;
  const object = (id, body) => {
    offsets[id] = length;
    push(`${id} 0 obj\n${body}\nendobj\n`);
  };
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${jpegPages.length} /Kids [${jpegPages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  jpegPages.forEach((jpeg, i) => {
    const pageId = 3 + i * 3;
    const imageId = pageId + 1;
    const contentId = pageId + 2;
    object(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${HTML_RASTER_PDF_MEDIA_WIDTH} ${HTML_RASTER_PDF_MEDIA_HEIGHT}] /Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    offsets[imageId] = length;
    push(
      `${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${HTML_RASTER_PDF_JPEG_WIDTH} /Height ${HTML_RASTER_PDF_JPEG_HEIGHT} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
    );
    push(jpeg);
    push('\nendstream\nendobj\n');
    const command = `q ${HTML_RASTER_PDF_MEDIA_WIDTH} 0 0 ${HTML_RASTER_PDF_MEDIA_HEIGHT} 0 0 cm /Im${i} Do Q`;
    object(contentId, `<< /Length ${command.length} >>\nstream\n${command}\nendstream`);
  });
  const xref = length;
  push(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objectCount; i += 1) {
    push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(chunks, { type: 'application/pdf' });
}

function markRasterPdfErrorLogged(error) {
  if (!error || (typeof error !== 'object' && typeof error !== 'function')) return false;
  if (error.__htmlRasterPdfLogged) return true;
  try {
    Object.defineProperty(error, '__htmlRasterPdfLogged', { value: true, configurable: true });
  } catch { /* ignore */ }
  return false;
}

/**
 * Render a full HTML document into an Acrobat-safe image-only PDF blob.
 * Mirrors proposalHtmlToPdfBlob without proposal-specific document gates.
 */
export async function htmlDocumentToRasterPdfBlob(html, {
  width = HTML_RASTER_PDF_PAGE_WIDTH,
  pageHeight = HTML_RASTER_PDF_PAGE_HEIGHT,
  onStage = null,
  contextId = ''
} = {}) {
  const sourceHtml = String(html || '').trim();
  if (!sourceHtml) throw new Error('html_raster_pdf_missing_html');
  if (typeof document === 'undefined') throw new Error('html_raster_pdf_dom_unavailable');

  let pdfStage = 'start';
  const setStage = (stage) => {
    pdfStage = stage;
    onStage?.(stage);
  };
  const host = document.createElement('div');
  let activeObjectUrl = '';

  try {
    setStage('mount-render-host');
    host.style.cssText = `position:fixed;right:-10000px;top:0;width:${width}px;background:#fff;z-index:-1`;
    host.setAttribute('data-html-raster-pdf-host', 'true');
    host.innerHTML = sourceHtml;
    document.body.appendChild(host);

    setStage('wait-fonts');
    await document.fonts?.ready;

    setStage('prepare-assets');
    const clean = host.cloneNode(true);
    const sourceElements = [host, ...host.querySelectorAll('*')];
    const clonedElements = [clean, ...clean.querySelectorAll('*')];
    const sourceByClone = new Map(clonedElements.map((element, index) => [element, sourceElements[index]]));
    clean.querySelectorAll('button,iframe,object,script,[data-pdf-exclude]').forEach((node) => node.remove());
    clean.style.cssText = `position:static;inset:auto;transform:none;width:${width}px;direction:rtl;background:#fff`;

    const cleanElements = [clean, ...clean.querySelectorAll('*')];
    await Promise.all(cleanElements.map(async (element, index) => {
      const sourceElement = sourceByClone.get(element);
      if (!sourceElement) return;
      const computed = getComputedStyle(sourceElement);
      for (const property of ['background-image', 'background', 'list-style-image', 'content']) {
        const cssValue = computed.getPropertyValue(property);
        if (cssValue && cssValue !== 'none' && /url\(/i.test(cssValue)) {
          element.style.setProperty(
            property,
            await inlineHtmlRasterCssUrls(cssValue, `computed-${property}-${index + 1}`)
          );
        }
      }
      const inlineStyle = element.getAttribute('style');
      if (inlineStyle && /url\(/i.test(inlineStyle)) {
        element.setAttribute('style', await inlineHtmlRasterCssUrls(inlineStyle, `inline-style-${index + 1}`));
      }
    }));

    const assetElements = Array.from(
      clean.querySelectorAll('img[src],source[src],svg image[href],svg image[xlink\\:href],image[href],image[xlink\\:href]')
    );
    await Promise.all(assetElements.map(async (assetElement, index) => {
      const attribute = assetElement.hasAttribute('src')
        ? 'src'
        : (assetElement.hasAttribute('href') ? 'href' : 'xlink:href');
      const label = `${assetElement.localName || 'asset'}-${index + 1}`;
      const dataUrl = await htmlRasterAssetUrlToDataUrl(assetElement.getAttribute(attribute), label);
      assetElement.setAttribute(attribute, dataUrl);
      if (assetElement.hasAttribute('srcset')) assetElement.removeAttribute('srcset');
      if (attribute === 'xlink:href') {
        assetElement.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', dataUrl);
      }
    }));

    const images = Array.from(clean.querySelectorAll('img'));
    await Promise.all(images.map(async (img, index) => {
      const label = `image-${index + 1}`;
      try {
        if (typeof img.decode === 'function') await img.decode();
        else if (!img.complete) {
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
          });
        }
      } catch (error) {
        throw new Error(`html_raster_pdf_asset_failed:${label}:${error?.message || 'load'}`);
      }
      if (!img.complete || !img.naturalWidth) throw new Error(`html_raster_pdf_asset_failed:${label}:empty`);
    }));

    host.replaceChildren(clean);
    const height = Math.max(pageHeight, Math.ceil(host.scrollHeight || pageHeight));
    const rawCss = Array.from(document.styleSheets).flatMap((sheet) => {
      try {
        return Array.from(sheet.cssRules || []).map((rule) => rule.cssText);
      } catch {
        return [];
      }
    }).join('\n');
    const css = await inlineHtmlRasterCssUrls(rawCss, 'stylesheet');

    const pages = [];
    for (let top = 0; top < height; top += pageHeight) {
      setStage('serialize-html');
      const pageRoot = document.createElement('div');
      pageRoot.style.cssText = `position:static;inset:auto;transform:none;width:${width}px;height:${pageHeight}px;overflow:hidden;direction:rtl;background:#fff`;
      const pageContent = clean.cloneNode(true);
      pageContent.style.cssText += `;position:relative;inset:auto;transform:translateY(-${top}px);width:${width}px;direction:rtl;background:#fff`;
      pageRoot.appendChild(pageContent);
      const serialized = new XMLSerializer().serializeToString(pageRoot);
      setStage('build-svg');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${pageHeight}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><style>${css}</style>${serialized}</div></foreignObject></svg>`;
      const svgWithoutNamespaces = svg.replace(/xmlns(?::\w+)?="https?:\/\/[^"\s]+"/gi, '');
      if (/(?:https?:\/\/|url\(\s*["']?https?:|(?:href|src)\s*=\s*["']https?:)/i.test(svgWithoutNamespaces)) {
        throw new Error('html_raster_pdf_external_asset_remaining');
      }
      const image = new Image();
      image.crossOrigin = 'anonymous';
      activeObjectUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
      setStage('load-svg-image');
      image.src = activeObjectUrl;
      if (typeof image.decode === 'function') await image.decode();
      else {
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = () => reject(new Error('html_raster_pdf_svg_image_load_failed'));
        });
      }
      setStage('create-canvas');
      const canvas = document.createElement('canvas');
      canvas.width = width * 2;
      canvas.height = pageHeight * 2;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('html_raster_pdf_canvas_context_unavailable');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      setStage('draw-image');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      setStage('canvas-to-jpeg');
      const jpeg = await new Promise((resolve, reject) => {
        try {
          canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error('html_raster_pdf_jpeg_blob_empty'))),
            'image/jpeg',
            0.94
          );
        } catch (error) {
          if (error?.name === 'SecurityError' && !markRasterPdfErrorLogged(error)) {
            console.error('[html-raster-pdf-failed]', {
              stage: 'canvas-to-jpeg',
              contextId,
              name: error?.name,
              message: error?.message,
              cause: 'tainted-canvas'
            });
          }
          reject(error);
        }
      });
      if (!jpeg.size) throw new Error('html_raster_pdf_jpeg_empty');
      setStage('jpeg-array-buffer');
      const jpegBytes = new Uint8Array(await jpeg.arrayBuffer());
      if (!jpegBytes.length) throw new Error('html_raster_pdf_jpeg_bytes_empty');
      pages.push(jpegBytes);
      URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = '';
    }

    setStage('assemble-pdf');
    const pdf = assembleJpegPagesToPdfBlob(pages);
    setStage('validate-pdf');
    if (!pdf.size) throw new Error('html_raster_pdf_blob_empty');
    const signature = new TextDecoder().decode(await pdf.slice(0, 5).arrayBuffer());
    if (signature !== '%PDF-') throw new Error('html_raster_pdf_signature_invalid');
    return pdf;
  } catch (error) {
    if (!markRasterPdfErrorLogged(error)) {
      console.error('[html-raster-pdf-failed]', {
        stage: pdfStage,
        contextId,
        name: error?.name,
        message: error?.message
      });
    }
    throw error;
  } finally {
    if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
    host.remove();
  }
}
