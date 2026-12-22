# Activity operations, 22 December 2026

| Operation | Entry and authority | Checks before committing |
| --- | --- | --- |
| Direct creation | Admin creation or delegated submit_activity_request | Active identity, 2027 field allowlist, language, school, funding, submission key |
| Proposal conversion | Proposal drawer and existing linked converter | Proposal permission, domain, status, snapshot, catalog, group count, sequence and item locks |
| Direct editing | Existing direct write receipt and shared apply_activity | Original values, pending overlap, effective date and time delta, evidence, purchase, closed months and schedule |
| Scheduling | Manual preview and commit or delegated approval | Official numbered slots, eligibility, travel and availability, revision and preview hash |
| Deletion request | submit_activity_request for active 1500, 5000, 6000 or admin | Reason, row lock, season, status and unique pending request |
| Decision and deletion | Existing review and archive RPCs | Admin permission, pending status, source row, reason, impact and audit trail |

The older delegated workflow in #3008 left pending conversions. #3033 switched these users to direct writes and treated identical submissions as duplicates. A matching pending conversion is now locked and marked already applied only after a successful linked write. A different actor, payload or proposal cannot consume that request. For unlinked workshops the operator chooses an active catalog entry. The quote remains unchanged.

The numbered guard from #3032 and the attendance identity comparison from #3034 operate on effective intervals. A change to series defaults previously changed inherited historical times. Direct editors retain previous clocks for unchanged past dates in Jerusalem. Explicit clocks remain authoritative. Changed dates still pass the evidence checks. Invalid legacy ordering, overlaps and new availability violations remain blocking.

The manual form uses one date validation pass. One explicit decision acknowledges the displayed warning set. A changed preview invalidates that decision. Reason entry remains once per decision when the server requires it for audit, including replacements and management approval. Display grouping does not alter evidence or the acknowledgement payload.

Acceptance uses isolated Chromium, disposable PostgreSQL, and transaction-scoped checks against the production schema. Synthetic workshop choices test linkage only. The operator must choose the actual workshop. No existing quote, activity or queue entry should be committed by verification.
