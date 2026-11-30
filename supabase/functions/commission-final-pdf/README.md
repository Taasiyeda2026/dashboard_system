# commission-final-pdf

Native vector A4 PDF for Yael / Israa commission certificates.

## Mechanism

Uses the same Hebrew technique as `finance-transaction-accounts`:

1. Embed Alef Regular/Bold from local base64 assets (no GitHub fetch) via pdf-lib + fontkit
2. Draw live selectable text with `drawLogicalRight` (glyph-by-glyph RTL; Latin/number and `(…)` islands LTR)
3. Draw a centered half-width collections table + matching summary box (vector rules)
4. Name column / summary labels right-aligned; amount columns centered (`drawLogicalCenteredInColumn`)
5. Embed the commission logo (must be a valid PNG — corrupt data URLs hang `embedPng` and trip Edge CPU 546)
6. Place a ~20%-smaller signature with geometric padding compensation (≤3 mm above the line; no pngjs)

Shared implementation: `supabase/functions/_shared/commission-native-pdf.ts` (also used by `commission-pdf-hebrew-repair`).
Fonts/logo fallbacks: `supabase/functions/_shared/commission-pdf-embedded-assets.ts`.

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
