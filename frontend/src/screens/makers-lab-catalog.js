import { supabase, waitForSupabaseAuthSession } from '../supabase-client.js';

const BUCKET = 'makers-lab-catalog';
const FILE = 'catalog.html';
// The catalog page is a fixed-width A4 sheet (210mm) plus a scrollbar.
const PAGE_WIDTH = 820;

// Apply a screen-only layout enhancement inside the existing isolated iframe.
// Only touch a compact toolbar identified by its three existing visible controls;
// if a later catalog revision has a different structure, keep its native layout.
function compactCatalogToolbar() {
  function apply() {
    const buttons = Array.from(document.querySelectorAll('button, [role="button"], a'));
    const print = buttons.filter(button => button.textContent.replace(/[^\u0590-\u05ff\s]/g, '').trim() === 'הדפסה');
    if (print.length !== 1) return;
    const printButton = print[0];
    let toolbar = printButton.parentElement;
    while (toolbar && toolbar !== document.body && toolbar !== document.documentElement) {
      const labels = toolbar.innerText || '';
      if (labels.includes('איש קשר לשיווק') && labels.includes('בחירת סדנאות')) break;
      toolbar = toolbar.parentElement;
    }
    if (!toolbar || toolbar === document.body || toolbar === document.documentElement ||
        toolbar.getBoundingClientRect().height > 240 ||
        toolbar.querySelectorAll('button, [role="button"]').length < 5) return;
    const style = document.createElement('style');
    style.textContent = `
      @media screen and (min-width: 1050px) {
        .makers-compact-toolbar {
          display: flex !important;
          flex-direction: row !important;
          flex-wrap: wrap !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 4px !important;
          box-sizing: border-box !important;
          padding: 4px 8px !important;
          width: 100% !important;
          max-width: none !important;
        }
        .makers-compact-toolbar > .makers-compact-item {
          flex: 0 1 auto !important;
          min-width: 0 !important;
          width: auto !important;
          max-width: 100% !important;
          margin-block: 0 !important;
        }
        .makers-compact-group { gap: 3px !important; flex-wrap: wrap !important; }
        .makers-compact-print { flex: 0 0 auto !important; width: auto !important; }
        .makers-compact-print button, button.makers-compact-print { white-space: nowrap; }
      }
    `;
    document.head.appendChild(style);
    toolbar.classList.add('makers-compact-toolbar');
    for (const child of toolbar.children) {
      const computed = getComputedStyle(child);
      if (computed.display === 'none' || computed.position === 'absolute' || computed.position === 'fixed' || !child.getClientRects().length) continue;
      child.classList.add('makers-compact-item');
      if (child === printButton || child.contains(printButton)) {
        child.classList.add('makers-compact-print');
      }
      if (computed.display.includes('flex')) child.classList.add('makers-compact-group');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply, { once: true });
  else apply();
}

export function withCompactCatalogToolbar(html) {
  const index = html.toLowerCase().lastIndexOf('</body>');
  if (index === -1) return html;
  const enhancement = '<script>(' + compactCatalogToolbar.toString() + ')();</' + 'script>';
  return html.slice(0, index) + enhancement + html.slice(index);
}

/**
 * Mounts the original catalog content in an isolated frame, with screen-only toolbar styling.
 * Storage RLS decides who may read it; isAllowed() only avoids a useless request.
 * Returns a dispose function.
 */
export function mountMakersLabCatalog(host, { isAllowed, client = supabase, waitForSession = waitForSupabaseAuthSession }) {
  let disposed = false;
  let resizeObserver;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = 'טוען קטלוג...';
  host.replaceChildren(status);

  const viewport = document.createElement('div');
  viewport.style.cssText = 'height:82vh;min-height:480px;overflow:hidden;border-radius:12px';
  const frame = document.createElement('iframe');
  frame.title = 'קטלוג סדנאות MAKERS LAB';
  // No allow-same-origin: the document cannot reach the dashboard session or storage.
  frame.setAttribute('sandbox', 'allow-scripts allow-modals allow-top-navigation-to-custom-protocols');
  frame.referrerPolicy = 'no-referrer';
  frame.style.cssText = 'display:block;border:0;transform-origin:top right';
  viewport.append(frame);

  function fit() {
    const width = viewport.clientWidth;
    if (!width) return;
    const scale = Math.min(1, width / PAGE_WIDTH);
    frame.style.width = `${width / scale}px`;
    frame.style.height = `${viewport.clientHeight / scale}px`;
    frame.style.transform = scale < 1 ? `scale(${scale})` : '';
  }

  void (async () => {
    try {
      if (!isAllowed()) throw new Error('forbidden');
      const session = await waitForSession();
      if (!session?.access_token) throw new Error('no session');
      const { data, error } = await client.storage.from(BUCKET).download(FILE);
      if (error) throw error;
      const html = await data.text();
      if (disposed || !host.isConnected || !isAllowed()) return;
      frame.srcdoc = withCompactCatalogToolbar(html);
      host.replaceChildren(viewport);
      fit();
      resizeObserver = new ResizeObserver(fit);
      resizeObserver.observe(viewport);
    } catch (error) {
      if (disposed) return;
      console.error('[makers-lab-catalog] unable to load', error);
      status.textContent = 'לא ניתן לטעון את הקטלוג.';
    }
  })();

  return () => {
    disposed = true;
    resizeObserver?.disconnect();
    host.replaceChildren();
  };
}
