-- Disposable database only. Run after migration with synthetic sources, then rollback.
do $$begin if current_database()<>'codex_client_test' then raise exception 'disposable test database only'; end if; end$$;
insert into schools(id,school_name,principal_name,school_phone,authority_id) values(1,'School','Principal','02',10),(2,'Other','Other','03',11);
insert into finance_school_invoice_recipients(school_id,recipient_name,recipient_email) values(1,'Recipient','billing@example.test');
insert into activities(row_id,school_id,school_contact_id) values('test',1,1);
insert into proposals_agreements(id,school_id,contact_name,contact_school_id) values
('10000000-0000-0000-0000-000000000001',1,'History',1),('10000000-0000-0000-0000-000000000002',1,'Snapshot',null);
set local role authenticated;
set local test.uid='e9ca304a-4e66-4774-830e-14f1318c4908';
do $$
declare a jsonb; b jsonb; k text;
begin
 assert can_manage_client_contacts();
 insert into contacts_schools(id,authority,school,school_id,contact_name,email,mobile,active) values
 (1,'A','School',1,'Primary','one@example.test','0500000001','פעיל'),
 (2,'A','School',1,'Second','two@example.test','0500000002','פעיל'),
 (3,'A','School',1,'Free',null,null,'פעיל');
 perform manage_client_contact('edit','contacts_schools:1','{"contact_name":"Edited"}');
 perform manage_client_contact('edit','schools:1','{"contact_name":"Principal2","email":"school@example.test"}');
 assert (select principal_name='Principal2' from schools where id=1);
 assert (select contact_name='Edited' from contacts_schools where id=1);
 perform manage_client_contact('edit','proposal_row:10000000-0000-0000-0000-000000000002','{"contact_name":"Overlay"}');
 assert (select contact_name='Snapshot' from proposals_agreements where contact_school_id is null);
 perform manage_client_contact('archive','contacts_schools:3');
 perform manage_client_contact('archive','contacts_schools:1');
 assert not exists(select from contacts_unified_view where source_table='contacts_schools' and source_id in ('1','3'));
 assert (select school_contact_id=1 from activities where row_id='test');
 assert exists(select from proposals_agreements where contact_school_id=1);
 assert exists(select from contact_emails where contact_id=1 and email='one@example.test');
 perform manage_client_contact('restore','contacts_schools:1');
 assert (select active='פעיל' from contacts_schools where id=1);
 begin
   perform manage_client_contact('merge','contacts_schools:1','{"contact_name":""}','contacts_schools:2');
   raise exception 'invalid merge accepted';
 exception when raise_exception then assert sqlerrm='contact_name_required'; end;
 assert not client_contact_archived('contacts_schools:2');
 begin
   insert into activities(row_id,school_contact_id) values('blocked',3);
   raise exception 'archived activity contact accepted';
 exception when raise_exception then assert sqlerrm='archived_activity_contact'; end;
 begin
   perform manage_client_contact('merge','contacts_schools:1','{}','schools:2');
   raise exception 'scope leak';
 exception when raise_exception then assert sqlerrm='different_clients'; end;
 perform set_config('test.uid','aa746ea4-d93e-4df6-bee8-28a87241b68b',true);
 assert can_manage_client_contacts();
 a:=manage_client_contact('merge','contacts_schools:1','{"mobile":"0500000002","contact_name":"Second"}','contacts_schools:2');
 assert a->>'contact_name'='Second';
 assert a->>'mobile'='0500000002' and a->'channels' ? '0500000001' and a->'channels' ? 'two@example.test';
 assert client_contact_archived('contacts_schools:2');
 perform manage_client_contact('edit','finance_school_invoice_recipients:1','{"email":"new@example.test"}');
 assert (select recipient_email='new@example.test' from finance_school_invoice_recipients where school_id=1);
 a:=finance_private.payer_recipients(array['test'],'school:1',10,null,null);
 assert a->'recipients' ? 'new@example.test';
 perform manage_client_contact('archive','finance_school_invoice_recipients:1');
 b:=finance_private.payer_recipients(array['test'],'school:1',10,null,null);
 assert not (b->'recipients' ? 'new@example.test');
 perform manage_client_contact('restore','finance_school_invoice_recipients:1');
 assert a=finance_private.payer_recipients(array['test'],'school:1',10,null,null);
 a:=client_file_contacts(1,10,array['10000000-0000-0000-0000-000000000002'::uuid]);
 assert a::text like '%Overlay%' and a::text like '%school@example.test%' and a::text like '%new@example.test%';
 perform set_config('test.uid','00000000-0000-0000-0000-000000000001',true);
 assert not can_manage_client_contacts();
 assert not (client_file_contacts(1,10)::text like '%"archived": true%');
 foreach k in array array['edit','merge','restore','archive'] loop
  begin
   perform manage_client_contact(k,'contacts_schools:1');
   raise exception 'nonowner RPC allowed';
  exception when insufficient_privilege then null; end;
 end loop;
 foreach k in array array[
 'insert into contacts_schools(contact_name) values(''Attack'')',
 'update contacts_schools set active=''yes'' where id=1',
 'update contact_emails set email=''x@example.test''',
 'update schools set principal_name=''x''',
 'update finance_school_invoice_recipients set recipient_name=''x''',
 'delete from contacts_schools where id=1',
 'delete from finance_school_invoice_recipients',
 'select save_client_file_contact(''contacts_schools'',1,''X'')',
 'select apply_contact_import_batch(gen_random_uuid())',
 'select ensure_contact_school_from_proposal(''school'',''School'',''A'')'
 ] loop
  begin
   execute k;
   get diagnostics b = row_count;
   if b::text<>'0' then raise exception 'unauthorized write %',k; end if;
  exception when insufficient_privilege then null; end;
 end loop;
 insert into proposals_agreements(id,contact_school_id,contact_name) values(gen_random_uuid(),1,'New proposal');
 insert into activities(row_id,school_contact_id) values('new',1);
 assert (select count(*)=2 from activities where school_contact_id=1);
end $$;
\ir client-contact-edit-roles.sql
rollback;
