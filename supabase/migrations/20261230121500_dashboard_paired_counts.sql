-- Each pair is read in one snapshot, under the caller's existing grants and RLS.
create or replace function public.dashboard_proposal_tab_counts()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('total', count(*), 'sent', count(*) filter (where status = 'sent'))
  from public.proposals_agreements_directory_view
  where archived_at is null;
$$;

create or replace function public.dashboard_inbox_counts()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'tasks', (select count(*) from public.dashboard_notification_tasks where closed_at is null),
    'unread', (select count(*) from public.dashboard_notifications where read_at is null)
  );
$$;

revoke all on function public.dashboard_proposal_tab_counts(), public.dashboard_inbox_counts() from public, anon;
grant execute on function public.dashboard_proposal_tab_counts(), public.dashboard_inbox_counts() to authenticated;
