# commission-final-pdf

Server fallback that turns commission certificate HTML into an Acrobat-safe
**image-only** A4 PDF (same structure as proposal final PDFs).

## Mechanism

1. Browserless Chromium **screenshot** (JPEG, A4 viewport × 2 DPR)
2. Assemble JPEG page(s) into `%PDF-1.4` with `/Subtype /Image` XObjects

This avoids Chromium text PDFs that embed Hebrew with encodings Adobe Acrobat
shows reversed. Primary generate/sign in the dashboard uses the shared client
rasterizer `frontend/src/screens/shared/html-raster-pdf.js` (SVG foreignObject →
canvas JPEG → same PDF assembler).

## Auth

JWT required. Caller needs one of:

- `approve_proposals_agreements`
- `view_finance_yael_commissions`
- `view_finance_israa_commissions`

## Secrets

- `BROWSERLESS_URL`
- `BROWSERLESS_TOKEN`
- optional `DASHBOARD_PUBLIC_BASE_URL`
