/** Scoped CSS for Yael commission document — isolated from dashboard chrome. */
export const YAEL_COMMISSION_STYLES = `
.yael-commissions-root {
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

.yael-commissions-root .yael-toolbar,
.yael-commissions-root .yael-side-panel {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid var(--yael-border-subtle);
  border-radius: 8px;
  background: #f7fafc;
}

.yael-commissions-root .yael-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-start;
}

.yael-commissions-root .yael-toolbar .yael-btn,
.yael-commissions-root .yael-side-panel .yael-btn {
  background: var(--yael-btn-dark);
  color: #fff;
  border: none;
  border-radius: 14px;
  padding: 6px 12px;
  cursor: pointer;
  font-size: 0.8rem;
}

.yael-commissions-root .yael-toolbar .yael-btn.is-ghost {
  background: #fff;
  color: var(--yael-official-color);
  border: 1px solid var(--yael-border-subtle);
}

.yael-commissions-root .yael-status {
  margin-inline-start: auto;
  font-size: 0.82rem;
  color: #5d6d7e;
}

.yael-commissions-root .yael-status.is-error {
  color: #c62828;
  font-weight: 600;
}

.yael-commissions-root .yael-document-container {
  width: 210mm;
  min-height: 297mm;
  margin: 10mm auto;
  padding: 12mm 18mm 52mm 18mm;
  background: var(--yael-box-bg);
  border: 2px solid #000;
  box-sizing: border-box;
  position: relative;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
}

.yael-commissions-root .yael-header-logo {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 2px solid var(--yael-border-subtle);
  padding-bottom: 6px;
  margin-bottom: 6px;
}

.yael-commissions-root .yael-header-logo img { height: 60px; }
.yael-commissions-root .yael-header-text p { margin: 0; font-weight: 600; font-size: 0.8rem; }

.yael-commissions-root .yael-manual-date {
  text-align: left;
  direction: ltr;
  margin: 4px 0 6px;
}

.yael-commissions-root .yael-manual-date input {
  text-align: left;
  border: none;
  outline: none;
  background: transparent;
  box-shadow: none;
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
}

.yael-commissions-root h1.yael-title {
  text-align: center;
  color: var(--yael-official-color);
  margin: 8px 0 10px;
  font-size: 1.4rem;
  font-weight: 700;
}

.yael-commissions-root h1.yael-title::after {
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

.yael-commissions-root .yael-date-range {
  text-align: center;
  margin: 8px 0;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.yael-commissions-root .yael-excel-import {
  text-align: center;
  margin: 8px 0 12px;
}

.yael-commissions-root .yael-excel-import input[type="file"] {
  max-width: 320px;
}

.yael-commissions-root .yael-hint-text {
  margin-top: 6px;
  font-size: 0.78rem;
  color: #5d6d7e;
}

.yael-commissions-root #yaelCollectionsTable {
  width: 55%;
  margin: 8mm auto 6mm;
  border-collapse: collapse;
  background: var(--yael-table-bg);
  border-radius: 6px;
  overflow: hidden;
  table-layout: fixed;
}

.yael-commissions-root #yaelCollectionsTable th,
.yael-commissions-root #yaelCollectionsTable td {
  border: 1px solid var(--yael-border-subtle);
  padding: 4px 6px;
  font-size: 0.85rem;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.yael-commissions-root #yaelCollectionsTable th:nth-child(2),
.yael-commissions-root #yaelCollectionsTable td:nth-child(2),
.yael-commissions-root #yaelCollectionsTable th:nth-child(3),
.yael-commissions-root #yaelCollectionsTable td:nth-child(3) {
  text-align: right;
}

.yael-commissions-root #yaelCollectionsTable th:nth-child(2),
.yael-commissions-root #yaelCollectionsTable td:nth-child(2) {
  width: 54%;
}

.yael-commissions-root #yaelCollectionsTable th:nth-child(3),
.yael-commissions-root #yaelCollectionsTable td:nth-child(3) {
  width: 34%;
  white-space: nowrap;
}

.yael-commissions-root #yaelCollectionsTable th:first-child,
.yael-commissions-root #yaelCollectionsTable td:first-child {
  width: 44px;
  text-align: center;
  white-space: nowrap;
  padding: 2px;
}

.yael-commissions-root #yaelCollectionsTable input {
  width: 100%;
  box-sizing: border-box;
  text-align: right;
  font-variant-numeric: tabular-nums;
  border: 1px solid #cfd8dc;
  border-radius: 4px;
  padding: 4px 6px;
  background: #fff;
}

.yael-commissions-root .yael-icon-btn {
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

.yael-commissions-root .yael-icon-btn.minus-btn { background: #d32f2f; }
.yael-commissions-root .yael-icon-btn.plus-btn { background: #2e7d32; }

.yael-commissions-root .yael-row-actions {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 2px;
}

.yael-commissions-root .yael-actions-export {
  text-align: center;
  margin: 8px 0;
  display: flex;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}

.yael-commissions-root .yael-doc-btn {
  background: var(--yael-btn-dark);
  color: #fff;
  border: none;
  border-radius: 14px;
  padding: 5px 8px;
  cursor: pointer;
  font-size: 0.72rem;
  white-space: nowrap;
}

.yael-commissions-root .yael-summary-box {
  width: 55%;
  margin: 10px auto;
  padding: 10px;
  border: 1px solid var(--yael-border-subtle);
  background: var(--yael-summary-bg);
  border-radius: 6px;
  font-size: 0.8rem;
}

.yael-commissions-root .yael-summary-box table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.yael-commissions-root .yael-summary-box td:last-child {
  text-align: right;
  font-variant-numeric: tabular-nums;
  width: 40%;
}

.yael-commissions-root .yael-summary-box td:first-child { width: 60%; }

.yael-commissions-root .yael-summary-box td {
  padding: 4px 2px;
  border-bottom: 1px solid var(--yael-border-subtle);
}

.yael-commissions-root .yael-summary-box .total-row td {
  background: #eaf6fb;
  font-weight: 700;
  border-top: 2px solid var(--yael-accent-color);
  border-bottom: 2px solid var(--yael-accent-color);
  padding: 4px 2px;
  line-height: 1.2;
  height: 28px;
  box-sizing: border-box;
}

.yael-commissions-root .yael-invoice-note {
  margin-top: 6px;
  font-size: 0.72rem;
  color: #c62828;
  text-align: right;
}

.yael-commissions-root .yael-optional-payment-toggle {
  width: 55%;
  margin: 6px auto 0;
  font-size: 0.8rem;
  text-align: right;
}

.yael-commissions-root .yael-optional-payment-toggle label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.yael-commissions-root .yael-optional-payment-box {
  border: 1px solid #d7e8d2;
  background: #fbfdf9;
  padding: 0;
  overflow: hidden;
}

.yael-commissions-root .yael-optional-payment-box.hidden { display: none; }

.yael-commissions-root .yael-optional-payment-box td { padding: 3px 8px; }

.yael-commissions-root .yael-optional-payment-box .total-row td {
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

.yael-commissions-root .yael-optional-payment-box input {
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

.yael-commissions-root .yael-currency-field {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.yael-commissions-root .yael-currency-field input[type="text"] {
  flex: 1 1 0;
  min-width: 0;
}

.yael-commissions-root .yael-payment-date-field {
  text-align: right;
  direction: rtl;
  min-width: 120px;
  flex: 0 0 120px;
}

.yael-commissions-root .yael-payment-date-field input {
  text-align: right;
  border: none;
  outline: none;
  background: transparent;
  box-shadow: none;
  appearance: none;
  padding: 0;
  height: 26px;
}

.yael-commissions-root .yael-signature-block {
  position: absolute;
  bottom: 4mm;
  left: 50%;
  transform: translateX(-50%);
  text-align: center;
  font-size: 0.75rem;
  page-break-inside: avoid;
  width: max-content;
}

.yael-commissions-root .yael-side-panel h3 {
  margin: 0 0 8px;
  font-size: 0.95rem;
  color: var(--yael-official-color);
}

.yael-commissions-root .yael-side-panel table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.78rem;
}

.yael-commissions-root .yael-side-panel th,
.yael-commissions-root .yael-side-panel td {
  border: 1px solid var(--yael-border-subtle);
  padding: 4px 6px;
  text-align: right;
}

.yael-commissions-root .yael-history-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}

.yael-commissions-root .yael-history-list button {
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
  .yael-commissions-root,
  .yael-commissions-root .yael-document-container,
  .yael-commissions-root .yael-document-container * {
    visibility: visible !important;
  }
  .yael-commissions-root {
    position: absolute;
    inset: 0;
    margin: 0;
    padding: 0;
    background: #fff;
  }
  .yael-commissions-root .yael-toolbar,
  .yael-commissions-root .yael-side-panel,
  .yael-commissions-root .yael-no-print,
  .yael-commissions-root #yaelMonthSelector,
  .yael-commissions-root .yael-actions-export,
  .yael-commissions-root .yael-excel-import,
  .yael-commissions-root .yael-optional-payment-toggle,
  .yael-commissions-root .ds-fin-backbar {
    display: none !important;
  }
  .yael-commissions-root .yael-document-container {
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
  .yael-commissions-root #yaelCollectionsTable th:first-child,
  .yael-commissions-root #yaelCollectionsTable td:first-child { display: none; }
  .yael-commissions-root #yaelCollectionsTable,
  .yael-commissions-root .yael-summary-box,
  .yael-commissions-root .yael-optional-payment-box {
    width: 70%;
  }
  .yael-commissions-root #yaelCollectionsTable tr {
    page-break-inside: avoid;
  }
  .yael-commissions-root .yael-signature-block {
    position: relative;
    left: auto;
    bottom: auto;
    transform: none;
    margin: 24mm auto 0;
  }
  .yael-commissions-root .yael-manual-date input {
    border: none;
    padding: 0;
    font-size: 0.8rem;
  }
}
`;
