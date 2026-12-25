-- From December 2026 the monthly attendance PDF reaches the employee only after
-- the admin sends the month to payroll. The PDF sent then includes one line with
-- the approved course bonuses total. Signing still stores the PDF in SharePoint.

alter table public.payroll_attendance_dispatches
  add column if not exists summary_requested_at timestamptz,
  add column if not exists summary_attempts integer not null default 0,
  add column if not exists summary_mailed_at timestamptz,
  add column if not exists summary_pdf_sharepoint_url text,
  add column if not exists summary_error text;

create or replace function public.av2_request_payroll_summary(p_dispatch_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret text;
  v_row public.payroll_attendance_dispatches%rowtype;
begin
  select * into v_row from public.payroll_attendance_dispatches where id = p_dispatch_id;
  if not found or v_row.month_key < '2026-12' or v_row.summary_mailed_at is not null then
    return;
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets where name = 'av2_trigger_secret';
  if v_secret is null then
    raise warning 'av2_trigger_secret missing from Vault — payroll summary not requested for % %', v_row.employee_id, v_row.month_key;
    return;
  end if;

  update public.payroll_attendance_dispatches
  set summary_attempts = summary_attempts + 1,
      summary_requested_at = now()
  where id = p_dispatch_id;

  perform net.http_post(
    url := 'https://szinlhjuwyiyszdpsdop.supabase.co/functions/v1/payroll-attendance-pdf-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer sb_publishable_k0IbDJlgPA9KTVuDWrCyFw_Zsa5kZIM',
      'x-av2-trigger-secret', v_secret
    ),
    body := jsonb_build_object(
      'employeeId', v_row.employee_id,
      'monthKey', v_row.month_key,
      'dispatchId', v_row.id,
      'mode', 'payroll_summary',
      'retry', true
    )
  );
end
$$;

revoke all on function public.av2_request_payroll_summary(uuid) from public, anon, authenticated;
grant execute on function public.av2_request_payroll_summary(uuid) to service_role;

create or replace function public.av2_payroll_summary_on_dispatch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Mail delivery must never block or roll back the payroll dispatch itself.
  begin
    perform public.av2_request_payroll_summary(new.id);
  exception when others then
    raise warning 'payroll summary request failed for % %: %', new.employee_id, new.month_key, sqlerrm;
  end;
  return new;
end
$$;

revoke all on function public.av2_payroll_summary_on_dispatch() from public, anon, authenticated;

drop trigger if exists av2_payroll_summary_on_dispatch on public.payroll_attendance_dispatches;
create trigger av2_payroll_summary_on_dispatch
after insert on public.payroll_attendance_dispatches
for each row execute function public.av2_payroll_summary_on_dispatch();

create or replace function public.store_payroll_summary_result(
  p_dispatch_id uuid,
  p_mailed_at timestamptz,
  p_pdf_sharepoint_url text,
  p_error text
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.payroll_attendance_dispatches
  set summary_mailed_at = coalesce(summary_mailed_at, p_mailed_at),
      summary_pdf_sharepoint_url = coalesce(nullif(btrim(p_pdf_sharepoint_url), ''), summary_pdf_sharepoint_url),
      summary_error = case when p_mailed_at is null then left(p_error, 200) else null end
  where id = p_dispatch_id;
$$;

revoke all on function public.store_payroll_summary_result(uuid, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.store_payroll_summary_result(uuid, timestamptz, text, text) to service_role;

-- Manual or scheduled recovery for summaries that were not mailed. Not scheduled here.
create or replace function public.av2_retry_payroll_summaries()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select d.id
    from public.payroll_attendance_dispatches d
    where d.month_key >= '2026-12'
      and d.summary_mailed_at is null
      and d.summary_attempts < 5
      and (d.summary_requested_at is null or d.summary_requested_at < now() - interval '30 minutes')
    order by d.dispatched_at
    limit 50
  loop
    begin
      perform public.av2_request_payroll_summary(r.id);
      n := n + 1;
    exception when others then
      raise warning 'payroll summary retry failed for %: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end
$$;

revoke all on function public.av2_retry_payroll_summaries() from public, anon, authenticated;
grant execute on function public.av2_retry_payroll_summaries() to service_role;
