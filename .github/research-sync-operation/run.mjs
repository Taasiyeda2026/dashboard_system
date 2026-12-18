import { readFileSync } from 'node:fs';
import { createCipheriv, publicEncrypt, randomBytes } from 'node:crypto';

const root = '.github/research-sync-operation';
const publicKey = readFileSync(root + '/report-public.pem');
const token = process.env.SUPABASE_ACCESS_TOKEN;
const phase = readFileSync(root + '/phase.txt', 'utf8').trim();
const migration = readFileSync('supabase/migrations/20261219104000_sync_existing_research_groups.sql', 'utf8');
const migrationBody = migration.replace(/^begin;\s*/, '').replace(/\s*commit;\s*$/, '');
const endpoint = 'https://api.supabase.com/v1/projects/szinlhjuwyiyszdpsdop/database/query';
if (!token) throw Error('Existing Supabase binding is unavailable.');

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

if (phase === 'inspect' || phase === 'rehearse') {
  const before = await query(inventory, true);
  report({phase, before});
  const access = await query("select current_setting('transaction_read_only') as transaction_read_only,current_setting('default_transaction_read_only') as default_transaction_read_only,current_user,session_user", false);
  report({phase, access});
  const sql = `
    do $rehearse$
    declare
      report jsonb;
    begin
      begin
        set local lock_timeout = '2s';
        execute $migration$${migrationBody}$migration$;
        select jsonb_build_object(
          'full',public.research_sync_preview(),
          'activity1592',public.research_sync_preview(1592),
          'groups1592',(select coalesce(jsonb_agg(jsonb_build_object(
            'poster', p.poster_id, 'decision', p.decision, 'fields', jsonb_object_keys_in(p.sources->'proposal'),
            'members', jsonb_array_length(p.sources->'members'), 'groupNamePresent',p.sources->>'groupName'<>''
          ) order by p.poster_id),'[]') from central_poster_private.research_sync_plan(1592) p)
        ) into report;
        raise exception using errcode='RS001',message='Rollback research sync rehearsal';
      exception when sqlstate 'RS001' then
        perform set_config('research.production_rehearsal',report::text,false);
      end;
    end
    $rehearse$;
    select current_setting('research.production_rehearsal')::jsonb as report
  `.replace("jsonb_object_keys_in(p.sources->'proposal')", "(select coalesce(jsonb_agg(k order by k),'[]') from jsonb_object_keys(p.sources->'proposal') k)");
  const preview = await query(sql, false);
  if (!Array.isArray(preview) || !preview[0]?.report)
    throw Error('No result was returned from the rollback rehearsal.');
  report({phase, preview});
} else {
  throw Error('Unsupported phase');
}
