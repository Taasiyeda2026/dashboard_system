---
name: Gefen tender data safety
description: Product rules for preserving tender answers, official forms, and source documents.
---

Before changing STEM criteria, inspect the existing live structure and validate the official source. Do not invent official wording, criteria, quotas, or missing answers; do not copy another program's answers to fill a missing structure.

**Why:** The user explicitly required preservation of the existing tender information and separation of filled answers from verified compliance.

**How to apply:** Use the existing system and Supabase data. When an official source cannot be verified, label that particular mapping or form as unverified and continue all independent development and deployment. Do not block the entire upgrade, request another SharePoint login, or require uploads merely to verify missing official documents.

**Why:** The user explicitly instructed that missing document verification must be deferred rather than stopping the upgrade.

Existing tender documents live in SharePoint. Unlinking an attachment must not delete its source file. Filling an official Excel template must preserve its original structure and requires verified mapping.

**Why:** The user explicitly prohibited deleting source documents or presenting unverified data exports as official submission-ready forms.

**How to apply:** Keep draft data packages clearly labeled and fail explicitly on unverified templates or mappings.
