-- Synthetic browser acceptance fixture. Use only with a disposable local database.
begin;
do $$
begin
  if current_setting('gefen_tender.synthetic_fixture', true) is distinct from 'on'
    or inet_server_addr() is distinct from '127.0.0.1'::inet then
    raise exception 'requires an explicitly marked loopback fixture';
  end if;
  if (select count(*) from auth.users where email in ('editor@example.test', 'viewer@example.test')) <> 2 then
    raise exception 'requires both synthetic Auth accounts';
  end if;
end;
$$;
insert into public.users(user_id,auth_user_id,role,is_active)
select '3030',id,'business_development_manager',true from auth.users where email='editor@example.test';
insert into public.users(user_id,auth_user_id,role,is_active)
select 'view-only',id,'viewer',true from auth.users where email='viewer@example.test';
update public.gefen_tender_2027 set payload = '{
  "number":null,"details":{"summary":"קודם","goal":"יעד נשמר"},
  "associations":[{"code":106,"status":"להגיש","questions":[
    {"id":"106.1","number":1,"label":"מאושרת","answer":"approved","answer_extra":"keep"},
    {"id":"106.2","number":2,"label":"טיוטה","answer":"original"},
    {"id":"106.3","number":3,"label":"לא עודכנה","answer":"skip"}
  ]}],
  "final_answers":{"association.0.0":{"text":"approved","token":"fixture-token","legacy":false,"approved_at":"2026-12-01T00:00:00Z"}}
}' where id='p-new-arduino';
commit;
