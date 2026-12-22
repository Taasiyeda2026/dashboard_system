-- Manual checks have already evaluated each effective neighbour, including
-- the 20 km threshold. The legacy draft feasibility scan raises on unknown
-- routes before the manual warning can reach the operator.
create or replace function scheduling_manual_private.delegated_exception(a public.activities,p_emp_id bigint,checked jsonb)
returns text language plpgsql stable set search_path='' as $$
begin
  if (checked->>'managementInstructor')::boolean then return 'שיבוץ מדריך בתפקיד ניהולי'; end if;
  if exists(select from jsonb_array_elements(checked->'warnings') w
    where w->>'code'='manual_home_distance' and (w->>'km')::numeric>=60)
  then return 'מרחק הנסיעה לבית הספר מחייב אישור'; end if;
  if coalesce((checked->>'transitionApprovalRequired')::boolean,false) then
    return 'מרחק המעבר בין פעילויות מחייב אישור';
  end if;
  if a.emp_id is null and not coalesce(a.instructor_assignment_locked,false)
     and public.scheduling_agent_team_draft_policy_applies(a.row_id,p_emp_id) then
    if (public.scheduling_agent_team_draft_approval_details(a.row_id,p_emp_id)->>'approval_required')::boolean then
      return 'טיוטת השיבוץ מחייבת אישור מנהל';
    end if;
  end if;
  return null;
end $$;
