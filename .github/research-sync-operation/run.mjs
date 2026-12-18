import { readFileSync } from 'node:fs';
import { createCipheriv, publicEncrypt, randomBytes } from 'node:crypto';

const root = process.env.RESEARCH_OP_ROOT || '.github/research-sync-operation';
const publicKey = readFileSync(root + '/report-public.pem');
const token = process.env.SUPABASE_ACCESS_TOKEN;
const phase = readFileSync(root + '/phase.txt', 'utf8').trim();
const migration = readFileSync('supabase/migrations/20261219104000_sync_existing_research_groups.sql', 'utf8');
const migrationBody = migration.replace(/^begin;\s*/, '').replace(/\s*commit;\s*$/, '');
const endpoint = 'https://api.supabase.com/v1/projects/szinlhjuwyiyszdpsdop/database/query';
if (!token && phase !== 'sql') throw Error('Existing Supabase binding is unavailable.');

function report(result) {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(result), 'utf8'), cipher.final()]);
  const [envelope, tag] = [publicEncrypt({key: publicKey, oaepHash: 'sha256'}, key), cipher.getAuthTag()];
  const encoded = [envelope, iv, tag, data].map(x => x.toString('base64')).join('.');
  const serial = ++report.serial;
  for (const [index, part] of [...encoded.matchAll(/.{1,2500}/g)].entries())
    console.log('::notice title=Research ' + serial + '-' + index + '::' + part[0]);
}

report.serial = 0;

async function query(sql, readOnly) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(readOnly ? {read_only: true, query: sql} : {query: sql})
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    report({phase, error: String(error.message ?? '').split('\n')[0].slice(0, 500)});
    throw Error('Database request returned HTTP ' + response.status);
  }
  return await response.json();
}

const inventory = `
   select jsonb_build_object(
     'central', (select count(*) from central_poster_private.posters where deleted_at is null and archived_at is null),
     'separate', (select count(*) from poster_private.posters where deleted_at is null and archived_at is null),
     'required', (select count(*) from public.activity_idea_settings where is_required),
     'required_activity_posters', (select count(*) from central_poster_private.posters p
        join public.activities a on a.row_id=p.activity_id join public.activity_idea_settings s on s.activity_id=a.id
        where s.is_required and p.deleted_at is null and p.archived_at is null),
     'groups', (select count(*) from central_poster_private.research_groups),
     'ideas', (select count(*) from public.activity_ideas),
     'ideas1592', (select count(*) from public.activity_ideas where activity_id=1592),
     'versions', (select count(*) from public.activity_idea_versions),
     'scheduler', to_regprocedure('cron.schedule(text,text,text)') is not null,
     'migrationsTable', to_regclass('supabase_migrations.schema_migrations') is not null,
     'syncInstalled', to_regprocedure('public.research_sync_preview(bigint)') is not null
   ) report
`;

function definition(name) {
  return migration.split('create function '+name+'(')[1].split('as $$\n')[1].split('\n$$;')[0].trim();
}

function mappingQuery() {
  const sourceMapper = definition('central_poster_private.poster_idea_fields')
    .replace('with source as (', 'with args as (select n.program as course,n.state as state),source as (')
    .replace("end as language\n  ),", "end as language from args\n  ),")
    .replace('from source\n', 'from source cross join args\n')
    .replace('from project_answers\n','from project_answers cross join args\n')
    .replace('from source cross join lateral','from source cross join args cross join lateral')
    .replace("central_poster_private.nonempty_idea_fields(extracted.proposal)",
      "(select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(extracted.proposal) where jsonb_typeof(value)='string' and value #>> '{}' ~ '[^[:space:]]')");
  const plan = definition('central_poster_private.research_sync_plan')
     
    .replaceAll('target_poster','null::uuid').replaceAll('target_activity','null::bigint')
    .replace('central_poster_private.activity_in_scope(a,n.program)', "(a.activity_season='school_2027' and exists (select 1 from central_poster_private.program_activities m where m.program=n.program and m.gefen_number=a.gefen_number and m.season=a.activity_season))")
    .replace("central_poster_private.poster_idea_fields(n.program,n.state) as sources", "mapped.sources")
    .replace('    from native n', () => '    from native n cross join lateral ('+sourceMapper+') as mapped(sources)');
  return `
    with plan(poster_id,program,activity_id,activity_row_id,required,idea_id,decision,sources) as materialized (REPLACE_PLAN),
    summary as (select program,decision,count(*) as groups,
      count(*) filter (where required and idea_id is null and decision='eligible') as new_drafts,
      count(*) filter (where required and idea_id is not null and decision='eligible') as existing_ideas,
      count(*) filter (where required and idea_id is not null and decision='eligible'
        and sources#>>'{group,idea}' is null) as new_links
      from plan group by program,decision)
    select jsonb_build_object(
      'full',jsonb_build_object(
        'fingerprint',encode(sha256(convert_to(coalesce((select jsonb_agg(to_jsonb(p)
          order by p.poster_id,p.program,p.sources::text)::text from plan p),'[]'),'UTF8')),'hex'),
        'groups',(select coalesce(jsonb_agg(to_jsonb(s) order by s.program,s.decision),'[]') from summary s)
      ),
      'groups1592',(select coalesce(jsonb_agg(jsonb_build_object(
        'poster', p.poster_id, 'decision', p.decision, 'required',p.required,
        'fields', (select coalesce(jsonb_agg(k order by k),'[]') from jsonb_object_keys(p.sources->'proposal') k),
        'members', jsonb_array_length(p.sources->'members'), 'groupNamePresent',p.sources->>'groupName'<>''
      ) order by p.poster_id),'[]') from plan p where p.activity_id=1592),
      'migrationCompatibility',jsonb_build_object(
        'approvalsProjection',strpos(pg_get_functiondef('public.research_group_workspace(text,jsonb)'::regprocedure),
          $expected$'portzotCard',r.program='portzot-derech' and r.portzot_card is not null$expected$)>0,
        'migrationHistory',to_regclass('supabase_migrations.schema_migrations') is not null,
        'scheduler',to_regprocedure('cron.schedule(text,text,text)') is not null
      )
    ) report
  `.replace('REPLACE_PLAN',() => plan);
}

if (phase === 'sql') {
  process.stdout.write(mappingQuery());
} else if (phase === 'map') {
  const before = await query(inventory, true);
  const mapped = await query(mappingQuery(), true);
  if (!Array.isArray(mapped) || !mapped[0]?.report) throw Error('No result from the read-only mapping.');
  const shapes = await query(readFileSync(root + '/shapes.sql','utf8'),true);
  report({phase, before, mapped, shapes});
} else {
  throw Error('Unsupported phase');
}
