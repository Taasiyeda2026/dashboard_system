-- Resolve previously unlinked workshop items through the existing canonical
-- catalog lookup, without editing the quote or inferring a product from price.
do $migration$
declare
  src text:=pg_get_functiondef('public.enforce_proposal_activity_catalog_identity()'::regprocedure);
  marker text:='select l.*
  into v_catalog';
begin
  if strpos(src,marker)=0 then raise exception 'unexpected_catalog_lookup';end if;
  execute replace(src,marker,$patch$if tg_op='INSERT' and v_item.list_id is null
    and nullif(trim(v_item.activity_no),'') is null and nullif(trim(v_item.gefen_number),'') is null
    and lower(trim(v_item.item_type)) in ('workshop','סדנה') then
    select l.list_id into v_item.list_id
    from activity_workflow.direct_writes w join public.lists l
      on l.list_id=(w.after_values->>'workshop_list_id')::bigint
    where w.xid=txid_current() and w.actor=auth.uid() and w.row_id is null
      and w.after_values->>'proposal_item_id'=new.proposal_item_id::text
      and l.category='activity_names' and coalesce(l.is_active,l.active,true)
      and lower(trim(l.activity_type)) in ('workshop','סדנה');
  end if;
  $patch$||marker);
end $migration$;
