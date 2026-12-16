-- Independent group operations; legacy batch RPCs retained for old clients during rollout.
create function public.submit_activity_idea_group(p_activity_row_id text, p_idea_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.activities; s public.activity_idea_settings; i record; has_topic boolean;
  incomplete integer[] := '{}'; ids uuid[] := '{}'; groups integer[] := '{}'; resubmit boolean := false;
  ev bigint; actor text := public.activity_idea_actor_name(); v integer;
begin
  select * into a from public.activities where row_id = p_activity_row_id and activity_season = 'school_2027';
  if not found then raise exception 'activity_ideas_not_found'; end if;
  select * into s from public.activity_idea_settings where activity_id = a.id for update;
  if not found or not s.is_required or not public.activity_idea_assigned(a.id) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.activity_idea_approver_ids(a.id)) then raise exception 'activity_ideas_approver_required'; end if;
  has_topic := array_length(public.activity_idea_topics(a.id), 1) > 0;
  for i in
    select x.* from public.activity_ideas x
    where x.activity_id = a.id and x.id = p_idea_id and x.status in ('draft', 'needs_fix', 'rejected')
      and (x.version_no = 0 or x.payload is distinct from
           (select vv.payload from public.activity_idea_versions vv where vv.idea_id = x.id and vv.version_no = x.version_no))
    order by x.group_no for update
  loop
    if array_length(public.activity_idea_missing(s.template_key, i.payload, has_topic), 1) > 0 then
      incomplete := array_append(incomplete, i.group_no);
    end if;
    ids := array_append(ids, i.id); groups := array_append(groups, i.group_no);
  end loop;
  if array_length(ids, 1) is null then raise exception 'activity_ideas_nothing_to_submit'; end if;
  if array_length(incomplete, 1) > 0 then
    raise exception 'activity_ideas_incomplete:%', array_to_string(incomplete, ',');
  end if;
  for i in select * from public.activity_ideas where id = any(ids) order by group_no loop
    v := i.version_no + 1;
    if v > 1 then resubmit := true; end if;
    insert into public.activity_idea_versions(idea_id, version_no, payload, submitted_by_name)
      values (i.id, v, i.payload, actor);
    update public.activity_ideas set version_no = v, status = 'submitted', updated_at = now() where id = i.id;
    perform activity_workflow.idea_log(a.id, i.id, case when v > 1 then 'resubmitted' else 'submitted' end,
      jsonb_build_object('version_no', v, 'group_no', i.group_no));
  end loop;
  insert into public.activity_idea_events(activity_id, kind, summary, actor_name)
    values (a.id, case when resubmit then 'resubmitted' else 'submitted' end,
            jsonb_build_object('count', array_length(ids, 1), 'groups', to_jsonb(groups)), actor)
    returning id into ev;
  insert into public.activity_idea_mail_queue(event_id, recipient_user_id)
    select ev, x from public.activity_idea_approver_ids(a.id) x on conflict do nothing;
  return jsonb_build_object('submitted', array_length(ids, 1), 'event_id', ev);
end $$;

create function public.release_activity_idea_group(p_activity_row_id text, p_idea_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.activities; s public.activity_idea_settings; missing integer[]; ev bigint; n integer; summary jsonb; r record;
  actor text := public.activity_idea_actor_name();
begin
  select * into a from public.activities where row_id = p_activity_row_id and activity_season = 'school_2027';
  if not found then raise exception 'activity_ideas_not_found'; end if;
  select * into s from public.activity_idea_settings where activity_id = a.id for update;
  if not found or not s.is_required or not public.activity_idea_reviewer(a.id) or public.activity_idea_assigned(a.id)
     or public.activity_idea_involved(a.id, public.app_current_user_id()) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  select array_agg(i.group_no order by i.group_no) into missing
    from public.activity_ideas i
    left join public.activity_idea_decisions d on d.idea_id = i.id and d.version_no = i.version_no and d.released_at is null
    where i.activity_id = a.id and i.id = p_idea_id and i.status = 'submitted' and d.id is null;
  if missing is not null then raise exception 'activity_ideas_decisions_missing:%', array_to_string(missing, ','); end if;
  select jsonb_agg(jsonb_build_object('group_no', i.group_no, 'name', i.payload->>'name',
      'decision', d.decision, 'reason', d.reason) order by i.group_no), count(*)
    into summary, n
    from public.activity_ideas i
    join public.activity_idea_decisions d on d.idea_id = i.id and d.version_no = i.version_no and d.released_at is null
    where i.activity_id = a.id and i.id = p_idea_id and i.status = 'submitted';
  if n = 0 then raise exception 'activity_ideas_nothing_to_release'; end if;
  for r in select i.id, d.decision from public.activity_ideas i
    join public.activity_idea_decisions d on d.idea_id = i.id and d.version_no = i.version_no and d.released_at is null
    where i.activity_id = a.id and i.id = p_idea_id and i.status = 'submitted' for update of i loop
    update public.activity_idea_decisions set released_at = now()
      where idea_id = r.id and version_no = (select version_no from public.activity_ideas where id = r.id);
    update public.activity_ideas set status = r.decision, updated_at = now() where id = r.id;
  end loop;
  perform activity_workflow.idea_log(a.id, p_idea_id, 'decisions_released', jsonb_build_object('count', n));
  insert into public.activity_idea_events(activity_id, kind, summary, actor_name)
    values (a.id, 'decisions_sent', jsonb_build_object('count', n, 'items', summary), actor) returning id into ev;
  insert into public.activity_idea_mail_queue(event_id, recipient_user_id)
    select ev, u.user_id from public.users u
    where u.is_active and u.role = 'instructor'
      and (a.emp_id::text = any(array[u.user_id, nullif(u.emp_id, '')])
           or a.emp_id_2::text = any(array[u.user_id, nullif(u.emp_id, '')]))
    on conflict do nothing;
  return jsonb_build_object('released', n, 'event_id', ev);
end $$;

revoke all on function public.submit_activity_idea_group(text,uuid), public.release_activity_idea_group(text,uuid) from public, anon;
grant execute on function public.submit_activity_idea_group(text,uuid), public.release_activity_idea_group(text,uuid) to authenticated;
