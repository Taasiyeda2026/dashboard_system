# commission-final-pdf

Native vector A4 PDF for Yael / Israa commission certificates.

## Mechanism

Uses the same Hebrew technique as `finance-transaction-accounts`:

1. Embed Alef Regular/Bold via pdf-lib + fontkit
2. Draw live selectable text with `drawLogicalRight` (glyph-by-glyph RTL, Latin/number runs LTR)
3. Draw table rules and frames as vector lines/rects
4. Embed logo and signature as PNG/JPEG images only

No screenshot, canvas, html2canvas, or full-page JPEG rasterization.

## Request body

```json
{
  "certificate": {
    "kind": "yael|israa",
    "title": "...",
    "orgLines": ["...", "..."],
    "documentDateLabel": "DD/MM/YYYY",
    "dateRangeLabel": "...",
    "rows": [{ "clientName": "...", "amountLabel": "..." }],
    "summary": [{ "label": "...", "value": "...", "emphasize": false }],
    "signatureLabel": "...",
    "signatureImageDataUrl": "data:image/png;base64,...",
    "logoDataUrl": "data:image/png;base64,..."
  }
}
```

## Auth

JWT required. Caller needs one of:

- `approve_proposals_agreements`
- `view_finance_yael_commissions`
- `view_finance_israa_commissions`

## Response

```json
{ "ok": true, "pdfBase64": "...", "bytes": 12345, "mode": "pdf-lib-native" }
```
