# Commission final PDF (Chromium)

Authenticated Edge Function that renders a finance commission certificate
(Yael / Israa) to a real A4 `%PDF-` using the same Browserless Chromium `/pdf`
engine as `proposal-final-pdf`.

The client supplies the already-built **commission** HTML (existing template,
styles, logo, and signature image). This function does **not** use the proposal
document template — only the Chromium print engine is reused.

Required secrets (shared with proposal PDF):

- `BROWSERLESS_URL`
- `BROWSERLESS_TOKEN`
- `DASHBOARD_PUBLIC_BASE_URL` — deployed dashboard base URL, ending in `/`

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are supplied
by Supabase. Deploy with `supabase functions deploy commission-final-pdf`.

On failure the function returns an error and does not upload or sign anything;
the client must keep the document unsigned / not ready-to-send and allow retry.
