import { buildSubmissionAnswers, documentQuestions, newProgramQuestions } from '../../../frontend/src/gefen-tender/questionnaires.js';
import { applyCatalog112 } from '../../../frontend/src/gefen-tender/catalog-112.js';

const project = Deno.env.get('SUPABASE_URL')!;
const apiKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const dashboard = 'https://taasiyeda2026.github.io/dashboard_system';
const base = project + '/functions/v1/gefen-tender-chatgpt';
const resource = base + '/mcp';
const clientId = 'https://chatgpt.com/oauth/client.json';
const redirects = [
  'https://chatgpt.com/connector_platform_oauth_redirect',
  'https://chat.openai.com/connector_platform_oauth_redirect'
];
const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const string = { type: 'string' };
const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const writeSchema = (items: unknown) => object({
  id: string, revision: { type: 'integer', minimum: 0 },
  items: { type: 'array', minItems: 1, maxItems: 50, items }
}, ['id', 'revision', 'items']);
const appendItem = (key: string) => ({
  type: 'object', required: ['id', key],
  properties: { id: string, [key]: string, question_id: string, original_question: string,
    tender_year: string, type: string, source: string, source_url: string, source_date: string,
    notes: string, related_questions: { type: 'array', items: string } }
});
const tools = [
  { name: 'list_gefen_tender_records', description: 'List 2027 tender records. Follow nextCursor until null.',
    inputSchema: object({ cursor: string }), annotations: { readOnlyHint: true } },
  { name: 'read_gefen_tender_record', description: 'Read one 2027 record, including questionnaire questions, answer keys, drafts, approved text, knowledge and historical answers.',
    inputSchema: object({ id: string }, ['id']), annotations: { readOnlyHint: true } },
  { name: 'save_gefen_drafts', description: 'Save one or more drafts for one program atomically. Read the record first. Use its answer keys and observed revision. If the revision conflicts, reread and review before retrying. Approved answers are protected.',
    inputSchema: writeSchema(object({ key: string, answer: { anyOf: [string, { type: 'array', items: string }] }, answer_extra: string }, ['key', 'answer'])) },
  { name: 'append_gefen_knowledge', description: 'Append facts to the knowledge base. Give each item a stable UUID and content. Use the administrative record only for unassigned knowledge.',
    inputSchema: { ...writeSchema(appendItem('content')), properties: {
      ...writeSchema(appendItem('content')).properties, unassigned: { type: 'boolean' }
    } } },
  { name: 'append_gefen_historical_answers', description: 'Append historical answers for a program. Give each item a stable UUID, answer, and question_id or original_question.',
    inputSchema: writeSchema(appendItem('answer')) }
];

const json = (data: unknown, status = 200, headers = {}) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', ...headers }
});
const unauthorized = (invalid = false) => json({ error: 'unauthorized' }, 401, {
  'WWW-Authenticate': 'Bearer resource_metadata="' + base + '/.well-known/oauth-protected-resource/mcp", scope="tender"'
    + (invalid ? ', error="invalid_token"' : '')
});
const rpc = async (name: string, args: Record<string, unknown>) => {
  const reply = await fetch(project + '/rest/v1/rpc/gefen_tender_connector_' + name, {
    method: 'POST',
    headers: { apikey: apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(args), signal: AbortSignal.timeout(12000)
  });
  const data = await reply.json();
  return { ok: reply.ok, data };
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;

function recordWithQuestions(record: Record<string, any>) {
  const payload = record.payload;
  if (isObject(payload.final_answers)) {
    payload.final_answers = Object.fromEntries(Object.entries(payload.final_answers).map(([key, entry]) =>
      [key, isObject(entry) ? { text: entry.text, approved_at: entry.approved_at } : { text: entry }]));
  }
  if (record.kind !== 'program') return record;
  const associations = (payload.associations || []).map((association: Record<string, any>) =>
    Number(association.code) === 112 ? { ...association, questions: applyCatalog112(association.questions) } : association);
  return { ...record, questionnaireCatalog: { newProgram: newProgramQuestions(), documents: documentQuestions() },
    answers: buildSubmissionAnswers({ ...record, payload: { ...payload, associations } }) };
}

async function readBody(request: Request, limit: number) {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let raw = '';
  let bytes = 0;
  if (!reader) return raw;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return raw + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new Error('body_too_large');
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

async function handler(request: Request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/functions\/v1/, '');
  const prefix = '/gefen-tender-chatgpt';
  if (request.method === 'GET' && [prefix + '/.well-known/oauth-protected-resource/mcp',
    prefix + '/mcp/.well-known/oauth-protected-resource'].includes(path)) {
    return json({ resource, authorization_servers: [base], scopes_supported: ['tender'], bearer_methods_supported: ['header'] });
  }
  if (request.method === 'GET' && [prefix + '/.well-known/oauth-authorization-server', prefix + '/.well-known/openid-configuration'].includes(path)) {
    return json({ issuer: base, authorization_endpoint: base + '/authorize', token_endpoint: base + '/token',
      authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: true,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code'],
      token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], scopes_supported: ['tender'] });
  }
  if (request.method === 'GET' && path === prefix + '/authorize') {
    const query = url.searchParams;
    const redirect = query.get('redirect_uri') || '';
    if (query.get('client_id') !== clientId || !redirects.includes(redirect) || query.get('response_type') !== 'code'
      || query.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(query.get('code_challenge') || '')
      || !query.get('state') || query.get('state')!.length > 1024 || (query.get('scope') || 'tender') !== 'tender'
      || (query.has('resource') && query.get('resource') !== resource)) return json({ error: 'invalid_request' }, 400);
    const consent = new URL(dashboard + '/gefen-tender-chatgpt.html');
    // A fragment keeps the OAuth parameters out of the static host's request log.
    consent.hash = new URLSearchParams({
      redirect_uri: redirect, challenge: query.get('code_challenge')!, state: query.get('state')!
    }).toString();
    return new Response(null, { status: 302, headers: { Location: consent.href, 'Cache-Control': 'no-store' } });
  }
  if (request.method === 'POST' && path === prefix + '/token') {
    if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/x-www-form-urlencoded'))
      return json({ error: 'invalid_request' }, 400);
    let query: URLSearchParams;
    try { query = new URLSearchParams(await readBody(request, 8192)); }
    catch { return json({ error: 'invalid_request' }, 400); }
    if (query.get('client_id') !== clientId || query.get('grant_type') !== 'authorization_code'
      || (query.has('resource') && query.get('resource') !== resource)) return json({ error: 'invalid_request' }, 400);
    const reply = await rpc('exchange', { p_code: query.get('code'), p_verifier: query.get('code_verifier'),
      p_redirect_uri: query.get('redirect_uri') });
    return reply.ok ? json(reply.data) : json({ error: 'invalid_grant' }, 400);
  }
  if (path !== prefix + '/mcp') return json({ error: 'not_found' }, 404);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } });
  const token = /^Bearer (gft_[a-f0-9]{64})$/i.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return unauthorized();
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST, OPTIONS' } });
  let body;
  try { body = JSON.parse(await readBody(request, 270000)); }
  catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }, 400); }
  if (!isObject(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string')
    return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }, 400);
  const result = (value: unknown) => json({ jsonrpc: '2.0', id: body.id, result: value });
  const error = (code: number, message: string) => json({ jsonrpc: '2.0', id: body.id ?? null, error: { code, message } });
  if (!('id' in body) && body.method.startsWith('notifications/')) return new Response(null, { status: 202 });
  if (body.method !== 'tools/call') {
    const access = await rpc('read', { p_token: token });
    if (!access.ok) return access.data?.code === '42501' ? unauthorized(true) : json({ error: 'unavailable' }, 502);
    if (body.method === 'initialize') {
      const requested = isObject(body.params) ? body.params.protocolVersion : null;
      return result({ protocolVersion: typeof requested === 'string' && protocols.includes(requested) ? requested : protocols[0],
        capabilities: { tools: {} }, serverInfo: { name: 'gefen-tender-2027-chatgpt', version: '1.0.0' } });
    }
    if (body.method === 'ping') return result({});
    if (body.method === 'tools/list') return result({ tools });
    return error(-32601, 'Method not found');
  }
  const params = body.params;
  if (!isObject(params) || !tools.some(tool => tool.name === params.name)) return error(-32602, 'Unknown tool');
  const args = params.arguments ?? {};
  if (!isObject(args)) return error(-32602, 'Invalid arguments');
  let reply;
  if (params.name === 'list_gefen_tender_records') {
    if (args.cursor !== undefined && !validId(args.cursor)) return error(-32602, 'Invalid cursor');
    reply = await rpc('read', { p_token: token, p_after: args.cursor ?? null });
  } else if (params.name === 'read_gefen_tender_record') {
    if (!validId(args.id)) return error(-32602, 'Invalid record ID');
    reply = await rpc('read', { p_token: token, p_id: args.id });
    if (reply.ok) reply.data = recordWithQuestions(reply.data);
  } else {
    if (!validId(args.id) || !Number.isSafeInteger(args.revision) || Number(args.revision) < 0
      || !Array.isArray(args.items) || args.items.length < 1 || args.items.length > 50
      || (args.unassigned !== undefined && typeof args.unassigned !== 'boolean'))
      return error(-32602, 'Invalid save arguments');
    const op = params.name === 'save_gefen_drafts' ? 'drafts'
      : params.name === 'append_gefen_historical_answers' ? 'historical'
      : args.unassigned === true ? 'unassigned_knowledge' : 'knowledge';
    reply = await rpc('save', { p_token: token, p_id: args.id, p_revision: args.revision, p_operation: op, p_items: args.items });
  }
  if (!reply.ok && reply.data?.code === '42501') return unauthorized(true);
  const known = ['P0002', '22023'].includes(reply.data?.code);
  const output = reply.ok ? reply.data : known ? {
    ok: false, error: reply.data.message
  } : { ok: false, error: 'upstream_unavailable' };
  return result({ isError: !reply.ok || output?.ok === false, content: [{ type: 'text', text: JSON.stringify(output) }] });
}

Deno.serve(async request => {
  try { return await handler(request); }
  catch { return json({ error: 'upstream_unavailable' }, 502); }
});
