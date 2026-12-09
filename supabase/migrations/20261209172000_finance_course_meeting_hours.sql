begin;

-- Billable hours per Gefen course meeting are an activity contract field.
-- Default stays 1.5. Never derive this from scheduling start/end times.
alter table public.activities
  add column if not exists course_meeting_hours numeric;

update public.activities
set course_meeting_hours = 1.5
where course_meeting_hours is null;

alter table public.activities
  alter column course_meeting_hours set default 1.5,
  alter column course_meeting_hours set not null;

alter table public.activities
  drop constraint if exists activities_course_meeting_hours_valid;
alter table public.activities
  add constraint activities_course_meeting_hours_valid
  check (course_meeting_hours > 0 and course_meeting_hours <= 8);

-- Pricing identity uses activity meeting hours instead of a hard-coded 1.5.
alter table public.activities drop constraint if exists activities_course_hourly_rate_valid;
alter table public.activities add constraint activities_course_hourly_rate_valid check (
  course_hourly_rate is null or (
    activity_type = 'course'
    and course_hourly_rate > 0
    and course_hourly_rate <= 1000000
    and (
      coalesce(course_hourly_rate_source, '') = any (array['proposal'::text, 'finance_contract'::text])
      or case
        when btrim(coalesce(sessions, '')) ~ '^[1-9][0-9]?$' then
          btrim(sessions)::integer between 1 and 35
          and price is not null
          and price::numeric = round(course_hourly_rate * btrim(sessions)::integer * course_meeting_hours, 6)
        else false
      end
    )
  )
);
alter table public.activities validate constraint activities_course_hourly_rate_valid;

-- Meeting snapshots may carry the activity billable hours (not scheduling length).
alter table public.finance_transaction_account_meetings
  drop constraint if exists finance_transaction_account_meetings_hours_check;
alter table public.finance_transaction_account_meetings
  add constraint finance_transaction_account_meetings_hours_check
  check (hours > 0 and hours <= 8);

-- Keep finance_contract source when meeting hours are saved through completion.
create or replace function public.activity_course_rate_from_proposal()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare item public.proposal_agreement_items%rowtype;
begin
  if tg_op = 'INSERT' then
    new.course_hourly_rate_source := case when new.course_hourly_rate is not null then 'manual' else null end;
    new.course_proposal_hours := null;
    if new.course_meeting_hours is null then new.course_meeting_hours := 1.5; end if;
    if new.activity_type = 'course' and new.activity_season = 'school_2027'
      and coalesce(new.proposal_item_id, new.israa_source_item_id) is not null then
      select * into item from public.proposal_agreement_items
      where id = coalesce(new.proposal_item_id, new.israa_source_item_id);
      if found and item.hourly_price > 0 and (new.course_hourly_rate is null or new.course_hourly_rate = item.hourly_price) then
        new.course_hourly_rate := item.hourly_price;
        new.course_hourly_rate_source := 'proposal';
        new.course_proposal_hours := item.hours_count;
      end if;
    end if;
  else
    if new.course_meeting_hours is null then new.course_meeting_hours := coalesce(old.course_meeting_hours, 1.5); end if;
    if new.course_hourly_rate_source = 'finance_contract' and current_user = 'postgres'
      and (old.course_hourly_rate_source is distinct from 'finance_contract'
        or current_setting('finance.billing_completion', true) = 'on') then
      new.course_proposal_hours := null;
    elsif new.course_hourly_rate is distinct from old.course_hourly_rate
      or new.sessions is distinct from old.sessions
      or new.price is distinct from old.price
      or new.course_meeting_hours is distinct from old.course_meeting_hours then
      new.course_hourly_rate_source := case when new.course_hourly_rate is not null then 'manual' else null end;
      new.course_proposal_hours := null;
    else
      new.course_hourly_rate_source := old.course_hourly_rate_source;
      new.course_proposal_hours := old.course_proposal_hours;
    end if;
  end if;
  if new.activity_type is distinct from 'course' then
    new.course_hourly_rate := null;
    new.course_hourly_rate_source := null;
    new.course_proposal_hours := null;
  end if;
  return new;
end;
$function$;

drop trigger if exists zz_activity_course_rate_from_proposal on public.activities;
create trigger zz_activity_course_rate_from_proposal
before insert or update of activity_type, course_hourly_rate, course_hourly_rate_source,
  course_proposal_hours, course_meeting_hours, sessions, price
on public.activities
for each row execute function public.activity_course_rate_from_proposal();

-- Patch live billing_rows: replace hard-coded 1.5 meeting hours with activity.course_meeting_hours.
do $$
declare
  def text;
begin
  def := pg_get_functiondef('finance_private.billing_rows(public.activities,uuid,timestamp with time zone)'::regprocedure);
  if position('meeting_hours numeric;' in def) > 0 then
    raise exception 'course_meeting_hours_already_applied_to_billing_rows';
  end if;
  if position('inherited_rate numeric;' in def) = 0
    or position('btrim(p_activity.sessions)::numeric*1.5' in def) = 0 then
    raise exception 'unexpected_billing_rows_definition_for_meeting_hours';
  end if;

  def := replace(def, 'inherited_rate numeric;', 'inherited_rate numeric; meeting_hours numeric;');
  def := replace(
    def,
    $old$begin
  -- Revalidate a pending automatic account against its reserved cutoff, while
  -- keeping p_now as the real clock for leases and reservation expiry.$old$,
    $new$begin
  meeting_hours := coalesce(nullif(p_activity.course_meeting_hours, 0), 1.5);
  -- Revalidate a pending automatic account against its reserved cutoff, while
  -- keeping p_now as the real clock for leases and reservation expiry.$new$
  );

  def := replace(def, 'btrim(p_activity.sessions)::numeric*1.5', 'btrim(p_activity.sessions)::numeric*meeting_hours');
  def := replace(def, 'billing_scope.meeting_count*1.5', 'billing_scope.meeting_count*meeting_hours');
  def := replace(def, 'explicit_gefen_rate*planned*1.5', 'explicit_gefen_rate*planned*meeting_hours');
  def := replace(def, 'explicit_gefen_rate*1.5*ordinality', 'explicit_gefen_rate*meeting_hours*ordinality');
  def := replace(def, 'explicit_gefen_rate*1.5*(ordinality-1)', 'explicit_gefen_rate*meeting_hours*(ordinality-1)');
  def := replace(def, 'explicit_gefen_rate*1.5*period_done', 'explicit_gefen_rate*meeting_hours*period_done');
  def := replace(def, 'explicit_gefen_rate*1.5,gross_amount', 'explicit_gefen_rate*meeting_hours,gross_amount');
  def := replace(def, 'approved.hourly_rate*planned*1.5', 'approved.hourly_rate*planned*meeting_hours');
  def := replace(def, 'planned*1.5 end', 'planned*meeting_hours end');
  def := replace(def, 'planned*1.5,0)', 'planned*meeting_hours,0)');
  def := replace(
    def,
    'then 1.5*remaining/nullif(gross_amount,0) else 1.5*remaining/nullif',
    'then meeting_hours*remaining/nullif(gross_amount,0) else meeting_hours*remaining/nullif'
  );
  def := replace(def, 'בסיס 1.5 שעות למפגש', 'בסיס שעות החיוב למפגש');
  def := replace(def, '''plannedHours''', '''meetingHours'',meeting_hours,''plannedHours''');

  if position('*1.5' in def) > 0 or position(' 1.5*' in def) > 0 then
    raise exception 'billing_rows_still_contains_hardcoded_meeting_hours';
  end if;
  execute def;
end $$;

create or replace function public.finance_billing_completion_context(p_activity_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  a public.activities%rowtype;
  q public.proposal_agreement_items%rowtype;
  order_rate numeric;
  approved_rate numeric;
  fs jsonb;
  alloc jsonb;
  school_symbol bigint;
  prior boolean;
begin
  if auth.uid() is null or not coalesce(public.app_current_role()='admin' or public.app_has_permission('manage_finance_transactions'), false)
    then raise exception 'finance_permission_denied' using errcode = '42501'; end if;
  select * into a from public.activities where row_id = p_activity_id and activity_season = 'school_2027';
  if not found then raise exception 'activity_not_found'; end if;
  select * into q from public.proposal_agreement_items where id = coalesce(a.proposal_item_id, a.israa_source_item_id);
  select r.hourly_rate into approved_rate
  from finance_private.gefen_approved_order_rates r
  where r.activity_row_id = a.row_id and r.activity_school_id = a.school_id and r.activity_no = a.activity_no;
  select coalesce(
    approved_rate,
    (select m.order_hourly_rate from finance_private.gefen_order_billing_matches m where m.activity_row_id = a.row_id limit 1)
  ) into order_rate;
  select s.semel_mosad into school_symbol from public.schools s where s.id = a.school_id;
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name) order by f.sort_order nulls last, f.name), '[]')
    into fs
  from public.funding_sources f
  where f.is_active or exists (
    select 1 from public.activity_funding_sources af where af.activity_id = a.id and af.funding_source_id = f.id
  );
  select coalesce(jsonb_agg(jsonb_build_object('id', f.funding_source_id, 'amount', f.amount, 'name', f.name)) filter (where f.funding_source_id is not null), '[]')
    into alloc
  from finance_private.resolved_funding_rows(a) f;
  select exists (
    select 1
    from public.finance_transaction_account_lines l
    join public.finance_transaction_accounts h on h.id = l.account_id
    where l.activity_row_id = a.row_id and h.document_status <> 'cancelled'
  ) into prior;
  return jsonb_build_object(
    'row_id', a.row_id,
    'name', a.activity_name,
    'school', a.school,
    'authority', a.authority,
    'grade', a.grade,
    'class_group', a.class_group,
    'school_symbol', school_symbol,
    'activity_type', a.activity_type,
    'activity_no', a.activity_no,
    'gefen_number', a.gefen_number,
    'program_name', a.program_name,
    'catalog_slug', a.catalog_slug,
    'sessions', a.sessions,
    'price', a.price,
    'rate', a.course_hourly_rate,
    'rate_source', a.course_hourly_rate_source,
    'meeting_hours', a.course_meeting_hours,
    'proposal_rate', q.hourly_price,
    'order_rate', order_rate,
    'approved_order_rate', approved_rate,
    'proposal_hours', q.hours_count,
    'funding', a.funding,
    'funding_options', fs,
    'allocations', alloc,
    'has_prior', prior,
    'updated_at', a.updated_at,
    'start_time', a.start_time,
    'end_time', a.end_time,
    'contact_email', a.contact_email,
    'dates', (select jsonb_object_agg('date_' || n, to_jsonb(a) -> ('date_' || n)) from generate_series(1, 35) n)
  );
end;
$function$;

create or replace function public.finance_complete_billing_data(p_activity_id text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  a public.activities%rowtype;
  school_row public.schools%rowtype;
  price_value bigint;
  rate_value numeric;
  verified_rate numeric;
  meeting_hours numeric;
  n int;
  funding_total numeric;
  funding_text text;
  fund_count int;
  known_count int;
  has_gefen boolean;
  has_prior boolean;
  school_symbol bigint;
  program_code text;
  email text;
  before_funding jsonb;
  after_funding jsonb;
  before_rate numeric;
  before_meeting_hours numeric;
  actor_name text;
begin
  if auth.uid() is null or not coalesce(public.app_current_role() = 'admin' or public.app_has_permission('manage_finance_transactions'), false)
    then raise exception 'finance_permission_denied' using errcode = '42501'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or jsonb_typeof(p_data -> 'allocations') is distinct from 'array' then
    raise exception 'invalid_completion_payload';
  end if;
  select * into a from public.activities where row_id = p_activity_id and activity_season = 'school_2027' for update;
  if not found then raise exception 'activity_not_found'; end if;
  if a.updated_at is distinct from (p_data ->> 'updated_at')::timestamptz then
    raise exception 'הפעילות השתנתה — יש לרענן ולנסות שוב';
  end if;
  if exists (
    select 1 from public.finance_transaction_account_lines l
    join public.finance_transaction_accounts h on h.id = l.account_id
    where l.activity_row_id = a.row_id and h.document_status = 'generating'
  ) then raise exception 'הפקה בתהליך — אין לשנות נתונים'; end if;
  select exists (
    select 1 from public.finance_transaction_account_lines l
    join public.finance_transaction_accounts h on h.id = l.account_id
    where l.activity_row_id = a.row_id and h.document_status <> 'cancelled'
  ) into has_prior;
  if (p_data ->> 'price') !~ '^[0-9]+$' or coalesce((p_data ->> 'price')::numeric, 0) <= 0
    or (p_data ->> 'price')::numeric > 1000000000 then
    raise exception 'יש להזין מחיר כולל חיובי בשקלים שלמים';
  end if;
  price_value := (p_data ->> 'price')::bigint;
  before_rate := a.course_hourly_rate;
  before_meeting_hours := a.course_meeting_hours;
  if a.activity_type = 'course' then
    if coalesce(p_data ->> 'sessions', '') !~ '^[1-9][0-9]?$' then raise exception 'יש להזין מספר מפגשים תקין'; end if;
    n := (p_data ->> 'sessions')::int;
    rate_value := nullif(p_data ->> 'rate', '')::numeric;
    meeting_hours := coalesce(nullif(p_data ->> 'meeting_hours', '')::numeric, a.course_meeting_hours, 1.5);
    if n not between 1 and 35
      or (rate_value is not null and (rate_value <= 0 or rate_value > 1000000))
      or meeting_hours <= 0 or meeting_hours > 8 then
      raise exception 'מספר מפגשים, תעריף או שעות לחיוב למפגש אינם תקינים';
    end if;
  else
    meeting_hours := coalesce(a.course_meeting_hours, 1.5);
  end if;
  select count(*), count(distinct (j ->> 'id')::uuid), sum((j ->> 'amount')::numeric)
    into fund_count, known_count, funding_total
  from jsonb_array_elements(p_data -> 'allocations') j;
  if fund_count = 0 or fund_count <> known_count or funding_total is distinct from price_value::numeric
    or exists (
      select 1 from jsonb_array_elements(p_data -> 'allocations') j
      where j ->> 'id' is null or j ->> 'amount' is null
        or (j ->> 'amount')::numeric <= 0
        or (j ->> 'amount')::numeric <> round((j ->> 'amount')::numeric, 2)
    ) then
    raise exception 'חלוקת המימון חייבת לכלול מממנים מזוהים ולהסתכם במחיר הכולל';
  end if;
  select count(*), string_agg(f.name, ' + ' order by f.name), coalesce(bool_or(public.finance_is_gefen_funding(f.name)), false)
    into known_count, funding_text, has_gefen
  from jsonb_array_elements(p_data -> 'allocations') j
  join public.funding_sources f on f.id = (j ->> 'id')::uuid
  where f.is_active or exists (
    select 1 from public.activity_funding_sources af
    where af.activity_id = a.id and af.funding_source_id = f.id
  );
  if known_count <> fund_count then raise exception 'גורם מימון אינו תקין'; end if;
  if a.activity_type = 'course' and has_gefen then
    select r.hourly_rate into verified_rate
    from finance_private.gefen_approved_order_rates r
    where r.activity_row_id = a.row_id and r.activity_school_id = a.school_id and r.activity_no = a.activity_no;
    rate_value := coalesce(rate_value, a.course_hourly_rate, verified_rate);
    if rate_value is null then raise exception 'יש להשלים מחיר שעתי לגפ״ן'; end if;
  elsif a.activity_type = 'course' then
    rate_value := coalesce(rate_value, a.course_hourly_rate);
  end if;
  select coalesce(jsonb_agg(jsonb_build_array(f.funding_source_id, f.amount) order by f.funding_source_id), '[]')
    into before_funding
  from finance_private.resolved_funding_rows(a) f;
  select coalesce(jsonb_agg(jsonb_build_array((j ->> 'id')::uuid, (j ->> 'amount')::numeric) order by (j ->> 'id')::uuid), '[]')
    into after_funding
  from jsonb_array_elements(p_data -> 'allocations') j;
  if has_prior and (
    a.price is distinct from price_value
    or before_funding is distinct from after_funding
    or (a.activity_type = 'course' and a.sessions is distinct from n::text)
  ) then
    raise exception 'לא ניתן לשנות מחיר, חלוקת מימון או מספר מפגשים לאחר שהופק חשבון — נדרשת בדיקת כספים';
  end if;
  school_symbol := nullif(p_data ->> 'school_symbol', '')::bigint;
  if a.school_id is null and school_symbol is not null then
    select * into school_row from public.schools where semel_mosad = school_symbol;
    if not found or (select count(*) from public.schools where semel_mosad = school_symbol) <> 1 then
      raise exception 'סמל המוסד לא נמצא או אינו חד משמעי';
    end if;
    if has_prior then raise exception 'לא ניתן לשנות מוסד לאחר הפקת חשבון'; end if;
  end if;
  program_code := nullif(btrim(p_data ->> 'program_code'), '');
  if has_gefen and coalesce(case when coalesce(a.activity_no, '') ~ '^[0-9]+$' then a.activity_no else program_code end, '') !~ '^[0-9]+$' then
    raise exception 'יש להשלים מספר תוכנית גפ״ן תקין';
  end if;
  if has_prior and coalesce(a.activity_no, '') !~ '^[0-9]+$' and program_code is not null then
    raise exception 'לא ניתן לשנות מספר תוכנית לאחר הפקת חשבון';
  end if;
  email := nullif(btrim(p_data ->> 'contact_email'), '');
  if a.activity_type = 'course' then
    if (select count(*) from generate_series(1, 35) s where nullif(to_jsonb(a) ->> ('date_' || s), '') is not null) > n then
      raise exception 'מספר המפגשים קטן ממספר המועדים הקיימים';
    end if;
    if exists (select 1 from generate_series(n + 1, 35) s where nullif(p_data -> 'dates' ->> ('date_' || s), '') is not null) then
      raise exception 'אין להזין מועדים מעבר למספר המפגשים';
    end if;
  end if;
  perform set_config('finance.billing_completion', 'on', true);
  update public.activities set
    price = price_value,
    sessions = case when a.activity_type = 'course' then n::text else a.sessions end,
    course_hourly_rate = case when a.activity_type = 'course' then rate_value else null end,
    course_hourly_rate_source = case when a.activity_type = 'course' and rate_value is not null then 'finance_contract' else null end,
    course_meeting_hours = case when a.activity_type = 'course' then meeting_hours else coalesce(a.course_meeting_hours, 1.5) end,
    funding = case when has_prior then a.funding else funding_text end,
    is_gefen_funded = case when has_prior then a.is_gefen_funded else has_gefen end,
    school_id = coalesce(a.school_id, school_row.id),
    school = case when a.school_id is null and school_row.id is not null then school_row.school_name else a.school end,
    authority_id = coalesce(a.authority_id, school_row.authority_id),
    authority = case
      when a.authority_id is null and school_row.authority_id is not null
        then (select au.authority_name from public.authorities au where au.id = school_row.authority_id)
      else a.authority
    end,
    activity_no = case
      when has_gefen and coalesce(a.activity_no, '') !~ '^[0-9]+$' then program_code
      else coalesce(nullif(btrim(a.activity_no), ''), program_code)
    end,
    gefen_number = case when has_gefen then coalesce(nullif(btrim(a.gefen_number), ''), program_code, a.activity_no) else a.gefen_number end,
    start_time = coalesce(a.start_time, nullif(p_data ->> 'start_time', '')::time),
    end_time = coalesce(a.end_time, nullif(p_data ->> 'end_time', '')::time),
    contact_email = coalesce(nullif(btrim(a.contact_email), ''), email),
    date_1 = coalesce(a.date_1, nullif(p_data -> 'dates' ->> 'date_1', '')::date),
    date_2 = coalesce(a.date_2, nullif(p_data -> 'dates' ->> 'date_2', '')::date),
    date_3 = coalesce(a.date_3, nullif(p_data -> 'dates' ->> 'date_3', '')::date),
    date_4 = coalesce(a.date_4, nullif(p_data -> 'dates' ->> 'date_4', '')::date),
    date_5 = coalesce(a.date_5, nullif(p_data -> 'dates' ->> 'date_5', '')::date),
    date_6 = coalesce(a.date_6, nullif(p_data -> 'dates' ->> 'date_6', '')::date),
    date_7 = coalesce(a.date_7, nullif(p_data -> 'dates' ->> 'date_7', '')::date),
    date_8 = coalesce(a.date_8, nullif(p_data -> 'dates' ->> 'date_8', '')::date),
    date_9 = coalesce(a.date_9, nullif(p_data -> 'dates' ->> 'date_9', '')::date),
    date_10 = coalesce(a.date_10, nullif(p_data -> 'dates' ->> 'date_10', '')::date),
    date_11 = coalesce(a.date_11, nullif(p_data -> 'dates' ->> 'date_11', '')::date),
    date_12 = coalesce(a.date_12, nullif(p_data -> 'dates' ->> 'date_12', '')::date),
    date_13 = coalesce(a.date_13, nullif(p_data -> 'dates' ->> 'date_13', '')::date),
    date_14 = coalesce(a.date_14, nullif(p_data -> 'dates' ->> 'date_14', '')::date),
    date_15 = coalesce(a.date_15, nullif(p_data -> 'dates' ->> 'date_15', '')::date),
    date_16 = coalesce(a.date_16, nullif(p_data -> 'dates' ->> 'date_16', '')::date),
    date_17 = coalesce(a.date_17, nullif(p_data -> 'dates' ->> 'date_17', '')::date),
    date_18 = coalesce(a.date_18, nullif(p_data -> 'dates' ->> 'date_18', '')::date),
    date_19 = coalesce(a.date_19, nullif(p_data -> 'dates' ->> 'date_19', '')::date),
    date_20 = coalesce(a.date_20, nullif(p_data -> 'dates' ->> 'date_20', '')::date),
    date_21 = coalesce(a.date_21, nullif(p_data -> 'dates' ->> 'date_21', '')::date),
    date_22 = coalesce(a.date_22, nullif(p_data -> 'dates' ->> 'date_22', '')::date),
    date_23 = coalesce(a.date_23, nullif(p_data -> 'dates' ->> 'date_23', '')::date),
    date_24 = coalesce(a.date_24, nullif(p_data -> 'dates' ->> 'date_24', '')::date),
    date_25 = coalesce(a.date_25, nullif(p_data -> 'dates' ->> 'date_25', '')::date),
    date_26 = coalesce(a.date_26, nullif(p_data -> 'dates' ->> 'date_26', '')::date),
    date_27 = coalesce(a.date_27, nullif(p_data -> 'dates' ->> 'date_27', '')::date),
    date_28 = coalesce(a.date_28, nullif(p_data -> 'dates' ->> 'date_28', '')::date),
    date_29 = coalesce(a.date_29, nullif(p_data -> 'dates' ->> 'date_29', '')::date),
    date_30 = coalesce(a.date_30, nullif(p_data -> 'dates' ->> 'date_30', '')::date),
    date_31 = coalesce(a.date_31, nullif(p_data -> 'dates' ->> 'date_31', '')::date),
    date_32 = coalesce(a.date_32, nullif(p_data -> 'dates' ->> 'date_32', '')::date),
    date_33 = coalesce(a.date_33, nullif(p_data -> 'dates' ->> 'date_33', '')::date),
    date_34 = coalesce(a.date_34, nullif(p_data -> 'dates' ->> 'date_34', '')::date),
    date_35 = coalesce(a.date_35, nullif(p_data -> 'dates' ->> 'date_35', '')::date)
  where id = a.id;
  perform set_config('finance.billing_completion', 'off', true);
  if not has_prior then
    delete from public.activity_funding_sources
    where activity_id = a.id
      and funding_source_id not in (select (j ->> 'id')::uuid from jsonb_array_elements(p_data -> 'allocations') j);
    insert into public.activity_funding_sources(activity_id, funding_source_id, amount)
    select a.id, (j ->> 'id')::uuid, (j ->> 'amount')::numeric
    from jsonb_array_elements(p_data -> 'allocations') j
    on conflict (activity_id, funding_source_id) do update set amount = excluded.amount;
  end if;
  actor_name := finance_private.invoice_actor_name(auth.uid());
  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'billing_completion_saved',
    auth.uid(),
    jsonb_build_object(
      'activity_row_id', a.row_id,
      'actor', auth.uid(),
      'actor_name', actor_name,
      'approved_order_rate', verified_rate,
      'before', jsonb_build_object(
        'price', a.price,
        'sessions', a.sessions,
        'rate', before_rate,
        'rate_source', a.course_hourly_rate_source,
        'meeting_hours', before_meeting_hours,
        'funding', before_funding
      ),
      'after', jsonb_build_object(
        'price', price_value,
        'sessions', case when a.activity_type = 'course' then n::text else a.sessions end,
        'rate', rate_value,
        'rate_source', case when a.activity_type = 'course' and rate_value is not null then 'finance_contract' else null end,
        'meeting_hours', meeting_hours,
        'funding', after_funding
      )
    )
  );
  return jsonb_build_object('ok', true, 'row_id', a.row_id, 'rate', rate_value, 'meeting_hours', meeting_hours, 'approved_order_rate', verified_rate);
end;
$function$;

revoke all on function public.finance_complete_billing_data(text, jsonb), public.finance_billing_completion_context(text) from public, anon;
grant execute on function public.finance_complete_billing_data(text, jsonb), public.finance_billing_completion_context(text) to authenticated;

notify pgrst, 'reload schema';
commit;
