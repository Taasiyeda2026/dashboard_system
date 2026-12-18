begin;

-- Both numbers identify the same Portzot course. Preserve any existing mappings.
insert into central_poster_private.program_activities(program,gefen_number,season)
values ('portzot-derech','3604','school_2027'),('portzot-derech','67861','school_2027')
on conflict (gefen_number,season) do nothing;

-- Use the exact product types already offered by the poster editors.
update public.activity_idea_templates t
set fields=(
  select jsonb_agg(case when field->>'key'='product_type' then jsonb_set(field,'{options}',
    (field->'options')
      || case when field->'options' ? 'מוצר חכם' then '[]'::jsonb else '["מוצר חכם"]'::jsonb end
      || case when field->'options' ? 'מערכת דיגיטלית' then '[]'::jsonb else '["מערכת דיגיטלית"]'::jsonb end)
    else field end order by pos)
  from jsonb_array_elements(t.fields) with ordinality as fields(field,pos)
)
where t.template_key in ('ai','space','general');

-- Keep the existing projection and authorization rules. With a row ID, fetch
-- settings for that row only. Include linked metadata only for its instructor.
do $$
declare
  source text := pg_get_functiondef('public.activity_ideas_workspace(text)'::regprocedure);
  old_from text := 'from (select * from public.activity_idea_settings where is_required offset 0) s';
  old_projection text := '''submitted_at'', v.submitted_at,';
  old_result text := 'return jsonb_build_object(''activities'', result);';
begin
  if strpos(source,old_from)=0 or strpos(source,old_projection)=0 or strpos(source,old_result)=0
    or strpos(source,'public.activity_ideas_workspace(p_view text)')=0 then
    raise exception 'Unexpected approvals workspace projection';
  end if;
  source := replace(source,'public.activity_ideas_workspace(p_view text)',
    'public.activity_ideas_workspace(p_view text,p_activity_row_id text)');
  source := replace(source,old_from,$from$
    from (
      select s.* from public.activity_idea_settings s where p_activity_row_id is null and s.is_required
      union all
      select s.* from public.activities requested join public.activity_idea_settings s on s.activity_id=requested.id
        where requested.row_id=p_activity_row_id and s.is_required
      offset 0
    ) s$from$);
  source := replace(source,old_projection,old_projection || $projection$
    'researchGroup',case when p_view='instructor' then (
      select jsonb_build_object('groupNo',r.group_no,'groupName',r.group_name,'posterId',r.poster_id,
        'portzotCard',r.program='portzot-derech' and r.portzot_card is not null,
        'importedProductType',r.synced_poster_fields->>'product_type')
      from central_poster_private.research_groups r where r.idea_id=i.id and r.activity_row_id=a.row_id
    ) end,$projection$);
  execute replace(source,old_result, 'return jsonb_build_object(''activities'', result,''includes_research_groups'',true);');
end $$;

create or replace function public.activity_ideas_workspace(p_view text)
returns jsonb language sql stable security definer set search_path=''
as $$select public.activity_ideas_workspace(p_view,null::text)$$;

revoke all on function public.activity_ideas_workspace(text,text) from public,anon,authenticated;
grant execute on function public.activity_ideas_workspace(text,text) to authenticated;

-- Use saved answers for equivalent prompts; the existing sync preserves edits
-- and only copies these answers into working drafts.
do $$
declare
  source text := pg_get_functiondef('central_poster_private.poster_idea_fields(text,jsonb)'::regprocedure);
  old_audience text := $part$else coalesce(nullif(v->'target','""'),nullif(v->'c-target','""'),nullif(v->'audience','""'),product->'audience') end$part$;
  old_solution text := $part$then coalesce(nullif(v->'short-desc','""'),nullif(product->'ideaUpdate','""'),
          nullif(selected_idea->'idea','""'),product->'function')$part$;
  old_space text := $part$'spinoff', v->'spinoff'$part$;
begin
  if strpos(source,old_audience)=0 or strpos(source,old_solution)=0 or strpos(source,old_space)=0 then
    raise exception 'Unexpected saved poster field mapping';
  end if;
  source := replace(source,old_audience,$part$
        when course='rokhim-olam' then coalesce(nullif(v->'org','""'),nullif(v->'c-org','""'),v->'audience')
        else coalesce(nullif(v->'target','""'),nullif(v->'c-target','""'),nullif(v->'audience','""'),product->'audience') end$part$);
  source := replace(source,old_solution,$part$then coalesce(nullif(v->'product','""'),nullif(product->'ideaUpdate','""'),
          nullif(selected_idea->'idea','""'),nullif(product->'function','""'),v->'short-desc')$part$);
  execute replace(source,old_space,$part$'spinoff', coalesce(nullif(v->'spinoff','""'),
    case when course='spacetech' then coalesce(nullif(v->'research2','""'),v->'c-research2') end)$part$);
end $$;

notify pgrst,'reload schema';
commit;
