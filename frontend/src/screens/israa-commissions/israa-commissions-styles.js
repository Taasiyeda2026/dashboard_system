/** Scoped CSS for Israa commission document + dashboard workspace chrome. */
export const ISRAA_COMMISSION_STYLES = `
.israa-commissions-root {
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

.israa-commissions-root .ds-commission-toolbar {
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

.israa-commissions-root .ds-commission-toolbar .ds-fin-att-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.78rem;
  color: var(--ds-text-muted, #64748b);
}

.israa-commissions-root .ds-commission-toolbar .ds-input {
  min-width: 160px;
}

.israa-commissions-root .ds-commission-generate-btn {
  background: #08758d;
  border-color: #08758d;
  color: #fff;
  box-shadow: 0 4px 10px rgba(8, 117, 141, 0.22);
}

.israa-commissions-root .ds-commission-generate-btn:hover:not(:disabled) {
  background: #075c70;
  border-color: #075c70;
  color: #fff;
}

.israa-commissions-root .ds-commission-generate-btn:active:not(:disabled) {
  background: #064d5d;
  border-color: #064d5d;
  box-shadow: none;
}

.israa-commissions-root .commission-waiting-hint {
  align-self: center;
  font-size: 0.82rem;
  color: var(--ds-text-muted, #64748b);
  font-weight: 500;
}

.israa-commissions-root .israa-status {
  flex: 1 1 180px;
  min-width: 140px;
  font-size: 0.82rem;
  color: #5d6d7e;
  align-self: center;
  text-align: start;
}

.israa-commissions-root .israa-status.is-error {
  color: #c62828;
  font-weight: 600;
}

.israa-commissions-root .israa-side-panel {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid var(--ds-border, #d7e0e7);
  border-radius: 12px;
  background: var(--ds-surface, #fff);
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

.israa-commissions-root .israa-workspace-doc {
  overflow: auto;
  padding: 4px 0 16px;
}

.israa-commissions-root .israa-document-container {
  width: 210mm;
  min-height: 297mm;
  margin: 8mm auto;
  padding: 12mm;
  background: var(--yael-box-bg);
  border: 1px solid #000;
  box-sizing: border-box;
  position: relative;
  border-radius: 0;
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
  font: inherit;
  color: inherit;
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
  margin: 8px 0 10px;
  font-size: 0.95rem;
}

.israa-commissions-root .israa-date-range__ltr {
  direction: ltr;
  unicode-bidi: isolate;
  display: inline-block;
}

.israa-commissions-root .ds-commission-table-tools {
  width: 85%;
  margin: 0 auto 8px;
  display: flex;
  justify-content: flex-start;
}

.israa-commissions-root .ds-commission-table-tools .ds-btn {
  gap: 6px;
}

.israa-commissions-root .israa-hint-text {
  margin-top: 6px;
  font-size: 0.78rem;
  color: #5d6d7e;
}

.israa-commissions-root #israaCollectionsTable {
  width: 85%;
  margin: 0 auto 6mm;
  border-collapse: collapse;
  background: #fff;
  border-radius: 6px;
  overflow: hidden;
  table-layout: fixed;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.israa-commissions-root #israaCollectionsTable th,
.israa-commissions-root #israaCollectionsTable td {
  border: 1px solid var(--yael-border-subtle);
  padding: 6px 8px;
  font-size: 0.85rem;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  vertical-align: middle;
  text-align: right;
}

.israa-commissions-root #israaCollectionsTable th {
  background: #d7eef8;
  color: var(--yael-official-color);
  font-weight: 700;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.israa-commissions-root #israaCollectionsTable .commission-actions-col {
  width: 36px;
  text-align: center;
  padding: 2px;
}

.israa-commissions-root #israaCollectionsTable .commission-col-client {
  width: 70%;
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: normal;
}

.israa-commissions-root #israaCollectionsTable .commission-col-amount {
  width: 30%;
  white-space: nowrap;
}

.israa-commissions-root #israaCollectionsTable tbody td {
  background: #f8fcfe;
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
  min-height: 30px;
  font-size: 0.85rem;
}

.israa-commissions-root .israa-icon-btn {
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

.israa-commissions-root .israa-icon-btn.minus-btn { background: #d32f2f; }

.israa-commissions-root .israa-row-actions {
  display: flex;
  justify-content: center;
  align-items: center;
}

.israa-commissions-root .israa-summary-box {
  width: 85%;
  margin: 10px auto;
  padding: 10px 12px;
  border: 1px solid var(--yael-border-subtle);
  background: var(--yael-summary-bg);
  border-radius: 6px;
  font-size: 0.85rem;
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
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.israa-commissions-root .israa-signature-block {
  margin-top: auto;
  padding-top: 16mm;
  text-align: center;
  page-break-inside: avoid;
  break-inside: avoid;
}

.israa-commissions-root .israa-signature-line {
  width: 170px;
  margin: 0 auto 6px;
  border-top: 1.5px solid #000;
}

.israa-commissions-root .israa-signature-label {
  font-weight: 600;
  font-size: 0.8rem;
}

.israa-commissions-root .israa-file-input-hidden {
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
  @page { size: A4 portrait; margin: 0; }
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
  .israa-commissions-root .ds-commission-toolbar,
  .israa-commissions-root .israa-side-panel,
  .israa-commissions-root .israa-no-print,
  .israa-commissions-root .ds-fin-backbar,
  .israa-commissions-root .commission-actions-col {
    display: none !important;
  }
  .israa-commissions-root .israa-document-container {
    margin: 0 auto;
    width: 210mm;
    min-height: 297mm;
    height: auto;
    padding: 12mm;
    overflow: visible;
    border-radius: 0;
    border: 1px solid #000;
    box-sizing: border-box;
  }
  .israa-commissions-root h1.israa-title {
    font-size: 20pt;
    margin: 10px 0 12px;
  }
  .israa-commissions-root .israa-date-range {
    font-size: 11pt;
  }
  .israa-commissions-root .israa-date-range__ltr {
    direction: ltr !important;
    unicode-bidi: isolate;
  }
  .israa-commissions-root #israaCollectionsTable,
  .israa-commissions-root .israa-summary-box {
    width: 85%;
  }
  .israa-commissions-root #israaCollectionsTable thead { display: table-header-group; }
  .israa-commissions-root #israaCollectionsTable th {
    font-size: 11pt;
    font-weight: 700;
    padding: 7px 8px;
    background: #d7eef8 !important;
  }
  .israa-commissions-root #israaCollectionsTable td {
    font-size: 11pt;
    padding: 7px 8px;
    background: #fff;
  }
  .israa-commissions-root #israaCollectionsTable .commission-col-client {
    width: 70% !important;
    overflow-wrap: anywhere;
    word-break: break-word;
    white-space: normal;
  }
  .israa-commissions-root #israaCollectionsTable .commission-col-amount {
    width: 30% !important;
    white-space: nowrap;
  }
  .israa-commissions-root .israa-summary-box {
    font-size: 11pt;
    padding: 10px 12px;
  }
  .israa-commissions-root .israa-summary-box .total-row td {
    font-size: 13pt;
    font-weight: 700;
    padding: 8px 4px;
    height: auto;
  }
  .israa-commissions-root #israaCollectionsTable tr,
  .israa-commissions-root .israa-summary-box,
  .israa-commissions-root .israa-signature-block {
    page-break-inside: avoid;
  }
  .israa-commissions-root .israa-signature-block {
    position: relative;
    margin: 16mm auto 4mm;
    padding-top: 0;
  }
  .israa-commissions-root .israa-signature-line {
    width: 180px;
  }
  .israa-commissions-root .israa-signature-label {
    font-size: 10pt;
  }
  .israa-commissions-root .israa-manual-date input,
  .israa-commissions-root #israaCollectionsTable input {
    border: none !important;
    background: transparent !important;
    box-shadow: none !important;
    padding: 0 !important;
  }
}
`;
