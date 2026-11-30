# Commission final PDF (Chromium / Browserless)

Authenticated Edge Function that renders a finance commission certificate
(Yael / Israa) to a real A4 `%PDF-` using the same Browserless Chromium `/pdf`
engine as `proposal-final-pdf`.

The client supplies the already-built **commission** HTML (existing template,
styles, logo, and signature image). CSS `dir=rtl` handles Hebrew correctly —
no manual string reversal. This function does **not** use the proposal
document template — only the Chromium print engine is reused.

Required secrets (shared with proposal PDF) — set in Supabase Edge Function Secrets:

- `BROWSERLESS_URL` — Browserless base URL only (no `/pdf` path). Required.
- `BROWSERLESS_TOKEN` — Browserless access token. Required.
- `DASHBOARD_PUBLIC_BASE_URL` — deployed dashboard base URL, ending in `/`

The function validates these before calling Chromium. Missing values return
`browserless_not_configured:...` (HTTP 503) instead of a generic 500.

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are supplied
by Supabase. Deploy with `supabase functions deploy commission-final-pdf`.

On failure the function returns an error and does not upload or sign anything;
the client must keep the document unsigned / not ready-to-send and allow retry.
Failed generate rows stay at `sharepoint_status=failed`; the next generate
allocates a new version and does not reuse the failed filename.

PDFs are uploaded to SharePoint only (never Supabase Storage).
