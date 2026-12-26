import { hasPermission } from '../permission-policy.js';

const CATALOG_URL = './catalog/summercatalog/';

function canViewMakersCatalog(state) {
  const user = state?.user;
  return !!user && user.is_active !== false &&
    hasPermission(user, 'view_catalog') && hasPermission(user, 'view_makers_lab_catalog');
}

function ensureCatalogEmbedStyles() {
  if (document.getElementById('catalog-embed-screen-styles')) return;
  const style = document.createElement('style');
  style.id = 'catalog-embed-screen-styles';
  style.textContent = `
.catalog-embed-screen {
  direction: rtl;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: calc(100dvh - 132px);
  color: #0f172a;
}
.catalog-embed-screen[hidden] { display: none !important; }
.catalog-makers-panel { direction: rtl; min-width: 0; width: 100%; display: flex; flex-direction: column; gap: 4px; }
.catalog-makers-back { align-self: flex-start; margin: 0; }
.catalog-embed-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  padding: 12px 14px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
}
.catalog-embed-title {
  display: grid;
  gap: 4px;
}
.catalog-embed-title h2 {
  margin: 0;
  font-size: 22px;
  line-height: 1.25;
  font-weight: 800;
}
.catalog-embed-title p {
  margin: 0;
  color: #64748b;
  font-size: 13px;
  line-height: 1.4;
}
.catalog-embed-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.catalog-embed-open {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  border: 1px solid #2563eb;
  border-radius: 999px;
  padding: 7px 14px;
  background: #2563eb;
  color: #fff;
  font-size: 13px;
  font-weight: 800;
  text-decoration: none;
  white-space: nowrap;
  transition: background .16s ease, border-color .16s ease, transform .16s ease;
}
.catalog-embed-open:hover,
.catalog-embed-open:focus-visible {
  background: #1d4ed8;
  border-color: #1d4ed8;
  transform: translateY(-1px);
  outline: none;
}
.catalog-makers-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  border: 1px solid #0891a7;
  border-radius: 8px;
  padding: 4px 12px;
  background: #fff;
  color: #087e91;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
}
.catalog-makers-action:hover,
.catalog-makers-action:focus-visible {
  background: #eaf7f9;
  outline: 2px solid #0891a7;
  outline-offset: 2px;
}
.catalog-embed-frame-wrap {
  flex: 1 1 auto;
  min-height: min(760px, calc(100dvh - 210px));
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 18px;
  overflow: hidden;
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08);
}
.catalog-embed-frame {
  display: block;
  width: 100%;
  height: max(640px, calc(100dvh - 210px));
  border: 0;
  background: #fff;
}
@media (max-width: 720px) {
  .catalog-embed-screen {
    min-height: calc(100dvh - 106px);
    gap: 10px;
  }
  .catalog-embed-header {
    align-items: stretch;
    padding: 10px;
    border-radius: 14px;
  }
  .catalog-embed-title h2 {
    font-size: 19px;
  }
  .catalog-embed-actions {
    flex-direction: column;
    align-items: stretch;
  }
  .catalog-embed-open,
  .catalog-makers-open {
    width: 100%;
  }
  .catalog-embed-frame-wrap {
    min-height: calc(100dvh - 190px);
    border-radius: 14px;
  }
  .catalog-embed-frame {
    height: calc(100dvh - 190px);
    min-height: 520px;
  }
}
  `.trim();
  document.head.appendChild(style);
}

export const catalogScreen = {
  render: (data, { state } = {}) => {
    ensureCatalogEmbedStyles();
    return `<section class="catalog-embed-screen" aria-labelledby="catalog-embed-title">
      <header class="catalog-embed-header">
        <div class="catalog-embed-title">
          <h2 id="catalog-embed-title">קטלוג</h2>
          <p>קטלוג הקיץ החדש נטען מתוך המערכת.</p>
        </div>
        <div class="catalog-embed-actions">
          ${canViewMakersCatalog(state) ? '<button type="button" class="catalog-makers-action catalog-makers-open" data-catalog-makers-open>קטלוג סדנאות MAKERS</button>' : ''}
          <a class="catalog-embed-open" href="${CATALOG_URL}" target="_blank" rel="noopener noreferrer">פתח בחלון חדש</a>
        </div>
      </header>
      <div class="catalog-embed-frame-wrap">
        <iframe
          class="catalog-embed-frame"
          src="${CATALOG_URL}"
          title="קטלוג תעשיידע לקיץ"
          loading="lazy"
        ></iframe>
      </div>
    </section>`;
  },

  bind({ root, state }) {
    const makersButton = root.querySelector('[data-catalog-makers-open]');
    makersButton?.addEventListener('click', () => {
      if (!canViewMakersCatalog(state)) return;
      const screen = makersButton.closest('.catalog-embed-screen');
      if (!screen || screen.hidden) return;
      const panel = document.createElement('section');
      panel.className = 'catalog-makers-panel';
      panel.setAttribute('aria-label', 'קטלוג סדנאות MAKERS');
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'catalog-makers-action catalog-makers-back';
      back.textContent = 'חזרה לקטלוג';
      const host = document.createElement('div');
      let closed = false;
      let dispose;
      const observer = new MutationObserver(() => {
        if (!panel.isConnected) close();
      });
      function close() {
        if (closed) return;
        closed = true;
        observer.disconnect();
        dispose?.();
        panel.remove();
        screen.hidden = false;
      }
      back.addEventListener('click', close);
      panel.append(back, host);
      screen.after(panel);
      screen.hidden = true;
      observer.observe(document.documentElement, { childList: true, subtree: true });
      void import('./makers-lab-catalog.js')
        .then(({ mountMakersLabCatalog }) => {
          if (!closed && panel.isConnected) dispose = mountMakersLabCatalog(host, { isAllowed: () => canViewMakersCatalog(state) });
        })
        .catch(() => { if (!closed) host.textContent = 'טעינת הממשק נכשלה'; });
    });
  }
};
