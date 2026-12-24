-- Private storage for the self-contained MAKERS LAB workshop catalog.
-- The source HTML must never be committed to this public repository.
-- Read access: active dashboard administrators only. There are deliberately no
-- insert/update/delete policies, so the file can only be replaced server-side.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('makers-lab-catalog', 'makers-lab-catalog', false, 20971520, array['text/html']::text[])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists makers_lab_catalog_admin_read on storage.objects;
create policy makers_lab_catalog_admin_read
  on storage.objects for select to authenticated
  using (
    bucket_id = 'makers-lab-catalog'
    and (select public.app_current_role()) = 'admin'
  );
