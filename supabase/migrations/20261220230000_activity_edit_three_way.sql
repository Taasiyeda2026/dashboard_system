begin;

-- Use caller visibility for list previews. During review the same comparison
-- runs under the existing RPC's permissions, after locking the requested rows.
create function public.activity_edit_comparisons(p_ids text[])
returns table(request_id text, comparison jsonb)
language plpgsql stable security invoker set search_path='' as $$
declare
  entry record;
  requested jsonb;
  original jsonb;
  current_fields jsonb;
  remaining jsonb;
  applied jsonb;
  conflicts jsonb;
  field text;
  actual jsonb;
  wanted jsonb;
  initial jsonb;
begin
  for entry in
    select r.request_id,r.requested_values,r.original_values,a as activity
    from public.edit_requests r join public.activities a on a.row_id=r.source_row_id
    where r.request_id=any(p_ids) and r.request_type='edit_activity'
      and r.status in ('pending','conflict') and a.activity_season='school_2027'
  loop
    requested:=entry.requested_values::jsonb;
    original:=entry.original_values::jsonb;
    if jsonb_typeof(requested) is distinct from 'object' or requested='{}' then continue; end if;
    current_fields:='{}'; remaining:='{}'; applied:='[]'; conflicts:='{}';
    for field,wanted in select * from jsonb_each(requested) loop
      if field ~ '^meeting_note_([0-9]|[12][0-9]|3[0-4])$' then
        select to_jsonb(m.notes) into actual from public.activity_meetings m
          where m.source_row_id=(entry.activity).row_id and m.meeting_no=((substr(field,14))::int+1)::text;
      elsif field='funding_sources' then
        -- Submission canonicalizes the array in funding_source_id order.
        select coalesce(jsonb_agg(jsonb_build_object('funding_source_id',f.funding_source_id,'amount',f.amount)
          order by f.funding_source_id),'[]') into actual from public.activity_funding_sources f
          where f.activity_id=(entry.activity).id;
      else
        actual:=to_jsonb(entry.activity)->field;
        if actual is null then
          conflicts:=conflicts||jsonb_build_object(field,null);
          continue;
        end if;
      end if;
      current_fields:=current_fields||jsonb_build_object(field,actual);
      initial:=original->field;
      -- Stored snapshots and requests come from the typed submission patch.
      -- Preserve null/empty equivalence without flattening arrays or objects.
      actual:=nullif(nullif(actual,'null'::jsonb),'""'::jsonb);
      initial:=nullif(nullif(initial,'null'::jsonb),'""'::jsonb);
      if actual is not distinct from nullif(nullif(wanted,'null'::jsonb),'""'::jsonb) then
        applied:=applied||jsonb_build_array(field);
      elsif original ? field and actual is not distinct from initial then
        remaining:=remaining||jsonb_build_object(field,wanted);
      else
        conflicts:=conflicts||jsonb_build_object(field,current_fields->field);
      end if;
    end loop;
    request_id:=entry.request_id;
    comparison:=jsonb_build_object('current',current_fields,'applied',applied,'remaining',remaining,'conflicts',conflicts);
    return next;
  end loop;
end $$;
revoke all on function public.activity_edit_comparisons(text[]) from public,anon;
grant execute on function public.activity_edit_comparisons(text[]) to authenticated;

-- Preserve the previous review (including legacy conflict snapshots) before
-- the request's latest reviewer fields are replaced. Never rewrite its inputs.
create table activity_workflow.edit_review_history (
  id bigint generated always as identity primary key,
  request_id text not null,
  previous_review jsonb not null,
  decision text not null,
  reviewer_user_id text not null,
  reviewed_at timestamptz not null default now(),
  review_note text,
  already_applied jsonb,
  written_fields jsonb,
  conflict_values jsonb
);
alter table activity_workflow.edit_review_history enable row level security;
revoke all on activity_workflow.edit_review_history from public,anon,authenticated;

-- Keep creation, deletion, permission checks, transaction locks and the
-- schedule/availability acknowledgement path from #3026 and #3027 intact.
do $migration$
declare
  def text:=pg_get_functiondef('public.review_activity_request(text,text,text,text,jsonb)'::regprocedure);
  start_marker constant text:='        original:=r.original_values::jsonb;';
  end_marker constant text:='        if conflicts<>''{}'' then decision:=''conflict''; end if;';
  closed_guard constant text:='(a.status=''סגור'' and not (';
  status_guard constant text:='and r.status=''conflict'' and decision=''rejected''';
  update_marker constant text:='update public.edit_requests set status=decision';
  decision_guard constant text:='if decision is null or decision not in (''approved'',''rejected'')';
  type_guard constant text:='if r.request_type is null or r.request_type not in';
  first_pos integer:=strpos(def,start_marker);
  last_pos integer:=strpos(def,end_marker);
begin
  if strpos(def,closed_guard)=0 or first_pos=0 or last_pos<=first_pos or strpos(def,status_guard)=0 or strpos(def,update_marker)=0
    or strpos(def,decision_guard)=0 or strpos(def,type_guard)=0 or strpos(def,'current_values jsonb;')=0
    or strpos(def,'validate_reviewed_schedule(a,patch,p_schedule_ack)')=0
  then raise exception 'unexpected_review_activity_definition'; end if;
  def:=overlay(def placing $comparison$
        if patch ? 'funding_sources' then
          perform 1 from public.activity_funding_sources where activity_id=a.id for update;
        end if;
        for key in select k from jsonb_object_keys(patch) k where k ~ '^meeting_note_[0-9]+$' order by k loop
          perform 1 from public.activity_meetings m where m.source_row_id=a.row_id
            and m.meeting_no=((substr(key,14))::int+1)::text for update;
        end loop;
        select c.comparison into strict diff from public.activity_edit_comparisons(array[p_id]) c;
        conflicts:=diff->'conflicts';
        patch:=diff->'remaining';
        if conflicts<>'{}' then
          decision:='conflict';
        elsif patch='{}' then
          decision:='already_applied';
        elsif p_decision='already_applied' then
          -- A stale close button may never turn into permission to write.
          raise exception 'activity_edit_preview_changed';
        end if;
$comparison$ from first_pos for last_pos-first_pos+length(end_marker));
  def:=replace(def,'current_values jsonb;','diff jsonb;');
  def:=replace(def,decision_guard,$decision$if decision='already_applied' then decision:='approved'; end if;
  $decision$||decision_guard);
  def:=replace(def,type_guard,$kind$if p_decision='already_applied' and r.request_type is distinct from 'edit_activity' then
    raise exception 'invalid_decision';
  end if;
  $kind$||type_guard);
  -- Only explicit no-write closure may review a closed activity. A remaining
  -- patch fails above, including if the activity changed after preview.
  def:=replace(def,closed_guard,$closed$(a.status='סגור' and p_decision<>'already_applied' and not ($closed$);
  def:=replace(def,status_guard,'and r.status=''conflict''');
  def:=replace(def,update_marker,$history$if r.request_type='edit_activity' then
    insert into activity_workflow.edit_review_history(
      request_id,previous_review,decision,reviewer_user_id,review_note,already_applied,written_fields,conflict_values)
    values(p_id,jsonb_build_object('status',r.status,'reviewed_at',r.reviewed_at,'reviewed_by',r.reviewed_by,
      'reviewer_user_id',r.reviewer_user_id,'review_note',r.review_note,'conflict_values',r.conflict_values),
      decision,u.user_id,nullif(btrim(p_note),''),diff->'applied',
      case when decision='approved' then (select jsonb_agg(k order by k) from jsonb_object_keys(diff->'remaining') k)
        else '[]'::jsonb end,nullif(conflicts,'{}'));
  end if;
  $history$||update_marker);
  execute def;
end $migration$;
notify pgrst,'reload schema';
commit;
