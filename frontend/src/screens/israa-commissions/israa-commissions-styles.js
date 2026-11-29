/** Scoped CSS for Israa commission document — isolated from dashboard chrome. */
export const ISRAA_COMMISSION_STYLES = `
.israa-commissions-root {
  --yael-official-color: #0d364b;
  --yael-accent-color: #00a6c9;
  --yael-text-color: #34495e;
  --yael-light-bg: #ffffff;
  --yael-border-subtle: #dce4e7;
  --yael-box-bg: #ffffff;
  --yael-table-bg: #e6f3fa;
  --yael-btn-dark: #333333;
  --yael-summary-bg: #fdfdfd;
  color: var(--yael-text-color);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
}

.israa-commissions-root .israa-toolbar,
.israa-commissions-root .israa-side-panel {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid var(--yael-border-subtle);
  border-radius: 8px;
  background: #f7fafc;
}

.israa-commissions-root .israa-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-start;
}

.israa-commissions-root .israa-toolbar .israa-btn,
.israa-commissions-root .israa-side-panel .israa-btn {
  background: var(--yael-btn-dark);
  color: #fff;
  border: none;
  border-radius: 14px;
  padding: 6px 12px;
  cursor: pointer;
  font-size: 0.8rem;
}

.israa-commissions-root .israa-toolbar .israa-btn.is-ghost {
  background: #fff;
  color: var(--yael-official-color);
  border: 1px solid var(--yael-border-subtle);
}

.israa-commissions-root .israa-status {
  margin-inline-start: auto;
  font-size: 0.82rem;
  color: #5d6d7e;
}

.israa-commissions-root .israa-status.is-error {
  color: #c62828;
  font-weight: 600;
}

.israa-commissions-root .israa-document-container {
  width: 210mm;
  min-height: 297mm;
  margin: 10mm auto;
  padding: 14mm 18mm 36mm 18mm;
  background: var(--yael-box-bg);
  border: 2px solid #000;
  box-sizing: border-box;
  position: relative;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
}

.israa-commissions-root .israa-header-logo {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 2px solid var(--yael-border-subtle);
  padding-bottom: 6px;
  margin-bottom: 6px;
}

.israa-commissions-root .israa-header-logo img { height: 60px; }
.israa-commissions-root .israa-header-text p { margin: 0; font-weight: 600; font-size: 0.8rem; }

.israa-commissions-root .israa-manual-date {
  text-align: left;
  direction: ltr;
  margin: 4px 0 6px;
}

.israa-commissions-root .israa-manual-date input {
  text-align: left;
  border: none;
  outline: none;
  background: transparent;
  box-shadow: none;
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
}

.israa-commissions-root h1.israa-title {
  text-align: center;
  color: var(--yael-official-color);
  margin: 8px 0 10px;
  font-size: 1.4rem;
  font-weight: 700;
}

.israa-commissions-root h1.israa-title::after {
  content: '';
  display: block;
  width: 240px;
  height: 3px;
  background: var(--yael-accent-color);
  margin: 4px auto 0;
  border-radius: 2px;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.israa-commissions-root .israa-date-range {
  text-align: center;
  margin: 8px 0;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.israa-commissions-root .israa-excel-import {
  text-align: center;
  margin: 8px 0 12px;
}

.israa-commissions-root .israa-excel-import input[type="file"] {
  max-width: 320px;
}

.israa-commissions-root .israa-hint-text {
  margin-top: 6px;
  font-size: 0.78rem;
  color: #5d6d7e;
}

.israa-commissions-root #israaCollectionsTable {
  width: 55%;
  margin: 8mm auto 6mm;
  border-collapse: collapse;
  background: var(--yael-table-bg);
  border-radius: 6px;
  overflow: hidden;
  table-layout: fixed;
}

.israa-commissions-root #israaCollectionsTable th,
.israa-commissions-root #israaCollectionsTable td {
  border: 1px solid var(--yael-border-subtle);
  padding: 4px 6px;
  font-size: 0.85rem;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.israa-commissions-root #israaCollectionsTable th:nth-child(2),
.israa-commissions-root #israaCollectionsTable td:nth-child(2),
.israa-commissions-root #israaCollectionsTable th:nth-child(3),
.israa-commissions-root #israaCollectionsTable td:nth-child(3) {
  text-align: right;
}

.israa-commissions-root #israaCollectionsTable th:nth-child(2),
.israa-commissions-root #israaCollectionsTable td:nth-child(2) {
  width: 54%;
}

.israa-commissions-root #israaCollectionsTable th:nth-child(3),
.israa-commissions-root #israaCollectionsTable td:nth-child(3) {
  width: 34%;
  white-space: nowrap;
}

.israa-commissions-root #israaCollectionsTable th:first-child,
.israa-commissions-root #israaCollectionsTable td:first-child {
  width: 44px;
  text-align: center;
  white-space: nowrap;
  padding: 2px;
}

.israa-commissions-root #israaCollectionsTable input {
  width: 100%;
  box-sizing: border-box;
  text-align: right;
  font-variant-numeric: tabular-nums;
  border: 1px solid #cfd8dc;
  border-radius: 4px;
  padding: 4px 6px;
  background: #fff;
}

.israa-commissions-root .israa-icon-btn {
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 0.78rem;
  font-weight: 700;
  line-height: 1;
  color: #fff;
  padding: 0;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.9) inset;
}

.israa-commissions-root .israa-icon-btn.minus-btn { background: #d32f2f; }
.israa-commissions-root .israa-icon-btn.plus-btn { background: #2e7d32; }

.israa-commissions-root .israa-row-actions {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 2px;
}

.israa-commissions-root .israa-actions-export {
  text-align: center;
  margin: 8px 0;
  display: flex;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}

.israa-commissions-root .israa-doc-btn {
  background: var(--yael-btn-dark);
  color: #fff;
  border: none;
  border-radius: 14px;
  padding: 5px 8px;
  cursor: pointer;
  font-size: 0.72rem;
  white-space: nowrap;
}

.israa-commissions-root .israa-summary-box {
  width: 55%;
  margin: 10px auto;
  padding: 10px;
  border: 1px solid var(--yael-border-subtle);
  background: var(--yael-summary-bg);
  border-radius: 6px;
  font-size: 0.8rem;
}

.israa-commissions-root .israa-summary-box table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.israa-commissions-root .israa-summary-box td:last-child {
  text-align: right;
  font-variant-numeric: tabular-nums;
  width: 40%;
}

.israa-commissions-root .israa-summary-box td:first-child { width: 60%; }

.israa-commissions-root .israa-summary-box td {
  padding: 4px 2px;
  border-bottom: 1px solid var(--yael-border-subtle);
}

.israa-commissions-root .israa-summary-box .total-row td {
  background: #eaf6fb;
  font-weight: 700;
  border-top: 2px solid var(--yael-accent-color);
  border-bottom: 2px solid var(--yael-accent-color);
  padding: 4px 2px;
  line-height: 1.2;
  height: 28px;
  box-sizing: border-box;
}

.israa-commissions-root .israa-invoice-note {
  margin-top: 6px;
  font-size: 0.72rem;
  color: #c62828;
  text-align: right;
}

.israa-commissions-root .israa-optional-payment-toggle {
  width: 55%;
  margin: 6px auto 0;
  font-size: 0.8rem;
  text-align: right;
}

.israa-commissions-root .israa-optional-payment-toggle label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.israa-commissions-root .israa-optional-payment-box {
  border: 1px solid #d7e8d2;
  background: #fbfdf9;
  padding: 0;
  overflow: hidden;
}

.israa-commissions-root .israa-optional-payment-box.hidden { display: none; }

.israa-commissions-root .israa-optional-payment-box td { padding: 3px 8px; }

.israa-commissions-root .israa-optional-payment-box .total-row td {
  background: #eaf6fb;
  font-weight: 700;
  border-top: 2px solid var(--yael-accent-color);
  border-bottom: 2px solid var(--yael-accent-color);
  padding: 4px 10px;
  line-height: 1.2;
  height: 28px;
  box-sizing: border-box;
  vertical-align: middle;
}

.israa-commissions-root .israa-optional-payment-box input {
  width: 100%;
  box-sizing: border-box;
  text-align: right;
  font-variant-numeric: tabular-nums;
  border: 1px solid #cfd8dc;
  border-radius: 4px;
  padding: 3px 6px;
  background: #fff;
  font-size: 0.8rem;
  line-height: 1.15;
  height: 26px;
}

.israa-commissions-root .israa-currency-field {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.israa-commissions-root .israa-currency-field input[type="text"] {
  flex: 1 1 0;
  min-width: 0;
}

.israa-commissions-root .israa-payment-date-field {
  text-align: right;
  direction: rtl;
  min-width: 120px;
  flex: 0 0 120px;
}

.israa-commissions-root .israa-payment-date-field input {
  text-align: right;
  border: none;
  outline: none;
  background: transparent;
  box-shadow: none;
  appearance: none;
  padding: 0;
  height: 26px;
}

.israa-commissions-root .israa-signature-block {
  position: absolute;
  bottom: 4mm;
  left: 50%;
  transform: translateX(-50%);
  text-align: center;
  font-size: 0.75rem;
  page-break-inside: avoid;
  width: max-content;
}

.israa-commissions-root .israa-side-panel h3 {
  margin: 0 0 8px;
  font-size: 0.95rem;
  color: var(--yael-official-color);
}

.israa-commissions-root .israa-side-panel table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.78rem;
}

.israa-commissions-root .israa-side-panel th,
.israa-commissions-root .israa-side-panel td {
  border: 1px solid var(--yael-border-subtle);
  padding: 4px 6px;
  text-align: right;
}

.israa-commissions-root .israa-history-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}

.israa-commissions-root .israa-history-list button {
  width: 100%;
  text-align: right;
  border: 1px solid var(--yael-border-subtle);
  background: #fff;
  border-radius: 8px;
  padding: 8px 10px;
  cursor: pointer;
}

@media print {
  body * { visibility: hidden !important; }
  .israa-commissions-root,
  .israa-commissions-root .israa-document-container,
  .israa-commissions-root .israa-document-container * {
    visibility: visible !important;
  }
  .israa-commissions-root {
    position: absolute;
    inset: 0;
    margin: 0;
    padding: 0;
    background: #fff;
  }
  .israa-commissions-root .israa-toolbar,
  .israa-commissions-root .israa-side-panel,
  .israa-commissions-root .israa-no-print,
  .israa-commissions-root #israaMonthSelector,
  .israa-commissions-root .israa-actions-export,
  .israa-commissions-root .israa-excel-import,
  .israa-commissions-root .israa-optional-payment-toggle,
  .israa-commissions-root .ds-fin-backbar {
    display: none !important;
  }
  .israa-commissions-root .israa-document-container {
    margin: 0 auto;
    width: 210mm;
    min-height: 297mm;
    height: auto;
    padding-top: 10mm;
    padding-bottom: 24mm;
    overflow: visible;
    border-radius: 0;
    page-break-after: auto;
  }
  .israa-commissions-root #israaCollectionsTable th:first-child,
  .israa-commissions-root #israaCollectionsTable td:first-child { display: none; }
  .israa-commissions-root #israaCollectionsTable,
  .israa-commissions-root .israa-summary-box,
  .israa-commissions-root .israa-optional-payment-box {
    width: 70%;
  }
  .israa-commissions-root #israaCollectionsTable tr {
    page-break-inside: avoid;
  }
  .israa-commissions-root .israa-signature-block {
    position: relative;
    left: auto;
    bottom: auto;
    transform: none;
    margin: 24mm auto 0;
  }
  .israa-commissions-root .israa-manual-date input {
    border: none;
    padding: 0;
    font-size: 0.8rem;
  }
}
`;
