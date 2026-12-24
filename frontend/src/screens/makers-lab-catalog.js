import { supabase, waitForSupabaseAuthSession } from '../supabase-client.js';

const BUCKET = 'makers-lab-catalog';
const FILE = 'catalog.html';
// The catalog page is a fixed-width A4 sheet (210mm) plus a scrollbar.
const PAGE_WIDTH = 820;

/**
 * Mounts the original catalog document, unmodified, in an isolated frame.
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
      frame.srcdoc = html;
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
