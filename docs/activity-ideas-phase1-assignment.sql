-- Review before running as the database owner. The assignment runs in one transaction.
begin;
select activity_workflow.apply_idea_settings(array['ACT-db36b82a-50e5-412c-9f26-6ca3e954df64', 'school_2027_057', 'school_2027_058', 'school_2027_059', 'school_2027_036', 'school_2027_039', 'ACT-9d569363-1e35-4f28-bb00-1cd04d899a65', 'school_2027_101', 'school_2027_099', 'school_2027_034', 'school_2027_038', 'PAI-d34868f0-2008-4647-b242-cb8b2485ac26', 'PAI-d34868f0-2008-4647-b242-cb8b2485ac26-2', 'PAI-9825f4e5-8ded-42f6-9695-0053ee8d82bc-2', 'school_2027_033', 'school_2027_112', 'ISR-ORDER-2027-618264-6089-2', 'ACT-4b161a51-4e41-4dd6-9454-db8ab327599b', 'ACT-4d5bdc34-26d7-475e-9050-dfb4c902cd8f', 'ISR-ORDER-2027-618298-6089-1', 'ISR-ORDER-2027-618264-6089-1', 'school_2027_111', 'ACT-d18c3eaa-e3fa-4d4f-ad9b-e293b4781d12', 'school_2027_032', 'school_2027_084', 'school_2027_095', 'school_2027_098', 'school_2027_091', 'school_2027_089', 'school_2027_110'], '{"is_required":true}'::jsonb);
commit;

select a.row_id, a.school, a.activity_name, a.activity_manager, a.funding,
  public.activity_idea_approver_names(a.id) as approver, s.template_key
from public.activity_idea_settings s join public.activities a on a.id = s.activity_id
where s.is_required order by a.school, a.activity_name, a.row_id;
