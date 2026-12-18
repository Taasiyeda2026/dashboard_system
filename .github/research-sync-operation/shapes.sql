with p as (
  select state from central_poster_private.posters p join public.activities a on a.row_id=p.activity_id
  where a.id=1592 and archived_at is null and deleted_at is null
), paths as (
  select entry.path,entry.value
  from p cross join lateral (
    select p.state->'values' as value,'values' as path union all
    select p.state->'modules','modules' union all
    select p.state#>'{modules,research,state}','research-state' union all
    select p.state#>'{modules,product,state}','product-state'
  ) entry
)
select path,key,jsonb_typeof(item) as type,count(*) as count,
  count(*) filter (where jsonb_typeof(item)<>'null' and item::text not in ('""','[]','{}')) as populated
from paths cross join lateral jsonb_each(case when jsonb_typeof(value)='object' then value else '{}' end) fields(key,item)
where key ~ '^[a-zA-Z0-9_-]{1,50}$'
group by 1,2,3 order by 1,2,3
