-- Keep the existing admin policy and private bucket unchanged.
-- Explicit staff permission grants are administered separately in public.users.
create policy makers_lab_catalog_staff_read
  on storage.objects for select to authenticated
  using (
    bucket_id = 'makers-lab-catalog'
    and name = 'catalog.html'
    and (select public.app_has_permission('view_operations_management'))
    and (select public.app_has_permission('view_catalog'))
    and (select public.app_has_permission('view_makers_lab_catalog'))
  );
