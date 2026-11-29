# Commission SharePoint PDF upload

Uploads Yael / Israa commission certificate PDFs to:

`Site9 / Shared Documents / עידן - טוני / עמלות - תשפז`

Uses the same Microsoft Graph app credentials as transaction accounts
(`MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`).

PDFs are stored only in SharePoint. Filenames must match
`YAEL|ESRAA-MMMYYYY-N.pdf` with `conflictBehavior=fail` on create.
Signed updates replace the existing item content (SharePoint keeps version history).

Deploy: `supabase functions deploy commission-sharepoint`
