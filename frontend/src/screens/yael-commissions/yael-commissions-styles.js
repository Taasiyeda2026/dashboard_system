/** Scoped CSS for Yael commission document + dashboard workspace chrome. */
export const YAEL_COMMISSION_STYLES = `
.yael-commissions-root {
  --yael-official-color: #0d364b;
  --yael-accent-color: #00a6c9;
  --yael-text-color: #34495e;
  --yael-border-subtle: #dce4e7;
  --yael-box-bg: #ffffff;
  --yael-table-bg: #e6f3fa;
  --yael-summary-bg: #fdfdfd;
  color: var(--yael-text-color);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
}

.yael-commissions-root .ds-commission-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
  margin: 0 0 12px;
  padding: 12px;
  border: 1px solid var(--ds-border, #d7e0e7);
  border-radius: 12px;
  background: var(--ds-surface, #fff);
  box-shadow: var(--ds-shadow-sm, 0 1px 2px rgba(15, 23, 42, 0.04));
}

.yael-commissions-root .ds-commission-toolbar .ds-fin-att-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.78rem;
  color: var(--ds-text-muted, #64748b);
}

.yael-commissions-root .ds-commission-toolbar .ds-input {
  min-width: 160px;
}

.yael-commissions-root .ds-commission-toolbar .ds-btn {
  margin-inline-start: 0;
}

.yael-commissions-root .ds-commission-generate-btn {
  background: #08758d;
  border-color: #08758d;
  color: #fff;
  box-shadow: 0 4px 10px rgba(8, 117, 141, 0.22);
}

.yael-commissions-root .ds-commission-generate-btn:hover:not(:disabled) {
  background: #075c70;
  border-color: #075c70;
  color: #fff;
}

.yael-commissions-root .ds-commission-generate-btn:active:not(:disabled) {
  background: #064d5d;
  border-color: #064d5d;
  box-shadow: none;
}

.yael-commissions-root .commission-waiting-hint {
  align-self: center;
  font-size: 0.82rem;
  color: var(--ds-text-muted, #64748b);
  font-weight: 500;
}

.yael-commissions-root .yael-status {
  flex: 1 1 180px;
  min-width: 140px;
  font-size: 0.82rem;
  color: #5d6d7e;
  align-self: center;
  text-align: start;
}

.yael-commissions-root .yael-status.is-error {
  color: #c62828;
  font-weight: 600;
}

.yael-commissions-root .yael-side-panel {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid var(--ds-border, #d7e0e7);
  border-radius: 12px;
  background: var(--ds-surface, #fff);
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

.yael-commissions-root .yael-workspace-doc {
  overflow: auto;
  padding: 4px 0 16px;
}

.yael-commissions-root .yael-document-container {
  width: 210mm;
  min-height: 297mm;
  margin: 8mm auto;
  padding: 12mm 18mm 28mm;
  background: var(--yael-box-bg);
  border: 2px solid #000;
  box-sizing: border-box;
  position: relative;
  border-radius: 0;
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
  font: inherit;
  color: inherit;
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
  margin: 8px 0 10px;
  font-size: 0.95rem;
}

.yael-commissions-root .yael-date-range__ltr {
  direction: ltr;
  unicode-bidi: isolate;
  display: inline-block;
}

.yael-commissions-root .ds-commission-table-tools {
  width: 78%;
  margin: 0 auto 8px;
  display: flex;
  justify-content: flex-start;
}

.yael-commissions-root .ds-commission-table-tools .ds-btn {
  gap: 6px;
}

.yael-commissions-root .yael-hint-text {
  margin-top: 6px;
  font-size: 0.78rem;
  color: #5d6d7e;
}

.yael-commissions-root #yaelCollectionsTable {
  width: 78%;
  margin: 0 auto 6mm;
  border-collapse: collapse;
  background: var(--yael-table-bg);
  border-radius: 6px;
  overflow: hidden;
  table-layout: fixed;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.yael-commissions-root #yaelCollectionsTable th,
.yael-commissions-root #yaelCollectionsTable td {
  border: 1px solid var(--yael-border-subtle);
  padding: 4px 6px;
  font-size: 0.85rem;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  vertical-align: middle;
  text-align: right;
}

.yael-commissions-root #yaelCollectionsTable th {
  background: #d7eef8;
  color: var(--yael-official-color);
  font-weight: 700;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.yael-commissions-root #yaelCollectionsTable .commission-actions-col {
  width: 36px;
  text-align: center;
  padding: 2px;
}

.yael-commissions-root #yaelCollectionsTable .commission-col-client {
  width: auto;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.yael-commissions-root #yaelCollectionsTable .commission-col-amount {
  width: 132px;
  white-space: nowrap;
}

.yael-commissions-root #yaelCollectionsTable input {
  width: 100%;
  box-sizing: border-box;
  text-align: right;
  font-variant-numeric: tabular-nums;
  border: 1px solid #cfd8dc;
  border-radius: 4px;
  padding: 3px 6px;
  background: #fff;
  min-height: 28px;
  font-size: 0.85rem;
}

.yael-commissions-root .yael-icon-btn {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 0.85rem;
  font-weight: 700;
  line-height: 1;
  color: #fff;
  padding: 0;
}

.yael-commissions-root .yael-icon-btn.minus-btn { background: #d32f2f; }

.yael-commissions-root .yael-row-actions {
  display: flex;
  justify-content: center;
  align-items: center;
}

.yael-commissions-root .yael-summary-box {
  width: 78%;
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
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.yael-commissions-root .yael-invoice-note {
  margin-top: 6px;
  font-size: 0.72rem;
  color: #c62828;
  text-align: right;
}

.yael-commissions-root .yael-optional-payment-toggle {
  width: 78%;
  margin: 6px auto 0;
  font-size: 0.8rem;
  text-align: right;
}

.yael-commissions-root .yael-optional-payment-toggle label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 6px 10px;
  border: 1px solid var(--ds-border, #d7e0e7);
  border-radius: 8px;
  background: var(--ds-surface, #fff);
}

.yael-commissions-root .yael-optional-payment-toggle input[type="checkbox"] {
  width: 16px;
  height: 16px;
  accent-color: var(--ds-accent, #08758d);
  margin: 0;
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
  margin-top: auto;
  padding-top: 18mm;
  text-align: center;
  font-size: 0.75rem;
  page-break-inside: avoid;
}

.yael-commissions-root .yael-file-input-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media print {
  /* Fallback if browser print dialog is used without the isolated window. */
  @page { size: A4 portrait; margin: 0; }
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
  .yael-commissions-root .ds-commission-toolbar,
  .yael-commissions-root .yael-side-panel,
  .yael-commissions-root .yael-no-print,
  .yael-commissions-root .ds-fin-backbar {
    display: none !important;
  }
  .yael-commissions-root .yael-document-container {
    margin: 0 auto;
    width: 210mm;
    min-height: 297mm;
    height: auto;
    overflow: visible;
    border-radius: 0;
  }
  .yael-commissions-root .commission-actions-col { display: none !important; }
  .yael-commissions-root #yaelCollectionsTable,
  .yael-commissions-root .yael-summary-box,
  .yael-commissions-root .yael-optional-payment-box {
    width: 72%;
  }
  .yael-commissions-root #yaelCollectionsTable thead { display: table-header-group; }
  .yael-commissions-root #yaelCollectionsTable tr,
  .yael-commissions-root .yael-summary-box,
  .yael-commissions-root .yael-optional-payment-box,
  .yael-commissions-root .yael-signature-block {
    page-break-inside: avoid;
  }
  .yael-commissions-root .yael-manual-date input,
  .yael-commissions-root #yaelCollectionsTable input,
  .yael-commissions-root .yael-optional-payment-box input {
    border: none !important;
    background: transparent !important;
    box-shadow: none !important;
    padding: 0 !important;
  }
}
`;
