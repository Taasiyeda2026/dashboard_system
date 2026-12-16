-- Run inside the disposable owner fixture, after the archive and merge cases.
reset role;
insert into users(user_id,auth_user_id,is_active,role)
select role,gen_random_uuid(),role <> 'inactive',case when role='inactive' then 'admin' else role end
from unnest(array['admin','finance','operation_manager','business_development_manager','activities_manager','domain_manager','inactive']) role;
set local role authenticated;
do $$
declare actor record; action text; test_email text; result jsonb;
begin
  for actor in select * from users where user_id not in ('7000','8000') loop
    perform set_config('test.uid',actor.auth_user_id::text,true);
    assert not can_manage_client_contacts();
    assert not can_create_client_contacts();
    foreach action in array array['archive','merge','restore'] loop
      begin
        perform manage_client_contact(action,'contacts_schools:1');
        raise exception 'advanced action allowed';
      exception when insufficient_privilege then null; end;
    end loop;
    if actor.user_id in ('inactive','domain_manager') then
      assert not can_update_client_contacts();
      begin
        perform manage_client_contact('edit','contacts_schools:1','{"phone":"blocked"}');
        raise exception 'forbidden edit allowed';
      exception when insufficient_privilege then null; end;
      update contacts_schools set phone='blocked' where id=1;
      assert not found;
      update contact_emails set is_primary=true;
      assert not found;
      continue;
    end if;
    assert can_update_client_contacts();
    test_email:=actor.role||'@example.test';
    perform manage_client_contact('edit','contacts_schools:1',jsonb_build_object(
      'phone',actor.role,'email','one@example.test','additional_emails',jsonb_build_array(test_email,'other@example.test')));
    perform manage_client_contact('edit','contacts_schools:1',jsonb_build_object('email',test_email));
    select item into strict result from jsonb_array_elements(client_file_contacts(1,10)) item where item->>'ref'='contacts_schools:1';
    assert result->>'phone'=actor.role and result->>'email'=test_email;
    assert result->'emails' @> jsonb_build_array(jsonb_build_object('email',test_email,'is_primary',true),jsonb_build_object('email','one@example.test','is_primary',false));
    assert (select count(*)=1 from contact_emails where active and is_primary and contact_id=1);
    assert (select email=test_email from contacts_unified_view where source_table='contacts_schools' and source_id='1');
    begin
      perform manage_client_contact('edit','contacts_schools:1',
        '{"email":"temp@example.test","additional_emails":["invalid"]}');
      raise exception 'invalid secondary email accepted';
    exception when raise_exception then assert sqlerrm='invalid_contact_email'; end;
    assert (select email=test_email from contacts_schools where id=1);
    assert not exists(select from contact_emails where email='temp@example.test');
    update contact_emails set is_primary=true where contact_id=1 and email='one@example.test';
    assert found;
    assert (select email='one@example.test' from contacts_schools where id=1);
    update contacts_schools set notes=actor.role where id=1;
    assert found;
    begin
      update contacts_schools set school_id=2 where id=1;
      raise exception 'reassignment allowed';
    exception when insufficient_privilege then null; end;
    update contacts_schools set phone='blocked' where id=2;
    assert not found;
    perform manage_client_contact('edit','schools:1',jsonb_build_object('phone',actor.role));
    perform manage_client_contact('edit','finance_school_invoice_recipients:1',jsonb_build_object('email',test_email));
    perform manage_client_contact('edit','proposal_row:10000000-0000-0000-0000-000000000002',jsonb_build_object('contact_name',actor.role));
    assert exists(select from proposals_agreements where contact_name='Snapshot' and contact_school_id is null);
    assert exists(select from activities where row_id='test' and school_contact_id=1);
    assert exists(select from proposals_agreements where contact_school_id=1 and contact_name='History');
  end loop;
end $$;

reset role;
insert into users values ('6000','906c2fe3-be9e-4264-9ded-ab493482d2a8',true,'operation_manager');
set local role authenticated;
set local test.uid='906c2fe3-be9e-4264-9ded-ab493482d2a8';
do $$
begin
  assert can_create_client_contacts() and not can_manage_client_contacts();
  insert into contacts_schools(id,school_id,school,authority,contact_name,mobile,email,active)
    values (6000,1,'School','Authority','Created','0501111111','created@example.test','פעיל');
  insert into activities(row_id,school_id,school_contact_id) values ('created',1,6000);
  assert exists(select from activities a join contacts_schools c
    on c.id=a.school_contact_id and c.school_id=a.school_id
    where a.row_id='created' and c.contact_name='Created');
  begin
    perform manage_client_contact('archive','contacts_schools:6000');
    raise exception 'archive allowed';
  exception when insufficient_privilege then null; end;
  assert client_file_contacts(1,10) @> '[{"ref":"contacts_schools:6000"}]'::jsonb;
  begin
    delete from contacts_schools where id=6000;
    assert not found;
  exception when insufficient_privilege then null; end;
end $$;
