# Commission final PDF (pdf-lib)

Authenticated Edge Function that renders a finance commission certificate
(Yael / Israa) to a real A4 `%PDF-` using in-process **pdf-lib + Alef fonts +
bidi-js** — the same Hebrew PDF approach as payroll attendance / finance
invoice PDFs. **No Browserless / Chromium dependency.**

The client supplies a structured `certificate` payload (rows, summary labels,
optional signature image data URL). On-screen HTML print templates are unchanged
and remain for browser print only. This function does **not** change
`proposal-final-pdf` (which still uses Browserless).

Required:

- Alef font files are fetched from the public GitHub `main` tree
  (`frontend/assets/fonts/Alef-*.ttf`).
- Logo is fetched from `frontend/assets/invitations/logos/taasiyeda-logo.png`.

`SUPABASE_URL` and `SUPABASE_ANON_KEY` are supplied by Supabase. Deploy with:

```bash
supabase functions deploy commission-final-pdf
```

On failure the function returns an error and does not upload or sign anything;
the client must keep the document unsigned / not ready-to-send and allow retry.
Failed generate rows stay at `sharepoint_status=failed`; the next generate
allocates a new version and does not reuse the failed filename.

PDFs are uploaded to SharePoint only (never Supabase Storage).
