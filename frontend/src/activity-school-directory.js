const text = value => String(value ?? '').trim();
const normalized = value => text(value).replace(/['"׳״\s־-]/g, '').replace(/יי/g, 'י');
const localKey = (authority, name) => JSON.stringify([text(authority), normalized(name)]);

const clientSchoolColumns = 'source_id,client_type,authority_id,authority_name,school_id,school_name,semel_mosad';

export function clientSchoolQuery(client) {
  return client.from('contacts_unified_view').select(clientSchoolColumns)
    .eq('source_table', 'contacts_schools').or('client_type.eq.school,client_type.is.null');
}

// Mirror clientFileKey for legacy rows without an explicit client type.
function isClientSchool(client) {
  return client?.client_type === 'school' || (!client?.client_type && (
    !!client?.semel_mosad || normalized(client?.school_name) !== normalized(client?.authority_name)
  ));
}

// Keep the activity foreign keys separate from directory-only selection keys.
export function activitySchoolOptions(catalog, clients) {
  const authorities = [...catalog.authority_records];
  const byName = new Map();
  for (const row of authorities) {
    const key = normalized(row.name);
    byName.set(key, byName.has(key) ? null : row);
  }
  const byAuthority = new Map(authorities.map(row => [text(row.id), row]));
  const schools = [];
  const codes = new Set();
  const ids = new Set();
  const names = new Set();
  function add(row) {
    const code = text(row.semel_mosad);
    const id = text(row.school_id);
    const key = localKey(row.authority_id, row.name);
    if ((code && codes.has(code)) || (id && ids.has(id)) || (!code && !id && names.has(key))) return;
    if (code) codes.add(code);
    if (id) ids.add(id);
    names.add(key);
    schools.push(row);
  }
  catalog.school_records.forEach(add);
  // Prefer a coded record over a name-only contact, regardless of page order.
  for (const client of [...clients].sort((a, b) => Number(!!b.semel_mosad) - Number(!!a.semel_mosad))) {
    const name = text(client.school_name);
    const authorityName = text(client.authority_name);
    if (!name || !isClientSchool(client) || client.school_id || codes.has(text(client.semel_mosad))) continue;
    let authority = client.authority_id ? byAuthority.get(text(client.authority_id)) : byName.get(normalized(authorityName));
    if (!authority && !client.authority_id && authorityName) {
      authority = { id: 'name:' + authorityName, name: authorityName, directoryOnly: true };
      authorities.push(authority);
      byName.set(normalized(authorityName), authority);
    }
    if (!authority) continue;
    add({ authority_id: authority.id, authority: authority.name, name, value: name,
      school_id: null, semel_mosad: text(client.semel_mosad), source_id: text(client.source_id),
      selectionKey: client.semel_mosad ? 'semel:' + client.semel_mosad : 'contact:' + client.source_id });
  }
  const counts = new Map();
  for (const row of schools) {
    const key = localKey(row.authority_id, row.name);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const records = schools.map(row => counts.get(localKey(row.authority_id, row.name)) > 1
    ? { ...row, label: row.name + ' (' + (row.semel_mosad || row.school_id || row.source_id) + ')' } : row);
  const namesList = authorities.map(row => row.name);
  return { school_records: records, authority_records: authorities, authority: namesList, authorities: namesList };
}

export function matchesClientSchool(client, activity) {
  if (!isClientSchool(client) || client.school_id || !text(client.school_name) || text(client.school_name) !== text(activity.school)) return false;
  if (text(client.semel_mosad) !== text(activity.directorySemel)) return false;
  return client.authority_id
    ? text(client.authority_id) === text(activity.authority_id)
    : !!normalized(client.authority_name) && normalized(client.authority_name) === normalized(activity.authority);
}
