import { parseGoogleRouteMetrics } from './route-metrics.js';
import { selectPendingRouteBatch } from './pending-batch.js';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  cacheKey as sharedCacheKey,
  createRouteMetrics,
  demandSchoolIdSet,
  filterPairsByDemandLinks,
  filterSchoolPairsByDemandSchools,
  isSuspectBlocked,
  isUsableCachedRoute,
  noteCacheHit,
  noteCacheMiss,
  noteGoogleCall,
  routeFlightKey,
  withRouteSingleflight
} from '../_shared/travel-cache-contract.js';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json'
};

const PERMANENT_CACHE_EXPIRES_AT = '9999-12-31T23:59:59.999Z';
const DEFAULT_BATCH_LIMIT = 50;
const MAX_BATCH_LIMIT = 50;
const BATCH_CONCURRENCY = 8;

type DbClient = ReturnType<typeof createClient>;
type BuildScope = 'instructor_school' | 'school_school' | 'all' | 'payroll_month';
type OriginType = 'instructor' | 'school' | 'location';

type SchoolRow = {
  authority_id: number | null;
  authority_name: string;
  school_id: number | null;
  school_name: string;
  address: string;
  entity_key: string;
};

type InstructorRow = {
  emp_id: number;
  address: string;
};

type TravelPair = {
  pair_kind: 'instructor_school' | 'school_school' | 'instructor_location' | 'location_location';
  origin_type: OriginType;
  destination_type: 'school' | 'location';
  origin_instructor_emp_id: number | null;
  origin_school_id: number | null;
  destination_school_id: number | null;
  authority_id: number | null;
  origin_address: string;
  destination_address: string;
  query_origin_address: string;
  query_destination_address: string;
  origin_key: string;
  destination_key: string;
  origin_entity_key: string;
  destination_entity_key: string;
  origin_name?: string;
  destination_name?: string;
};

type FailureRow = {
  entity_type: string;
  entity_id: string;
  reason: string;
  origin_name?: string;
  destination_name?: string;
};

type BuildCursor = {
  phase: 'instructor_school' | 'school_school';
  offset: number;
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

const cacheKey = (value: string) => sharedCacheKey(value);

type RouteCoordinate = { latitude: number; longitude: number };
type RouteCoordinates = { origin?: RouteCoordinate; destination?: RouteCoordinate };

const coordinateText = (point: RouteCoordinate) => `${point.latitude},${point.longitude}`;

async function computeRouteDeduped(
  origin: string,
  destination: string,
  key: string,
  metrics?: ReturnType<typeof createRouteMetrics>,
  coordinates?: RouteCoordinates
) {
  // Database-First callers must check cache before this. Singleflight collapses
  // concurrent Google requests for the same directed query string.
  const flightOrigin = coordinates?.origin ? `coordinate:${coordinateText(coordinates.origin)}` : origin;
  const flightDestination = coordinates?.destination ? `coordinate:${coordinateText(coordinates.destination)}` : destination;
  return withRouteSingleflight(routeFlightKey(flightOrigin, flightDestination), async () => {
    noteGoogleCall(metrics);
    return computeRoute(origin, destination, key, coordinates);
  });
}

function localityCompareKey(value: string) {
  const normalized = value
    .toLowerCase()
    .replace(/[\u05be\u2010-\u2015\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized === 'דלית אל כרמל' ? 'דאלית אל כרמל' : normalized;
}

function isSamePlace(origin: string, destination: string) {
  return !!origin && !!destination && localityCompareKey(origin) === localityCompareKey(destination);
}

function text(value: unknown) {
  return String(value ?? '').trim();
}

function canonicalIsraeliRouteAddress(value: unknown) {
  const raw = text(value);
  const normalized = raw.toLowerCase()
    .replace(/[\u05be\u2010-\u2015\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    /אבו\s+(?:קרינאת|קריאנת|קורינאת)/.test(normalized)
    || /abu\s+(?:qrenat|qrinat|qurenat|qrein[a]?t|karinat|korinat)/i.test(raw)
  ) {
    return 'אבו קרינאת, מועצה אזורית נווה מדבר';
  }
  return raw;
}

function buildGoogleAddressQuery(parts: {
  schoolName?: string;
  address?: string;
  authorityName?: string;
}) {
  // Partial addresses without a house number are still sent to Google — do not reject them.
  const chunks = [parts.schoolName, canonicalIsraeliRouteAddress(parts.address), parts.authorityName, 'ישראל']
    .map((part) => text(part))
    .filter(Boolean);
  const unique: string[] = [];
  for (const chunk of chunks) {
    if (!unique.some((existing) => cacheKey(existing) === cacheKey(chunk))) unique.push(chunk);
  }
  return unique.join(', ');
}

function schoolEntityKey(school: { school_id?: number | null; authority_name?: string; school_name?: string; address?: string }) {
  if (school.school_id != null && Number.isFinite(Number(school.school_id))) {
    return `school_id:${Number(school.school_id)}`;
  }
  return [
    'school_ref',
    cacheKey(school.authority_name || ''),
    cacheKey(school.school_name || ''),
    cacheKey(school.address || '')
  ].join('|');
}

function instructorEntityKey(empId: number) {
  return `instructor:${empId}`;
}

function preferSchoolRow(current: SchoolRow, candidate: SchoolRow) {
  const currentAuthority = current.authority_id != null ? 1 : 0;
  const candidateAuthority = candidate.authority_id != null ? 1 : 0;
  if (candidateAuthority !== currentAuthority) return candidateAuthority > currentAuthority ? candidate : current;
  if (text(candidate.address).length !== text(current.address).length) {
    return text(candidate.address).length > text(current.address).length ? candidate : current;
  }
  return current;
}

function dedupeAuthoritySchools(schools: SchoolRow[]) {
  const byKey = new Map<string, SchoolRow>();
  let duplicateCount = 0;
  for (const school of schools) {
    if (!text(school.address)) continue;
    const key = school.entity_key || schoolEntityKey(school);
    if (byKey.has(key)) {
      duplicateCount += 1;
      byKey.set(key, preferSchoolRow(byKey.get(key)!, school));
      continue;
    }
    byKey.set(key, school);
  }
  return { schools: [...byKey.values()], duplicateCount };
}

async function computeRoute(origin: string, destination: string, key: string, coordinates?: RouteCoordinates) {
  // A provider failure must never be written to the cache as a valid route.
  // Classify failures so callers can decide whether to retry or fix inputs.
  let google: Response;
  try {
    google = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.legs.startLocation,routes.legs.endLocation'
      },
      body: JSON.stringify({
        origin: coordinates?.origin ? { location: { latLng: coordinates.origin } } : { address: origin },
        destination: coordinates?.destination ? { location: { latLng: coordinates.destination } } : { address: destination },
        travelMode: 'DRIVE'
      }),
      signal: AbortSignal.timeout(20000)
    });
  } catch (error) {
    console.error('scheduling_route_provider_network', error instanceof Error ? error.name : 'unknown');
    return { ok: false as const, reason: 'route_service_unavailable' };
  }
  if (!google.ok) {
    const status = google.status;
    const reason = status === 429 ? 'route_provider_rate_limited'
      : status === 403 || status === 401 ? 'route_provider_authorization_failed'
      : status === 400 ? 'missing_or_invalid_locations'
      : status === 404 ? 'route_not_found'
      : 'route_service_unavailable';
    console.error('scheduling_route_provider_http', status, reason);
    return { ok: false as const, reason };
  }
  try {
    const route = (await google.json())?.routes?.[0];
    const metrics = parseGoogleRouteMetrics(route);
    if (!metrics) {
      const zero = !!route && (route.distanceMeters === 0 || route.duration === '0s');
      return { ok: false as const, reason: 'route_not_found', zero };
    }
    return { ok: true as const, ...metrics };
  } catch {
    return { ok: false as const, reason: 'route_data_invalid' };
  }
}

function emptyStats() {
  return {
    required_count: 0,
    existing_count: 0,
    missing_count: 0,
    refresh_required_count: 0,
    total_count: 0,
    processed_count: 0,
    inserted_count: 0,
    renewed_count: 0,
    already_valid_count: 0,
    skipped_count: 0,
    skipped_instructors_missing_address_count: 0,
    failed_count: 0,
    remaining_count: 0,
    done: false,
    failures: [] as FailureRow[],
    next_cursor: null as string | null,
    scope: 'all' as BuildScope,
    phase: null as BuildCursor['phase'] | null,
    month: '',
    relevant_meeting_count: 0,
    relevant_instructor_count: 0,
    relevant_location_count: 0,
    unresolved_location_count: 0,
    ambiguous_location_count: 0,
    missing_instructor_address_count: 0,
    exceptions: [] as Array<{ activity_id: string; date: string; authority: string; school: string; reason: string }>
  };
}

function encodeCursor(cursor: BuildCursor) {
  return `${cursor.phase}:${cursor.offset}`;
}

function decodeCursor(raw: unknown, fallbackPhase: BuildCursor['phase']): BuildCursor {
  const value = text(raw);
  if (!value) return { phase: fallbackPhase, offset: 0 };
  const match = /^(instructor_school|school_school):(\d+)$/.exec(value);
  if (!match) return { phase: fallbackPhase, offset: 0 };
  return { phase: match[1] as BuildCursor['phase'], offset: Number(match[2]) || 0 };
}

function pairSortKey(pair: TravelPair) {
  return [
    pair.pair_kind,
    pair.authority_id ?? '',
    pair.origin_instructor_emp_id ?? '',
    pair.origin_school_id ?? '',
    pair.destination_school_id ?? '',
    pair.origin_key,
    pair.destination_key
  ].join('|');
}

function dedupeTravelPairs(pairs: TravelPair[]) {
  const byRoute = new Map<string, TravelPair>();
  for (const pair of pairs) {
    const key = `${pair.origin_key}->${pair.destination_key}`;
    if (!byRoute.has(key)) byRoute.set(key, pair);
  }
  return [...byRoute.values()].sort((a, b) => pairSortKey(a).localeCompare(pairSortKey(b)));
}

function buildInstructorSchoolPairs(instructors: InstructorRow[], schools: SchoolRow[]): TravelPair[] {
  const { schools: uniqueSchools } = dedupeAuthoritySchools(schools);
  const pairs: TravelPair[] = [];
  for (const instructor of instructors) {
    const originAddress = text(instructor.address);
    if (!originAddress) continue;
    const originEntityKey = instructorEntityKey(instructor.emp_id);
    for (const school of uniqueSchools) {
      const destinationAddress = text(school.address);
      if (!destinationAddress) continue;
      pairs.push({
        pair_kind: 'instructor_school',
        origin_type: 'instructor',
        destination_type: 'school',
        origin_instructor_emp_id: instructor.emp_id,
        origin_school_id: null,
        destination_school_id: school.school_id,
        authority_id: school.authority_id,
        origin_address: originAddress,
        destination_address: destinationAddress,
        query_origin_address: buildGoogleAddressQuery({ address: originAddress }),
        query_destination_address: buildGoogleAddressQuery({
          schoolName: school.school_name,
          address: destinationAddress,
          authorityName: school.authority_name
        }),
        origin_key: cacheKey(originAddress),
        destination_key: cacheKey(destinationAddress),
        origin_entity_key: originEntityKey,
        destination_entity_key: school.entity_key || schoolEntityKey(school),
        destination_name: text(school.school_name)
      });
    }
  }
  return pairs.sort((a, b) => pairSortKey(a).localeCompare(pairSortKey(b)));
}

function buildSchoolSchoolPairs(schools: SchoolRow[]): TravelPair[] {
  const { schools: uniqueSchools } = dedupeAuthoritySchools(schools);
  const groups = new Map<string, SchoolRow[]>();
  for (const school of uniqueSchools) {
    const address = text(school.address);
    if (!address) continue;
    const groupKey = school.authority_id != null
      ? `id:${school.authority_id}`
      : `name:${cacheKey(school.authority_name || '')}`;
    if (!groupKey || groupKey === 'id:null' || groupKey === 'name:') continue;
    const list = groups.get(groupKey) || [];
    list.push(school);
    groups.set(groupKey, list);
  }

  const pairs: TravelPair[] = [];
  for (const [, list] of groups) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = 0; j < list.length; j += 1) {
        if (i === j) continue;
        const origin = list[i];
        const destination = list[j];
        const originEntity = origin.entity_key || schoolEntityKey(origin);
        const destinationEntity = destination.entity_key || schoolEntityKey(destination);
        // Never pair a school with itself by id or by stable entity key.
        if (originEntity === destinationEntity) continue;
        if (
          origin.school_id != null
          && destination.school_id != null
          && origin.school_id === destination.school_id
        ) continue;
        const originAddress = text(origin.address);
        const destinationAddress = text(destination.address);
        if (!originAddress || !destinationAddress) continue;
        pairs.push({
          pair_kind: 'school_school',
          origin_type: 'school',
          destination_type: 'school',
          origin_instructor_emp_id: null,
          origin_school_id: origin.school_id,
          destination_school_id: destination.school_id,
          authority_id: origin.authority_id,
          origin_address: originAddress,
          destination_address: destinationAddress,
          query_origin_address: buildGoogleAddressQuery({
            schoolName: origin.school_name,
            address: originAddress,
            authorityName: origin.authority_name
          }),
          query_destination_address: buildGoogleAddressQuery({
            schoolName: destination.school_name,
            address: destinationAddress,
            authorityName: destination.authority_name
          }),
          origin_key: cacheKey(originAddress),
          destination_key: cacheKey(destinationAddress),
          origin_entity_key: originEntity,
          destination_entity_key: destinationEntity,
          origin_name: text(origin.school_name),
          destination_name: text(destination.school_name)
        });
      }
    }
  }
  return pairs.sort((a, b) => pairSortKey(a).localeCompare(pairSortKey(b)));
}

function failureForPair(pair: TravelPair, reason: string): FailureRow {
  return {
    entity_type: pair.pair_kind,
    entity_id: `${pair.origin_entity_key}->${pair.destination_entity_key}`,
    reason,
    ...(pair.origin_name ? { origin_name: pair.origin_name } : {}),
    ...(pair.destination_name ? { destination_name: pair.destination_name } : {})
  };
}

function cacheRowPayload(pair: TravelPair, distanceKm: number, durationMinutes: number, provider: string) {
  const now = Date.now();
  return {
    origin_key: pair.origin_key,
    destination_key: pair.destination_key,
    distance_km: distanceKm,
    duration_minutes: durationMinutes,
    provider,
    calculated_at: new Date(now).toISOString(),
    expires_at: PERMANENT_CACHE_EXPIRES_AT,
    authority_id: pair.authority_id,
    origin_school_id: pair.origin_school_id,
    destination_school_id: pair.destination_school_id,
    origin_address: pair.origin_address,
    destination_address: pair.destination_address,
    origin_type: pair.origin_type,
    destination_type: pair.destination_type,
    origin_instructor_emp_id: pair.origin_instructor_emp_id,
    query_origin_address: pair.query_origin_address,
    query_destination_address: pair.query_destination_address,
    origin_entity_key: pair.origin_entity_key,
    destination_entity_key: pair.destination_entity_key
  };
}

function addressesMatch(cached: Record<string, unknown> | null | undefined, pair: TravelPair) {
  if (!cached) return false;
  return text(cached.origin_address) === pair.origin_address
    && text(cached.destination_address) === pair.destination_address;
}

function isFiniteMetric(value: unknown) {
  // Reject null/'' explicitly — Number(null) is 0 and must not count as a valid metric.
  if (value == null || value === '') return false;
  return Number.isFinite(Number(value));
}

function hasUsableMetrics(cached: Record<string, unknown> | null | undefined, pair?: TravelPair) {
  if (isSuspectBlocked(cached)) return false;
  const origin = pair?.origin_address || text(cached?.origin_address) || text(cached?.origin_key);
  const destination = pair?.destination_address || text(cached?.destination_address) || text(cached?.destination_key);
  return isUsableCachedRoute(cached as Record<string, unknown>, origin, destination, {
    sameLocation: pair
      ? isSamePlace(pair.origin_address, pair.destination_address)
      : isSamePlace(origin, destination)
  });
}

function needsRefresh(cached: Record<string, unknown> | null | undefined, now = Date.now()) {
  const expiresAt = new Date(String(cached?.expires_at || '')).getTime();
  return !Number.isFinite(expiresAt) || expiresAt <= now;
}

function schoolIdentityConflict(cached: Record<string, unknown> | null | undefined, pair: TravelPair) {
  if (!cached) return false;
  const recordedOrigin = cached.origin_school_id == null ? null : Number(cached.origin_school_id);
  const recordedDestination = cached.destination_school_id == null ? null : Number(cached.destination_school_id);
  return (
    (recordedOrigin != null && pair.origin_school_id != null && recordedOrigin !== pair.origin_school_id) ||
    (recordedDestination != null && pair.destination_school_id != null && recordedDestination !== pair.destination_school_id) ||
    (!!cached.origin_entity_key && !!pair.origin_entity_key &&
      String(cached.origin_entity_key).startsWith('school_id:') &&
      String(pair.origin_entity_key).startsWith('school_id:') &&
      String(cached.origin_entity_key) !== pair.origin_entity_key) ||
    (!!cached.destination_entity_key && !!pair.destination_entity_key &&
      String(cached.destination_entity_key).startsWith('school_id:') &&
      String(pair.destination_entity_key).startsWith('school_id:') &&
      String(cached.destination_entity_key) !== pair.destination_entity_key)
  );
}
function isUsableForPair(cached: Record<string, unknown> | null | undefined, pair: TravelPair) {
  return !!cached && !schoolIdentityConflict(cached, pair)
    && addressesMatch(cached, pair) && hasUsableMetrics(cached, pair);
}

function isCacheValid(cached: Record<string, unknown> | null | undefined, pair: TravelPair) {
  return isUsableForPair(cached, pair) && !needsRefresh(cached);
}

// Single-pair lookup: only treat a row as a hit when it is unexpired, numeric, and
// (when address fields are present) matches the requested origin/destination.
function isLookupCacheValid(
  cached: Record<string, unknown> | null | undefined,
  origin: string,
  destination: string,
  now = Date.now()
) {
  if (!cached) return false;
  const cachedOrigin = text(cached.origin_address);
  const cachedDestination = text(cached.destination_address);
  if (cachedOrigin && cachedOrigin !== origin) return false;
  if (cachedDestination && cachedDestination !== destination) return false;
  return hasUsableMetrics(cached) && !needsRefresh(cached, now);
}

async function findCachedByEntities(db: DbClient, pair: TravelPair) {
  // Stable identity uses entity keys so schools without school_id still match on rerun.
  // Never call .eq('*_school_id', null) — Supabase requires .is(..., null) for NULL, and
  // entity keys already cover that case.
  if (pair.origin_entity_key && pair.destination_entity_key) {
    const { data, error } = await db
      .from('scheduling_travel_cache')
      .select('*')
      .eq('origin_entity_key', pair.origin_entity_key)
      .eq('destination_entity_key', pair.destination_entity_key)
      .limit(5);
    if (error) return { error, rows: [] as Record<string, unknown>[] };
    if ((data || []).length) return { error: null, rows: (data || []) as Record<string, unknown>[] };
  }

  if (
    pair.pair_kind === 'instructor_school'
    && pair.origin_instructor_emp_id != null
    && pair.destination_school_id != null
  ) {
    const { data, error } = await db
      .from('scheduling_travel_cache')
      .select('*')
      .eq('origin_type', 'instructor')
      .eq('origin_instructor_emp_id', pair.origin_instructor_emp_id)
      .eq('destination_school_id', pair.destination_school_id)
      .limit(5);
    if (error) return { error, rows: [] as Record<string, unknown>[] };
    if ((data || []).length) return { error: null, rows: (data || []) as Record<string, unknown>[] };
  }

  if (
    pair.pair_kind === 'school_school'
    && pair.origin_school_id != null
    && pair.destination_school_id != null
  ) {
    const { data, error } = await db
      .from('scheduling_travel_cache')
      .select('*')
      .eq('origin_type', 'school')
      .eq('destination_type', 'school')
      .eq('origin_school_id', pair.origin_school_id)
      .eq('destination_school_id', pair.destination_school_id)
      .limit(5);
    if (error) return { error, rows: [] as Record<string, unknown>[] };
    if ((data || []).length) return { error: null, rows: (data || []) as Record<string, unknown>[] };
  }

  const { data, error } = await db
    .from('scheduling_travel_cache')
    .select('*')
    .eq('origin_key', pair.origin_key)
    .eq('destination_key', pair.destination_key)
    .limit(5);
  if (error) return { error, rows: [] as Record<string, unknown>[] };
  return { error: null, rows: (data || []) as Record<string, unknown>[] };
}

async function replaceCacheRow(db: DbClient, pair: TravelPair, row: Record<string, unknown>) {
  const existing = await findCachedByEntities(db, pair);
  if (existing.error) return { error: existing.error, inserted: false, renewed: false };

  const stale = existing.rows.filter((cached) => (
    text(cached.origin_key) !== pair.origin_key
    || text(cached.destination_key) !== pair.destination_key
  ));
  const hadMatchingKey = existing.rows.some((cached) => (
    text(cached.origin_key) === pair.origin_key
    && text(cached.destination_key) === pair.destination_key
  ));
  const hadAny = existing.rows.length > 0;

  const { error: upsertError } = await db.from('scheduling_travel_cache').upsert(row);
  if (upsertError) return { error: upsertError, inserted: false, renewed: false };

  // Address changes are fail-safe: the new route is persisted before an obsolete key is
  // retired. A failed Google call or failed upsert therefore cannot erase the last value.
  for (const old of stale) {
    // Preserve independently reviewed routes and quarantined records. They are
    // evidence of previous location decisions, not obsolete address aliases.
    const provider = text(old.provider);
    if (
      text(old.origin_key).startsWith('approved:')
      || text(old.destination_key).startsWith('approved:')
      || old.location_suspect === true
      || (provider && provider !== 'google' && provider !== 'google_verified_zero' && provider !== 'same_school')
      || isUsableForPair(old, pair)
    ) continue;
    await db
      .from('scheduling_travel_cache')
      .delete()
      .eq('origin_key', text(old.origin_key))
      .eq('destination_key', text(old.destination_key));
  }

  if (!hadAny) return { error: null, inserted: true, renewed: false };
  if (hadMatchingKey || stale.length) return { error: null, inserted: false, renewed: true };
  return { error: null, inserted: false, renewed: true };
}

async function loadAuthoritySchools(db: DbClient) {
  const { data, error } = await db.rpc('scheduling_authority_school_locations');
  if (error) return { error, schools: [] as SchoolRow[] };
  const schools: SchoolRow[] = [];
  for (const row of data || []) {
    const school_id = row.school_id == null ? null : Number(row.school_id);
    const address = text(row.address);
    const authority_name = text(row.authority_name);
    const school_name = text(row.school_name);
    schools.push({
      authority_id: row.authority_id == null ? null : Number(row.authority_id),
      authority_name,
      school_id: Number.isFinite(school_id as number) ? school_id : null,
      school_name,
      address,
      entity_key: schoolEntityKey({ school_id, authority_name, school_name, address })
    });
  }
  return { error: null, schools };
}

async function loadActiveInstructorsWithAddress(db: DbClient) {
  // Narrow SECURITY DEFINER RPC — never SELECT contacts_instructors directly.
  // RPC returns all active instructors; address may be null/empty.
  const { data, error } = await db.rpc('scheduling_active_instructor_locations');
  if (error) {
    return {
      error,
      instructors: [] as InstructorRow[],
      skippedEmptyAddress: 0,
      skippedFailures: [] as FailureRow[]
    };
  }

  const instructors: InstructorRow[] = [];
  const skippedFailures: FailureRow[] = [];
  for (const row of data || []) {
    const empId = Number(row.emp_id);
    if (!Number.isFinite(empId)) continue;
    const address = text(row.address);
    if (!address) {
      skippedFailures.push({
        entity_type: 'instructor',
        entity_id: instructorEntityKey(empId),
        reason: 'missing_address'
      });
      continue;
    }
    instructors.push({ emp_id: empId, address });
  }
  instructors.sort((a, b) => a.emp_id - b.emp_id);
  return {
    error: null,
    instructors,
    skippedEmptyAddress: skippedFailures.length,
    skippedFailures
  };
}

const PAYROLL_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const PAYROLL_SKIPPED_STATUSES = new Set([
  'בוטל', 'cancelled', 'canceled', 'מבוטל', 'נמחק', 'deleted'
]);

function parsePayrollMonth(value: unknown) {
  const match = text(value).match(PAYROLL_MONTH_RE);
  return match ? `${match[1]}-${match[2]}` : '';
}

function payrollMonthRange(month: string) {
  const parsed = parsePayrollMonth(month);
  if (!parsed) return null;
  const [year, monthNum] = parsed.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  return {
    month: parsed,
    fromDate: `${parsed}-01`,
    toDate: `${parsed}-${String(lastDay).padStart(2, '0')}`
  };
}

function isoDate(value: unknown) {
  const date = text(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

function numericEmpId(value: unknown) {
  const id = Number(text(value));
  return Number.isInteger(id) && id > 0 ? id : null;
}

function streetAddress(...candidates: unknown[]) {
  for (const candidate of candidates) {
    const address = text(candidate);
    if (address) return address;
  }
  return '';
}

function isRemotePayrollActivity(activity: Record<string, unknown>) {
  if ((text(activity.activity_type) === 'הכשרה' && activity.training_mode === 'online')
    || (text(activity.activity_type) === 'תפעול' && activity.operation_meeting_mode === 'online')) return true;
  const haystack = `${text(activity.school)} ${text(activity.activity_name || activity.program_name || activity.name)}`;
  return /zoom|זום/u.test(haystack.toLocaleLowerCase('he-IL'));
}

function isSkippedPayrollActivityStatus(activity: Record<string, unknown>) {
  return PAYROLL_SKIPPED_STATUSES.has(text(activity.status || activity.activity_status).toLocaleLowerCase('he-IL'));
}

function assignedPayrollEmpIds(activity: Record<string, unknown>) {
  return [...new Set([numericEmpId(activity.emp_id), numericEmpId(activity.emp_id_2)].filter((id): id is number => id != null))];
}

function payrollActivityMeetings(activity: Record<string, unknown>, cancelled: Set<string>) {
  if (Array.isArray(activity.meetings)) {
    return (activity.meetings as unknown[])
      .map((meeting) => typeof meeting === 'string'
        ? { date: isoDate(meeting), start_time: text(activity.start_time) }
        : { date: isoDate((meeting as Record<string, unknown>)?.date), start_time: text((meeting as Record<string, unknown>)?.start_time || activity.start_time) })
      .filter((meeting) => meeting.date && !cancelled.has(meeting.date));
  }
  const rows = [];
  for (let index = 1; index <= 35; index += 1) {
    const date = isoDate(activity[`date_${index}`]);
    if (!date || cancelled.has(date)) continue;
    rows.push({ date, start_time: text(activity.start_time) });
  }
  return rows;
}

type PayrollSchool = SchoolRow;
type PayrollLocation = PayrollSchool & { location_type: 'school' | 'location' };

function buildPayrollSchoolCatalog(schools: Record<string, unknown>[], contactSchools: Record<string, unknown>[]) {
  const bySchoolId = new Map<number, PayrollSchool>();
  const byAuthorityAndName = new Map<string, PayrollSchool[]>();

  const rememberName = (school: PayrollSchool) => {
    const key = `${cacheKey(school.authority_name || '')}|${cacheKey(school.school_name || '')}`;
    if (key === '|') return;
    const list = byAuthorityAndName.get(key) || [];
    if (!list.some((row) => row.school_id === school.school_id && row.entity_key === school.entity_key)) {
      list.push(school);
      byAuthorityAndName.set(key, list);
    }
  };

  for (const row of schools) {
    const schoolIdRaw = row.school_id == null && row.id == null ? null : Number(row.school_id ?? row.id);
    const school: PayrollSchool = {
      authority_id: row.authority_id == null ? null : Number(row.authority_id),
      authority_name: text(row.authority_name || row.authority),
      school_id: Number.isFinite(schoolIdRaw as number) ? Number(schoolIdRaw) : null,
      school_name: text(row.school_name || row.school),
      address: streetAddress(row.address, row.institution_address, row.mailing_address),
      entity_key: ''
    };
    school.entity_key = schoolEntityKey(school);
    if (school.school_id != null) {
      const current = bySchoolId.get(school.school_id);
      if (!current || text(school.address).length > text(current.address).length) {
        bySchoolId.set(school.school_id, school);
      }
    }
    rememberName(school);
  }

  for (const row of contactSchools) {
    const schoolId = row.school_id == null ? null : Number(row.school_id);
    const address = streetAddress(row.address);
    if (schoolId == null || !Number.isFinite(schoolId) || !address) continue;
    const current = bySchoolId.get(schoolId);
    if (current && !text(current.address)) {
      current.address = address;
      current.entity_key = schoolEntityKey(current);
    }
  }

  return { bySchoolId, byAuthorityAndName };
}

function resolvePayrollActivitySchool(
  activity: Record<string, unknown>,
  catalog: ReturnType<typeof buildPayrollSchoolCatalog>
) {
  const schoolId = activity.school_id == null ? null : Number(activity.school_id);
  if (schoolId != null && Number.isFinite(schoolId) && catalog.bySchoolId.has(schoolId)) {
    const school = catalog.bySchoolId.get(schoolId)!;
    if (!text(school.address)) return { status: 'unresolved' as const, reason: 'missing_school_address', school: null };
    return { status: 'resolved' as const, reason: '', school };
  }
  const key = `${cacheKey(text(activity.authority || activity.authority_name))}|${cacheKey(text(activity.school))}`;
  const matches = key === '|' ? [] : (catalog.byAuthorityAndName.get(key) || []);
  const unique: PayrollSchool[] = [];
  for (const school of matches) {
    const id = school.school_id ?? school.entity_key;
    if (!unique.some((row) => (row.school_id ?? row.entity_key) === id)) unique.push(school);
  }
  if (unique.length === 1) {
    if (!text(unique[0].address)) return { status: 'unresolved' as const, reason: 'missing_school_address', school: null };
    return { status: 'resolved' as const, reason: '', school: unique[0] };
  }
  if (unique.length > 1) return { status: 'ambiguous' as const, reason: 'ambiguous', school: null };
  return { status: 'unresolved' as const, reason: 'unresolved', school: null };
}

function payrollInstructorSchoolPair(instructor: InstructorRow, school: PayrollSchool): TravelPair | null {
  const originAddress = text(instructor.address);
  const destinationAddress = text(school.address);
  if (!originAddress || !destinationAddress) return null;
  return {
    pair_kind: 'instructor_school',
    origin_type: 'instructor',
    destination_type: 'school',
    origin_instructor_emp_id: instructor.emp_id,
    origin_school_id: null,
    destination_school_id: school.school_id,
    authority_id: school.authority_id,
    origin_address: originAddress,
    destination_address: destinationAddress,
    query_origin_address: originAddress,
    query_destination_address: buildGoogleAddressQuery({
      schoolName: school.school_name,
      address: destinationAddress,
      authorityName: school.authority_name
    }),
    origin_key: cacheKey(originAddress),
    destination_key: cacheKey(destinationAddress),
    origin_entity_key: instructorEntityKey(instructor.emp_id),
    destination_entity_key: school.entity_key || schoolEntityKey(school)
  };
}

// Keep the reverse journey tied to the same *qualified* geographic endpoints.
// A bare street name such as "שבזי 9" must never become the Google origin.
function reversePayrollPair(pair: TravelPair | null): TravelPair | null {
  if (!pair) return null;
  return {
    ...pair,
    origin_type: pair.destination_type,
    destination_type: pair.origin_type,
    origin_school_id: pair.destination_school_id,
    destination_school_id: pair.origin_school_id,
    origin_address: pair.destination_address,
    destination_address: pair.origin_address,
    query_origin_address: pair.query_destination_address,
    query_destination_address: pair.query_origin_address,
    origin_key: pair.destination_key,
    destination_key: pair.origin_key,
    origin_entity_key: pair.destination_entity_key,
    destination_entity_key: pair.origin_entity_key
  };
}

function payrollSchoolSchoolPair(origin: PayrollSchool, destination: PayrollSchool): TravelPair | null {
  const originAddress = text(origin.address);
  const destinationAddress = text(destination.address);
  if (!originAddress || !destinationAddress) return null;
  const originEntity = origin.entity_key || schoolEntityKey(origin);
  const destinationEntity = destination.entity_key || schoolEntityKey(destination);
  if (originEntity === destinationEntity) return null;
  if (origin.school_id != null && destination.school_id != null && origin.school_id === destination.school_id) return null;
  return {
    pair_kind: 'school_school',
    origin_type: 'school',
    destination_type: 'school',
    origin_instructor_emp_id: null,
    origin_school_id: origin.school_id,
    destination_school_id: destination.school_id,
    authority_id: origin.authority_id,
    origin_address: originAddress,
    destination_address: destinationAddress,
    query_origin_address: buildGoogleAddressQuery({
      schoolName: origin.school_name,
      address: originAddress,
      authorityName: origin.authority_name
    }),
    query_destination_address: buildGoogleAddressQuery({
      schoolName: destination.school_name,
      address: destinationAddress,
      authorityName: destination.authority_name
    }),
    origin_key: cacheKey(originAddress),
    destination_key: cacheKey(destinationAddress),
    origin_entity_key: originEntity,
    destination_entity_key: destinationEntity
  };
}

function attendanceDestinationAddress(row: Record<string, unknown>) {
  const explicit = text(row.destination_address_snapshot);
  if (explicit) return explicit;
  // The training form used this legacy field for its venue. Read it only for
  // ordinary physical training; never infer a destination from a municipality.
  return text(row.activity_type) === 'הכשרה' && row.training_mode === 'physical'
    && !text(row.training_schedule_id) && row.school_id == null
    ? text(row.authority_name_snapshot) : '';
}

function genericLocationEntityKey(row: Record<string, unknown>) {
  const activityType = cacheKey(text(row.activity_type));
  const kind = activityType.includes('הכשרה')
    ? 'training'
    : activityType.includes('תפעול')
      ? 'operation'
      : 'external';
  const rawLabel = text(row.activity_name_snapshot || row.program_name || row.school_name_snapshot || kind);
  const label = cacheKey(rawLabel);
  const address = cacheKey(attendanceDestinationAddress(row));
  if (kind === 'training' && label.replace(/\s+/g, '') === 'הכשרתבסיס') return 'training:base_training';
  if (kind === 'operation') return `operation:${rawLabel.toLowerCase().trim()}`;
  return `location:${kind}:${label}:${address}`;
}

function genericAttendanceLocation(row: Record<string, unknown>): PayrollLocation | null {
  const address = attendanceDestinationAddress(row);
  if (!address) return null;
  return {
    authority_id: row.authority_id == null ? null : Number(row.authority_id),
    authority_name: text(row.authority_name_snapshot),
    school_id: null,
    school_name: text(row.activity_name_snapshot || row.program_name || row.school_name_snapshot || 'יעד חיצוני'),
    address,
    entity_key: genericLocationEntityKey(row),
    location_type: 'location'
  };
}

function schoolLocation(school: PayrollSchool): PayrollLocation {
  return { ...school, location_type: 'school' };
}

function payrollInstructorLocationPair(instructor: InstructorRow, location: PayrollLocation): TravelPair | null {
  if (location.location_type === 'school') return payrollInstructorSchoolPair(instructor, location);
  const originAddress = text(instructor.address);
  const destinationAddress = text(location.address);
  if (!originAddress || !destinationAddress) return null;
  return {
    pair_kind: 'instructor_location',
    origin_type: 'instructor',
    destination_type: 'location',
    origin_instructor_emp_id: instructor.emp_id,
    origin_school_id: null,
    destination_school_id: null,
    authority_id: location.authority_id,
    origin_address: originAddress,
    destination_address: destinationAddress,
    query_origin_address: originAddress,
    query_destination_address: destinationAddress,
    origin_key: cacheKey(originAddress),
    destination_key: cacheKey(destinationAddress),
    origin_entity_key: instructorEntityKey(instructor.emp_id),
    destination_entity_key: location.entity_key
  };
}

function payrollLocationLocationPair(origin: PayrollLocation, destination: PayrollLocation): TravelPair | null {
  if (origin.location_type === 'school' && destination.location_type === 'school') {
    return payrollSchoolSchoolPair(origin, destination);
  }
  const originAddress = text(origin.address);
  const destinationAddress = text(destination.address);
  if (!originAddress || !destinationAddress) return null;
  if (origin.entity_key === destination.entity_key || cacheKey(originAddress) === cacheKey(destinationAddress)) return null;
  return {
    pair_kind: 'location_location',
    origin_type: origin.location_type,
    destination_type: destination.location_type,
    origin_instructor_emp_id: null,
    origin_school_id: origin.location_type === 'school' ? origin.school_id : null,
    destination_school_id: destination.location_type === 'school' ? destination.school_id : null,
    authority_id: origin.authority_id,
    origin_address: originAddress,
    destination_address: destinationAddress,
    query_origin_address: origin.location_type === 'school'
      ? buildGoogleAddressQuery({ schoolName: origin.school_name, address: originAddress, authorityName: origin.authority_name })
      : originAddress,
    query_destination_address: destination.location_type === 'school'
      ? buildGoogleAddressQuery({ schoolName: destination.school_name, address: destinationAddress, authorityName: destination.authority_name })
      : destinationAddress,
    origin_key: cacheKey(originAddress),
    destination_key: cacheKey(destinationAddress),
    origin_entity_key: origin.entity_key,
    destination_entity_key: destination.entity_key
  };
}

async function loadAllRows(db: DbClient, table: string, columns: string) {
  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db.from(table).select(columns).range(from, from + pageSize - 1);
    if (error) return { error, rows };
    rows.push(...((data || []) as Record<string, unknown>[]));
    if ((data || []).length < pageSize) return { error: null, rows };
  }
}

const SCHEDULING_CACHE_BUILD_COLUMNS = [
  'origin_key',
  'destination_key',
  'distance_km',
  'duration_minutes',
  'origin_address',
  'destination_address',
  'origin_entity_key',
  'destination_entity_key',
  'origin_type',
  'destination_type',
  'origin_instructor_emp_id',
  'origin_school_id',
  'destination_school_id',
  'expires_at',
  'provider',
  'location_suspect',
  'query_origin_address',
  'query_destination_address'
].join(',');

async function loadPagedCacheRows(
  query: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>
) {
  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await query(from, from + pageSize - 1);
    if (error) return { error, rows };
    const batch = (data || []) as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < pageSize) return { error: null, rows };
  }
}

function addCacheRows(
  target: Map<string, Record<string, unknown>>,
  rows: Record<string, unknown>[]
) {
  for (const row of rows) {
    const originKey = text(row.origin_key);
    const destinationKey = text(row.destination_key);
    if (!originKey || !destinationKey) continue;
    target.set(`${originKey}->${destinationKey}`, row);
  }
}

function cacheLookupMaps(rows: Record<string, unknown>[]) {
  const byRoute = new Map<string, Record<string, unknown>>();
  const byEntityPair = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const originKey = text(row.origin_key);
    const destinationKey = text(row.destination_key);
    if (originKey && destinationKey) byRoute.set(`${originKey}->${destinationKey}`, row);
    const originEntity = text(row.origin_entity_key);
    const destinationEntity = text(row.destination_entity_key);
    if (originEntity && destinationEntity) {
      const lookupKey = `${originEntity}->${destinationEntity}`;
      if (row.provider === 'google_approved_coordinates' || !byEntityPair.has(lookupKey)) {
        byEntityPair.set(lookupKey, row);
      }
    }
  }
  indexCacheEntityRows(byEntityPair, rows);
  return { byRoute, byEntityPair };
}

const cacheEntityRows = new WeakMap<
  Map<string, Record<string, unknown>>,
  Map<string, Record<string, unknown>[]>
>();

function indexCacheEntityRows(
  byEntityPair: Map<string, Record<string, unknown>>,
  rows: Record<string, unknown>[]
) {
  const index = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const origin = text(row.origin_entity_key);
    const destination = text(row.destination_entity_key);
    if (!origin || !destination) continue;
    const key = `${origin}->${destination}`;
    const list = index.get(key);
    if (list) list.push(row);
    else index.set(key, [row]);
  }
  cacheEntityRows.set(byEntityPair, index);
}

function isExactCacheKey(row: Record<string, unknown>, pair: TravelPair) {
  return text(row.origin_key) === pair.origin_key && text(row.destination_key) === pair.destination_key;
}

function reusableAlternative(row: Record<string, unknown> | null | undefined, pair: TravelPair) {
  if (!row || !isUsableForPair(row, pair)) return false;
  if (isExactCacheKey(row, pair)) return true;
  return !!pair.origin_entity_key && !!pair.destination_entity_key
    && text(row.origin_entity_key) === pair.origin_entity_key
    && text(row.destination_entity_key) === pair.destination_entity_key;
}

function cacheRowForPair(
  pair: TravelPair,
  byRoute: Map<string, Record<string, unknown>>,
  byEntityPair: Map<string, Record<string, unknown>>
) {
  const entityKey = `${pair.origin_entity_key}->${pair.destination_entity_key}`;
  const typed = byEntityPair.get(entityKey);
  const exact = byRoute.get(`${pair.origin_key}->${pair.destination_key}`);
  const selected = typed?.provider === 'google_approved_coordinates'
    ? typed
    : exact || typed || null;
  if (isUsableForPair(selected, pair)) return selected;

  // Duplicate entity rows must not hide another usable route for the same pair.
  // Keep the original selection whenever it is already usable.
  if (isSuspectBlocked(exact)) return selected;
  if (reusableAlternative(exact, pair)) return exact!;
  const alternatives = cacheEntityRows.get(byEntityPair)?.get(entityKey) || (typed ? [typed] : []);
  return alternatives.find((row) => reusableAlternative(row, pair)) || selected;
}

async function loadRelevantSchedulingCacheRows(
  db: DbClient,
  instructorPairs: TravelPair[],
  schoolPairs: TravelPair[]
) {
  // Maintenance used to page through the entire durable cache (including thousands
  // of historical/dynamic planning routes) on every coverage/build request. Start
  // with the indexed typed rows for the current maintenance universe instead.
  const byRoute = new Map<string, Record<string, unknown>>();
  const instructorIds = [...new Set(instructorPairs
    .map((pair) => pair.origin_instructor_emp_id)
    .filter((id): id is number => id != null))];
  const instructorSchoolIds = [...new Set(instructorPairs
    .map((pair) => pair.destination_school_id)
    .filter((id): id is number => id != null))];
  const schoolIds = [...new Set(schoolPairs.flatMap((pair) => [pair.origin_school_id, pair.destination_school_id])
    .filter((id): id is number => id != null))];

  const typedLoads: Array<Promise<{ error: unknown; rows: Record<string, unknown>[] }>> = [];
  if (instructorIds.length && instructorSchoolIds.length) {
    typedLoads.push(loadPagedCacheRows((from, to) => db
      .from('scheduling_travel_cache')
      .select(SCHEDULING_CACHE_BUILD_COLUMNS)
      .eq('origin_type', 'instructor')
      .eq('destination_type', 'school')
      .in('origin_instructor_emp_id', instructorIds)
      .in('destination_school_id', instructorSchoolIds)
      .range(from, to)));
  }
  if (schoolIds.length) {
    typedLoads.push(loadPagedCacheRows((from, to) => db
      .from('scheduling_travel_cache')
      .select(SCHEDULING_CACHE_BUILD_COLUMNS)
      .eq('origin_type', 'school')
      .eq('destination_type', 'school')
      .in('origin_school_id', schoolIds)
      .in('destination_school_id', schoolIds)
      .range(from, to)));
  }

  const typedResults = await Promise.all(typedLoads);
  const typedError = typedResults.find((result) => result.error)?.error || null;
  if (typedError) return { error: typedError, rows: [] as Record<string, unknown>[] };
  for (const result of typedResults) addCacheRows(byRoute, result.rows);

  const typedMaps = cacheLookupMaps([...byRoute.values()]);
  const unresolved = [...instructorPairs, ...schoolPairs].filter((pair) => !isUsableForPair(
    cacheRowForPair(pair, typedMaps.byRoute, typedMaps.byEntityPair),
    pair
  ));
  if (!unresolved.length) return { error: null, rows: [...byRoute.values()] };

  // Older cache rows predate provenance/entity columns. Do not rescan all legacy
  // rows: query only the exact route keys still unresolved after the indexed read.
  const destinationsByOrigin = new Map<string, Set<string>>();
  for (const pair of unresolved) {
    const destinations = destinationsByOrigin.get(pair.origin_key) || new Set<string>();
    destinations.add(pair.destination_key);
    destinationsByOrigin.set(pair.origin_key, destinations);
  }
  const exactLookups: Array<{ originKey: string; destinationKeys: string[] }> = [];
  for (const [originKey, destinations] of destinationsByOrigin) {
    const destinationKeys = [...destinations];
    for (let index = 0; index < destinationKeys.length; index += 20) {
      exactLookups.push({ originKey, destinationKeys: destinationKeys.slice(index, index + 20) });
    }
  }

  const legacyResults = await mapWithConcurrency(exactLookups, BATCH_CONCURRENCY, async (lookup) => {
    const { data, error } = await db
      .from('scheduling_travel_cache')
      .select(SCHEDULING_CACHE_BUILD_COLUMNS)
      .eq('origin_key', lookup.originKey)
      .in('destination_key', lookup.destinationKeys);
    return { data: (data || []) as Record<string, unknown>[], error };
  });
  const legacyError = legacyResults.find((result) => result.error)?.error || null;
  if (legacyError) return { error: legacyError, rows: [...byRoute.values()] };
  for (const result of legacyResults) addCacheRows(byRoute, result.data);
  return { error: null, rows: [...byRoute.values()] };
}

async function loadPayrollMonthPairs(db: DbClient, month: string, employeeIds: number[] = []) {
  const range = payrollMonthRange(month);
  if (!range) return { error: 'invalid_payroll_month' as const };
  const employeeFilter = new Set(employeeIds.filter((id) => Number.isInteger(id) && id > 0));
  const employeeAllowed = (empId: number) => employeeFilter.size === 0 || employeeFilter.has(empId);

  const dateColumns = Array.from({ length: 35 }, (_, index) => `date_${index + 1}`).join(',');
  const attendanceBaseQuery = db
    .from('attendance_records')
    .select('id,emp_id,activity_row_id,report_date,start_time,activity_type,activity_name_snapshot,authority_id,authority_name_snapshot,school_id,school_name_snapshot,program_name,destination_address_snapshot,generation_kind,training_mode,training_schedule_id,operation_meeting_mode')
    .gte('report_date', range.fromDate)
    .lte('report_date', range.toDate);
  const attendancePromise = employeeFilter.size
    ? attendanceBaseQuery.in('emp_id', [...employeeFilter])
    : attendanceBaseQuery;

  const [activitiesResult, cancellationsResult, schoolsResult, contactsResult, attendanceResult] = await Promise.all([
    loadAllRows(
      db,
      'activities',
      `row_id,emp_id,emp_id_2,school,school_id,authority,authority_id,activity_name,status,start_time,${dateColumns}`
    ),
    db.from('course_meeting_cancellations').select('activity_id,meeting_date').gte('meeting_date', range.fromDate).lte('meeting_date', range.toDate),
    loadAllRows(db, 'schools', 'id,school_name,authority,authority_id,institution_address,mailing_address'),
    loadAllRows(db, 'contacts_schools', 'school_id,address'),
    attendancePromise
  ]);

  if (activitiesResult.error) return { error: 'payroll_activity_lookup_failed' as const };
  if (cancellationsResult.error) return { error: 'payroll_activity_lookup_failed' as const };
  if (schoolsResult.error) return { error: 'payroll_school_catalog_lookup_failed' as const };
  if (contactsResult.error) return { error: 'payroll_school_catalog_lookup_failed' as const };
  if (attendanceResult.error) return { error: 'payroll_activity_lookup_failed' as const };

  const cancelledByActivity = new Map<string, Set<string>>();
  for (const row of cancellationsResult.data || []) {
    const id = text((row as Record<string, unknown>).activity_id);
    const date = isoDate((row as Record<string, unknown>).meeting_date);
    if (!id || !date) continue;
    if (!cancelledByActivity.has(id)) cancelledByActivity.set(id, new Set());
    cancelledByActivity.get(id)!.add(date);
  }

  const assignedIds = new Set<number>();
  for (const activity of activitiesResult.rows) {
    if (isSkippedPayrollActivityStatus(activity)) continue;
    const empIds = assignedPayrollEmpIds(activity).filter(employeeAllowed);
    if (!empIds.length) continue;
    const activityId = text(activity.row_id || activity.id);
    const cancelled = cancelledByActivity.get(activityId) || new Set<string>();
    const inMonth = payrollActivityMeetings(activity, cancelled)
      .some((meeting) => meeting.date >= range.fromDate && meeting.date <= range.toDate);
    if (!inMonth) continue;
    for (const empId of empIds) assignedIds.add(empId);
  }

  const attendanceRows = ((attendanceResult.data || []) as Record<string, unknown>[]).filter((row) => {
    const empId = numericEmpId(row.emp_id);
    if (!empId || !employeeAllowed(empId)) return false;
    if (text(row.generation_kind) === 'travel_time_cancellation') return false;
    if (/ביטול\s*זמן/u.test(text(row.activity_type))) return false;
    return true;
  });
  for (const row of attendanceRows) {
    const empId = numericEmpId(row.emp_id);
    if (empId) assignedIds.add(empId);
  }

  const instructorByEmpId = new Map<number, InstructorRow>();
  if (assignedIds.size) {
    const { data, error } = await db
      .from('contacts_instructors')
      .select('emp_id, address')
      .in('emp_id', [...assignedIds]);
    if (error) return { error: 'instructor_lookup_failed' as const };
    for (const row of data || []) {
      const empId = numericEmpId((row as Record<string, unknown>).emp_id);
      if (!empId) continue;
      instructorByEmpId.set(empId, { emp_id: empId, address: text((row as Record<string, unknown>).address) });
    }
  }

  const catalog = buildPayrollSchoolCatalog(schoolsResult.rows, contactsResult.rows);
  const activityByRowId = new Map(activitiesResult.rows
    .map((row) => [text(row.row_id || row.id), row] as const)
    .filter(([id]) => Boolean(id)));
  const exceptions: Array<{ activity_id: string; date: string; authority: string; school: string; reason: string }> = [];
  const missingInstructorIds = new Set<number>();
  const unresolvedActivities = new Set<string>();
  const ambiguousActivities = new Set<string>();
  const locations = new Map<string, PayrollSchool>();
  const instructorIds = new Set<number>();
  const dayStops = new Map<string, Array<{ empId: number; date: string; start_time: string; school: PayrollSchool; instructor?: InstructorRow }>>();
  let relevantMeetingCount = 0;

  for (const activity of activitiesResult.rows) {
    if (isSkippedPayrollActivityStatus(activity)) continue;
    const empIds = assignedPayrollEmpIds(activity).filter(employeeAllowed);
    if (!empIds.length) continue;
    const activityId = text(activity.row_id || activity.id);
    const cancelled = cancelledByActivity.get(activityId) || new Set<string>();
    const meetings = payrollActivityMeetings(activity, cancelled)
      .filter((meeting) => meeting.date >= range.fromDate && meeting.date <= range.toDate);
    if (!meetings.length) continue;
    relevantMeetingCount += meetings.length;
    for (const empId of empIds) instructorIds.add(empId);
    if (isRemotePayrollActivity(activity)) continue;

    const resolved = resolvePayrollActivitySchool(activity, catalog);
    if (resolved.status !== 'resolved' || !resolved.school) {
      if (resolved.status === 'ambiguous') ambiguousActivities.add(activityId);
      else unresolvedActivities.add(activityId);
      for (const meeting of meetings) {
        exceptions.push({
          activity_id: activityId,
          date: meeting.date,
          authority: text(activity.authority),
          school: text(activity.school),
          reason: resolved.reason
        });
      }
      continue;
    }

    const school = resolved.school;
    locations.set(school.entity_key || schoolEntityKey(school), school);
    for (const meeting of meetings) {
      for (const empId of empIds) {
        const instructor = instructorByEmpId.get(empId);
        if (!text(instructor?.address)) {
          missingInstructorIds.add(empId);
          exceptions.push({
            activity_id: activityId,
            date: meeting.date,
            authority: text(activity.authority),
            school: text(activity.school),
            reason: 'missing_instructor_address'
          });
        }
        const key = `${empId}|${meeting.date}`;
        const stops = dayStops.get(key) || [];
        stops.push({ empId, date: meeting.date, start_time: meeting.start_time, school, instructor });
        dayStops.set(key, stops);
      }
    }
  }

  const pairsByRoute = new Map<string, TravelPair>();
  const addPair = (pair: TravelPair | null) => {
    if (!pair) return;
    const key = `${pair.origin_key}->${pair.destination_key}`;
    if (!pairsByRoute.has(key)) pairsByRoute.set(key, pair);
  };

  for (const stops of dayStops.values()) {
    stops.sort((a, b) => a.start_time.localeCompare(b.start_time));
    const sequence: typeof stops = [];
    for (const stop of stops) {
      const last = sequence[sequence.length - 1];
      const key = stop.school.entity_key || schoolEntityKey(stop.school);
      if (last && (last.school.entity_key || schoolEntityKey(last.school)) === key) continue;
      sequence.push(stop);
    }
    if (!sequence.length) continue;
    const instructor = sequence[0].instructor;
    if (instructor) addPair(payrollInstructorSchoolPair(instructor, sequence[0].school));
    for (let index = 1; index < sequence.length; index += 1) {
      addPair(payrollSchoolSchoolPair(sequence[index - 1].school, sequence[index].school));
    }
    if (instructor) addPair(reversePayrollPair(payrollInstructorSchoolPair(instructor, sequence[sequence.length - 1].school)));
  }


  // Add the routes implied by the ACTUAL attendance day. This complements the
  // scheduled-month plan above and is the source of truth for attendance validation:
  // home -> first reported physical activity -> next activity -> ... -> home.
  const attendanceDayStops = new Map<string, Array<{
    empId: number;
    date: string;
    start_time: string;
    location: PayrollLocation;
    instructor?: InstructorRow;
  }>>();

  for (const row of attendanceRows) {
    const empId = numericEmpId(row.emp_id);
    const date = isoDate(row.report_date);
    if (!empId || !date) continue;
    instructorIds.add(empId);

    const linkedActivity = activityByRowId.get(text(row.activity_row_id)) || {};
    const schoolSource: Record<string, unknown> = {
      school_id: row.school_id ?? linkedActivity.school_id ?? null,
      authority_id: row.authority_id ?? linkedActivity.authority_id ?? null,
      authority: text(row.authority_name_snapshot || linkedActivity.authority),
      school: text(row.school_name_snapshot || linkedActivity.school)
    };
    const remoteProbe: Record<string, unknown> = {
      activity_type: row.activity_type,
      training_mode: row.training_mode,
      operation_meeting_mode: row.operation_meeting_mode,
      school: schoolSource.school,
      activity_name: text(row.activity_name_snapshot || row.program_name)
    };
    if (isRemotePayrollActivity(remoteProbe)) continue;

    const attendanceId = `attendance:${text(row.id) || `${empId}:${date}:${text(row.start_time)}`}`;
    const resolved = resolvePayrollActivitySchool(schoolSource, catalog);
    let location: PayrollLocation | null = resolved.status === 'resolved' && resolved.school
      ? schoolLocation(resolved.school)
      : genericAttendanceLocation(row);

    if (!location) {
      if (resolved.status === 'ambiguous') ambiguousActivities.add(attendanceId);
      else unresolvedActivities.add(attendanceId);
      exceptions.push({
        activity_id: attendanceId,
        date,
        authority: text(schoolSource.authority),
        school: text(schoolSource.school),
        reason: resolved.reason === 'unresolved' ? 'missing_destination_address' : resolved.reason
      });
      continue;
    }

    locations.set(location.entity_key, location);
    const instructor = instructorByEmpId.get(empId);
    if (!text(instructor?.address)) {
      missingInstructorIds.add(empId);
      exceptions.push({
        activity_id: attendanceId,
        date,
        authority: text(schoolSource.authority),
        school: text(location.school_name),
        reason: 'missing_instructor_address'
      });
    }

    const key = `${empId}|${date}`;
    const stops = attendanceDayStops.get(key) || [];
    stops.push({ empId, date, start_time: text(row.start_time), location, instructor });
    attendanceDayStops.set(key, stops);
  }

  for (const stops of attendanceDayStops.values()) {
    stops.sort((a, b) => a.start_time.localeCompare(b.start_time));
    const sequence: typeof stops = [];
    for (const stop of stops) {
      const last = sequence[sequence.length - 1];
      const key = stop.location.entity_key;
      if (last && last.location.entity_key === key) continue;
      sequence.push(stop);
    }
    if (!sequence.length) continue;
    const instructor = sequence[0].instructor;
    if (instructor) addPair(payrollInstructorLocationPair(instructor, sequence[0].location));
    for (let index = 1; index < sequence.length; index += 1) {
      addPair(payrollLocationLocationPair(sequence[index - 1].location, sequence[index].location));
    }
    if (instructor) addPair(reversePayrollPair(payrollInstructorLocationPair(instructor, sequence[sequence.length - 1].location)));
  }

  const uniqueExceptions = [];
  const seen = new Set<string>();
  for (const row of exceptions) {
    const key = `${row.activity_id}|${row.date}|${row.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueExceptions.push(row);
  }

  const failures: FailureRow[] = [...missingInstructorIds].slice(0, 50).map((empId) => ({
    entity_type: 'instructor',
    entity_id: instructorEntityKey(empId),
    reason: 'missing_address'
  }));

  return {
    error: null as const,
    pairs: [...pairsByRoute.values()].sort((a, b) => pairSortKey(a).localeCompare(pairSortKey(b))),
    failures,
    extras: {
      month: range.month,
      relevant_meeting_count: relevantMeetingCount,
      relevant_instructor_count: instructorIds.size,
      relevant_location_count: locations.size,
      missing_instructor_address_count: missingInstructorIds.size,
      unresolved_location_count: unresolvedActivities.size,
      ambiguous_location_count: ambiguousActivities.size,
      exceptions: uniqueExceptions.slice(0, 50)
    }
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  let active = 0;
  await new Promise<void>((resolve) => {
    const pump = () => {
      if (cursor >= items.length && active === 0) {
        resolve();
        return;
      }
      while (active < concurrency && cursor < items.length) {
        const index = cursor;
        const item = items[cursor];
        cursor += 1;
        active += 1;
        Promise.resolve()
          .then(() => worker(item))
          .then((value) => { results[index] = value; })
          .catch((error) => { results[index] = error; })
          .finally(() => {
            active -= 1;
            pump();
          });
      }
    };
    pump();
  });
  return results;
}

type PairOutcome = {
  dbError: { message?: string } | null;
  inserted?: boolean;
  renewed?: boolean;
  alreadyValid?: boolean;
  failed?: boolean;
  failure?: FailureRow | null;
};

async function inspectPair(db: DbClient, pair: TravelPair) {
  const existing = await findCachedByEntities(db, pair);
  if (existing.error) return { error: existing.error, pair, cached: null, state: 'missing' as const };
  const cached = existing.rows.find((row) => (
    text(row.origin_key) === pair.origin_key && text(row.destination_key) === pair.destination_key
  )) || null;
  if (!isUsableForPair(cached, pair)) return { error: null, pair, cached, state: 'missing' as const };
  return {
    error: null,
    pair,
    cached,
    state: needsRefresh(cached) ? 'refresh_required' as const : 'existing' as const
  };
}

function straightLineKm(origin: RouteCoordinate, destination: RouteCoordinate) {
  const toRad = (value: number) => value * Math.PI / 180;
  const dLat = toRad(destination.latitude - origin.latitude);
  const dLng = toRad(destination.longitude - origin.longitude);
  const lat1 = toRad(origin.latitude);
  const lat2 = toRad(destination.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// A cached route stays valid unless both endpoints have current approved
// coordinates, the stored route was not calculated from those coordinates,
// and its distance cannot describe a journey between them.
function cachedRouteConflictsWithApprovedPoints(
  cached: Record<string, unknown> | null | undefined,
  origin: RouteCoordinate | undefined,
  destination: RouteCoordinate | undefined
) {
  if (!cached || !origin || !destination) return false;
  if (
    text(cached.query_origin_address) === coordinateText(origin)
    && text(cached.query_destination_address) === coordinateText(destination)
  ) return false;
  const distance = Number(cached.distance_km);
  if (!Number.isFinite(distance) || distance <= 0) return false;
  const straight = straightLineKm(origin, destination);
  return straight < 2 && distance - straight > 10;
}

function validRouteCoordinate(latitude: unknown, longitude: unknown): RouteCoordinate | null {
  if (latitude == null || longitude == null || latitude === '' || longitude === '') return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && lat > 29 && lat < 34 && lng > 34 && lng < 36
    ? { latitude: lat, longitude: lng }
    : null;
}

function compactRouteQuery(query: string) {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const raw of query.split(',')) {
    const part = text(raw);
    const key = localityCompareKey(part);
    if (!part || seen.has(key)) continue;
    seen.add(key);
    parts.push(part);
  }
  return parts.join(', ');
}

type ApprovedRoutePoint = RouteCoordinate & { confirmed_at: string };

function createBuildLocationContext(db: DbClient, pairs: TravelPair[]) {
  let approvedPromise: Promise<{ error: unknown; points: Map<string, ApprovedRoutePoint> }> | null = null;
  let historyPromise: Promise<{ error: unknown; rows: Record<string, unknown>[] }> | null = null;
  const officialCache = new Map<number, Promise<RouteCoordinate | null>>();
  let officialBatch: Promise<Map<number, RouteCoordinate>> | null = null;

  const approved = () => {
    approvedPromise ||= (async () => {
      const points = new Map<string, ApprovedRoutePoint>();
      const keys = [...new Set(pairs.flatMap((pair) => [pair.origin_entity_key, pair.destination_entity_key]).filter(Boolean))];
      for (let i = 0; i < keys.length; i += 100) {
        const { data, error } = await db.from('scheduling_route_approved_points')
          .select('entity_key,latitude,longitude,confirmed_at')
          .in('entity_key', keys.slice(i, i + 100));
        if (error) return { error, points };
        for (const row of data || []) {
          const point = validRouteCoordinate(row.latitude, row.longitude);
          if (point) points.set(text(row.entity_key), { ...point, confirmed_at: text(row.confirmed_at) });
        }
      }
      return { error: null, points };
    })();
    return approvedPromise;
  };

  const history = () => {
    historyPromise ||= (async () => {
      const { data, error } = await db.from('scheduling_route_missing_queue')
        .select('review_evidence')
        .eq('status', 'resolved')
        .not('review_evidence', 'is', null)
        .limit(1000);
      return { error, rows: (data || []) as Record<string, unknown>[] };
    })();
    return historyPromise;
  };

  // Official institution coordinates are a last resort only after Google returns
  // zero for address-based routing. Existing approved points always take priority.
  const official = async (schoolId: number | null): Promise<RouteCoordinate | null> => {
    if (schoolId == null) return null;
    officialBatch ||= (async () => {
      const result = new Map<number, RouteCoordinate>();
      try {
        const ids = [...new Set(pairs.flatMap((pair) => [pair.origin_school_id, pair.destination_school_id])
          .filter((id): id is number => id != null))];
        const approvedResult = await approved();
        const missing = ids.filter((id) => !approvedResult.points.has(`school_id:${id}`));
        if (!missing.length) return result;
        const { data, error } = await db.from('schools').select('id,semel_mosad').in('id', missing);
        if (error) return result;
        const schools = (data || []).filter((row: Record<string, unknown>) => Number(row.semel_mosad) > 0);
        if (!schools.length) return result;
        const codes = [...new Set(schools.map((row: Record<string, unknown>) => String(row.semel_mosad)))];
        const url = new URL('https://data.gov.il/api/3/action/datastore_search');
        url.searchParams.set('resource_id', '5c5d6bb0-755d-470d-84b6-d7dd3135ba9c');
        url.searchParams.set('filters', JSON.stringify({ SEMEL_MOSAD: codes }));
        url.searchParams.set('limit', String(Math.max(100, codes.length * 2)));
        const response = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
        if (!response.ok) return result;
        const payload = await response.json();
        const records: Record<string, unknown>[] = Array.isArray(payload?.result?.records) ? payload.result.records : [];
        for (const school of schools) {
          const matches = records.filter((record) => text(record.SEMEL_MOSAD) === String(school.semel_mosad));
          if (matches.length !== 1) continue;
          const record = matches[0];
          if (!['גבוהה מאוד', 'גבוהה'].includes(text(record.RAMAT_DIYUK_MIKUM))) continue;
          // Despite the dataset's column names, UTM_X/UTM_Y contain WGS84 longitude/latitude.
          const point = validRouteCoordinate(record.UTM_Y, record.UTM_X);
          if (point) result.set(Number(school.id), point);
        }
      } catch {
        console.error('scheduling_route_official_school_lookup_failed');
      }
      return result;
    })();
    if (!officialCache.has(schoolId)) {
      officialCache.set(schoolId, officialBatch.then((result) => result.get(schoolId) || null));
    }
    return officialCache.get(schoolId)!;
  };

  return { approved, history, official };
}

type BuildLocationContext = ReturnType<typeof createBuildLocationContext>;

async function findBuildCacheRows(db: DbClient, pair: TravelPair) {
  const existing = await findCachedByEntities(db, pair);
  if (existing.error) return existing;
  if (existing.rows.some((row) => isExactCacheKey(row, pair))) return existing;
  // The entity lookup returns first and may omit the canonical address row.
  const { data, error } = await db.from('scheduling_travel_cache')
    .select('*')
    .eq('origin_key', pair.origin_key)
    .eq('destination_key', pair.destination_key)
    .limit(1);
  if (error) return { error, rows: [] as Record<string, unknown>[] };
  return { error: null, rows: [...existing.rows, ...((data || []) as Record<string, unknown>[])] };
}

async function restoreReviewedRoute(
  db: DbClient,
  pair: TravelPair,
  context: BuildLocationContext,
  points: Map<string, ApprovedRoutePoint>
): Promise<{ error?: { message?: string }; restored: boolean }> {
  const origin = points.get(pair.origin_entity_key);
  const destination = points.get(pair.destination_entity_key);
  if (!origin || !destination) return { restored: false };
  const history = await context.history();
  if (history.error) return { error: history.error as { message?: string }, restored: false };
  for (const row of history.rows) {
    const evidence = row.review_evidence as Record<string, unknown> | null;
    const saved = evidence?.verified_route_20261017 as Record<string, unknown> | undefined;
    if (!saved || saved.provider !== 'google_latest_confirmed_gps_20261017') continue;
    if (text(saved.origin_entity_key) !== pair.origin_entity_key
      || text(saved.destination_entity_key) !== pair.destination_entity_key) continue;
    if (text(saved.canonical_origin_key) !== pair.origin_key
      || text(saved.canonical_destination_key) !== pair.destination_key) continue;
    const savedAt = Date.parse(text(saved.created_at));
    const originAt = Date.parse(origin.confirmed_at);
    const destinationAt = Date.parse(destination.confirmed_at);
    if (![savedAt, originAt, destinationAt].every(Number.isFinite)
      || savedAt < originAt || savedAt < destinationAt) continue;
    const distance = Number(saved.distance_km);
    const duration = Number(saved.duration_minutes);
    if (!Number.isFinite(distance) || !Number.isFinite(duration) || distance <= 0 || duration <= 0) continue;
    const restored = {
      ...cacheRowPayload(pair, distance, duration, 'google_approved_coordinates'),
      query_origin_address: coordinateText(origin),
      query_destination_address: coordinateText(destination),
      calculated_at: new Date(savedAt).toISOString()
    };
    const { error } = await db.from('scheduling_travel_cache').upsert(restored);
    if (error) return { error, restored: false };
    return { restored: true };
  }
  return { restored: false };
}

async function processPair(
  db: DbClient,
  pair: TravelPair,
  key: string,
  metrics?: ReturnType<typeof createRouteMetrics>,
  context?: BuildLocationContext
): Promise<PairOutcome> {
  const existing = await findBuildCacheRows(db, pair);
  if (existing.error) return { dbError: existing.error };

  const approved = existing.rows.find((row) => (
    row.provider === 'google_approved_coordinates'
    && text(row.origin_entity_key) === pair.origin_entity_key
    && text(row.destination_entity_key) === pair.destination_entity_key
  ));
  const matching = approved || existing.rows.find((row) => (
    text(row.origin_entity_key) === pair.origin_entity_key
    && text(row.destination_entity_key) === pair.destination_entity_key
  )) || existing.rows.find((row) => (
    text(row.origin_key) === pair.origin_key && text(row.destination_key) === pair.destination_key
  )) || existing.rows[0] || null;
  // Identical text keys must not make two distinct school identities share one journey.
  if (existing.rows.some((row) => text(row.origin_key) === pair.origin_key
      && text(row.destination_key) === pair.destination_key
      && schoolIdentityConflict(row, pair))) {
    return { dbError: null, failed: true, failure: failureForPair(pair, 'ambiguous_school_location') };
  }
  // Quarantined routes require reviewed location identity; bulk builds must never
  // silently overwrite them or generate Google requests for them.
  if (existing.rows.some((row) => row.location_suspect === true &&
      text(row.origin_key) === pair.origin_key &&
      text(row.destination_key) === pair.destination_key)) {
    return { dbError: null, failed: true, failure: failureForPair(pair, 'location_review_required') };
  }
  const locations = context || createBuildLocationContext(db, [pair]);
  const approvedResult = await locations.approved();
  if (approvedResult.error) return { dbError: approvedResult.error as { message?: string } };
  const points = approvedResult.points;
  const approvedOrigin = points.get(pair.origin_entity_key);
  const approvedDestination = points.get(pair.destination_entity_key);
  const conflictsApprovedPoints = (row: Record<string, unknown> | null | undefined) =>
    cachedRouteConflictsWithApprovedPoints(row, approvedOrigin, approvedDestination);
  const wasUsableCurrentRoute = isUsableForPair(matching, pair) && !conflictsApprovedPoints(matching);

  const canonical = existing.rows.find((row) => isExactCacheKey(row, pair)) || null;
  const reusableCandidate = isCacheValid(matching, pair) && !conflictsApprovedPoints(matching)
    ? matching
    : (!wasUsableCurrentRoute
      ? (reusableAlternative(canonical, pair) && !conflictsApprovedPoints(canonical)
        ? canonical
        : existing.rows.find((row) => reusableAlternative(row, pair) && !conflictsApprovedPoints(row)))
      : null);
  const reusable = reusableCandidate || null;
  if (reusable) {
    noteCacheHit(metrics);
    // Scheduling, attendance and payroll read the canonical address key.
    // Copy an existing directed route there without calling Google or deleting
    // the original entity-specific record.
    if (!isExactCacheKey(reusable, pair) && !isUsableForPair(canonical, pair)) {
      const copy = {
        ...cacheRowPayload(
          pair,
          Number(reusable.distance_km),
          Number(reusable.duration_minutes),
          text(reusable.provider) || 'google'
        ),
        query_origin_address: reusable.query_origin_address ?? pair.query_origin_address,
        query_destination_address: reusable.query_destination_address ?? pair.query_destination_address,
        calculated_at: reusable.calculated_at || new Date().toISOString()
      };
      const { error } = await db.from('scheduling_travel_cache').upsert(copy);
      if (error) return { dbError: error };
      return { dbError: null, inserted: true };
    }
    return { dbError: null, alreadyValid: true };
  }
  noteCacheMiss(metrics);

  // Same normalized address stays local zero — no Maps API call. Still skip upsert
  // when a valid same-address row already exists (checked above).
  if (isSamePlace(pair.origin_address, pair.destination_address)) {
    if (pair.origin_school_id != null && pair.destination_school_id != null
      && pair.origin_school_id !== pair.destination_school_id) {
      // A town-level address shared by two schools is NOT a verified zero-km journey.
      return { dbError: null, failed: true, failure: failureForPair(pair, 'ambiguous_school_location') };
    }
    const write = await replaceCacheRow(db, pair, cacheRowPayload(pair, 0, 0, 'same_school'));
    if (write.error) return { dbError: write.error };
    return {
      dbError: null,
      inserted: !!write.inserted,
      renewed: !!write.renewed,
      alreadyValid: !write.inserted && !write.renewed
    };
  }

  if (approvedOrigin && approvedDestination && !wasUsableCurrentRoute) {
    const restored = await restoreReviewedRoute(db, pair, locations, points);
    if (restored.error) return { dbError: restored.error };
    if (restored.restored) {
      noteCacheHit(metrics);
      return { dbError: null, inserted: true };
    }
  }

  const originQuery = compactRouteQuery(pair.query_origin_address);
  const destinationQuery = compactRouteQuery(pair.query_destination_address);
  let coordinates: RouteCoordinates = {
    origin: approvedOrigin ? { latitude: approvedOrigin.latitude, longitude: approvedOrigin.longitude } : undefined,
    destination: approvedDestination ? { latitude: approvedDestination.latitude, longitude: approvedDestination.longitude } : undefined
  };

  const previousZero = existing.rows.some((row) =>
    isExactCacheKey(row, pair)
    && (Number(row.distance_km) === 0 || Number(row.duration_minutes) === 0)
    && !isUsableForPair(row, pair)
  );

  const loadOfficialCoordinates = async (): Promise<RouteCoordinates> => ({
    origin: coordinates.origin || (pair.origin_type === 'school'
      ? await locations.official(pair.origin_school_id) || undefined : undefined),
    destination: coordinates.destination || (pair.destination_type === 'school'
      ? await locations.official(pair.destination_school_id) || undefined : undefined)
  });

  // A previously stored zero already proves that repeating the same address
  // request wastes a call. Start with known coordinates when available.
  if (previousZero && (!coordinates.origin || !coordinates.destination)) {
    coordinates = await loadOfficialCoordinates();
  }

  let route = await computeRouteDeduped(originQuery, destinationQuery, key, metrics, coordinates);
  const unusableResult = (result: typeof route) => {
    if (!result.ok) return result.zero === true;
    return !isUsableForPair(
      cacheRowPayload(pair, result.distance_km, result.duration_minutes, result.provider),
      pair
    );
  };

  if (unusableResult(route) && (!coordinates.origin || !coordinates.destination)) {
    const fallback = await loadOfficialCoordinates();
    const changed =
      (!coordinates.origin && !!fallback.origin) || (!coordinates.destination && !!fallback.destination);
    if (changed) {
      coordinates = fallback;
      route = await computeRouteDeduped(originQuery, destinationQuery, key, metrics, coordinates);
    }
  }

  if (unusableResult(route)) {
    // Do not overwrite any cached route or report an unusable zero as a success.
    return { dbError: null, failed: true, failure: failureForPair(pair, 'unverified_zero_route') };
  }
  if (!route.ok) {
    // Never persist a failure as a valid cache row.
    return { dbError: null, failed: true, failure: failureForPair(pair, route.reason) };
  }
  if (!Number.isFinite(route.distance_km) || !Number.isFinite(route.duration_minutes)) {
    return { dbError: null, failed: true, failure: failureForPair(pair, 'route_not_found') };
  }

  const provider = approvedOrigin && approvedDestination ? 'google_approved_coordinates' : route.provider;
  const write = await replaceCacheRow(
    db,
    pair,
    {
      ...cacheRowPayload(pair, route.distance_km, route.duration_minutes, provider),
      query_origin_address: coordinates.origin ? coordinateText(coordinates.origin) : originQuery,
      query_destination_address: coordinates.destination ? coordinateText(coordinates.destination) : destinationQuery
    }
  );
  if (write.error) return { dbError: write.error };
  // Count inserted/renewed only after a successful upsert.
  return {
    dbError: null,
    inserted: !wasUsableCurrentRoute,
    renewed: wasUsableCurrentRoute
  };
}

async function loadDemandInstructorSchoolLinks(db: DbClient) {
  const links: Array<{ emp_id: number; school_id: number }> = [];
  const seen = new Set<string>();
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from('activities')
      .select('emp_id,emp_id_2,school_id,activity_season,status')
      .eq('activity_season', 'school_2027')
      .range(from, from + pageSize - 1);
    if (error) return { error, links: [] as Array<{ emp_id: number; school_id: number }> };
    const rows = (data || []) as Record<string, unknown>[];
    for (const row of rows) {
      if (PAYROLL_SKIPPED_STATUSES.has(text(row.status || '').toLocaleLowerCase('he-IL'))) continue;
      const schoolId = row.school_id == null ? null : Number(row.school_id);
      if (schoolId == null || !Number.isFinite(schoolId) || schoolId <= 0) continue;
      for (const empRaw of [row.emp_id, row.emp_id_2]) {
        const empId = numericEmpId(empRaw);
        if (empId == null) continue;
        const key = `${empId}->${schoolId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ emp_id: empId, school_id: schoolId });
      }
    }
    if (rows.length < pageSize) break;
  }
  return { error: null, links };
}

async function runBuildCache(db: DbClient, key: string, payload: Record<string, unknown>) {
  const metrics = createRouteMetrics(
    text(payload.coverage_only) === 'true' || text(payload.mode).toLowerCase() === 'coverage'
      ? 'scheduling_coverage'
      : 'scheduling_build'
  );
  const scopeRaw = text(payload.scope || 'all').toLowerCase();
  const limit = Math.min(
    MAX_BATCH_LIMIT,
    Math.max(1, Number(payload.limit) || DEFAULT_BATCH_LIMIT)
  );

  let scope: BuildScope;
  let instructorPairs: TravelPair[] = [];
  let schoolPairs: TravelPair[] = [];
  let skippedEmptyInstructorAddress = 0;
  let skippedInstructorFailures: FailureRow[] = [];
  let skippedEmptySchoolAddress = 0;
  let duplicateCount = 0;
  let payrollExtras: {
    month: string;
    relevant_meeting_count: number;
    relevant_instructor_count: number;
    relevant_location_count: number;
    missing_instructor_address_count: number;
    unresolved_location_count: number;
    ambiguous_location_count: number;
    exceptions: Array<{ activity_id: string; date: string; authority: string; school: string; reason: string }>;
  } | null = null;

  if (scopeRaw === 'payroll_month') {
    const month = parsePayrollMonth(payload.month);
    if (!month) return jsonResponse({ error: 'invalid_payroll_month' }, 400);
    const employeeIds = Array.isArray(payload.employee_ids)
      ? [...new Set((payload.employee_ids as unknown[])
        .map(numericEmpId)
        .filter((id): id is number => id != null))]
      : [];
    const loaded = await loadPayrollMonthPairs(db, month, employeeIds);
    if (loaded.error) return jsonResponse({ error: loaded.error }, 500);
    scope = 'payroll_month';
    instructorPairs = loaded.pairs;
    skippedEmptyInstructorAddress = loaded.extras.missing_instructor_address_count;
    skippedInstructorFailures = loaded.failures;
    payrollExtras = loaded.extras;
  } else {
    scope = ['instructor_school', 'school_school', 'all'].includes(scopeRaw)
      ? scopeRaw as BuildScope
      : 'all';

    const schoolsResult = await loadAuthoritySchools(db);
    if (schoolsResult.error) {
      return jsonResponse({ error: 'authority_school_lookup_failed' }, 500);
    }

    let instructors: InstructorRow[] = [];
    if (scope === 'instructor_school' || scope === 'all') {
      const instructorsResult = await loadActiveInstructorsWithAddress(db);
      if (instructorsResult.error) {
        return jsonResponse({ error: 'instructor_lookup_failed' }, 500);
      }
      instructors = instructorsResult.instructors;
      skippedEmptyInstructorAddress = instructorsResult.skippedEmptyAddress;
      skippedInstructorFailures = instructorsResult.skippedFailures || [];
    }

    const schoolsWithAddress = schoolsResult.schools.filter((school) => text(school.address));
    skippedEmptySchoolAddress = schoolsResult.schools.length - schoolsWithAddress.length;
    const deduped = dedupeAuthoritySchools(schoolsWithAddress);
    duplicateCount = deduped.duplicateCount;

    // Database-First demand universe: only instructor↔school pairs that appear on
    // live school_2027 activities. Never precompute the full cartesian matrix.
    const demandResult = await loadDemandInstructorSchoolLinks(db);
    if (demandResult.error) return jsonResponse({ error: 'demand_activity_lookup_failed' }, 500);
    const demandLinks = demandResult.links;
    const demandSchools = demandSchoolIdSet(demandLinks);

    instructorPairs = (scope === 'instructor_school' || scope === 'all')
      ? dedupeTravelPairs(filterPairsByDemandLinks(
        buildInstructorSchoolPairs(instructors, deduped.schools),
        demandLinks
      ))
      : [];
    schoolPairs = (scope === 'school_school' || scope === 'all')
      ? dedupeTravelPairs(filterSchoolPairsByDemandSchools(
        buildSchoolSchoolPairs(deduped.schools),
        demandSchools
      ))
      : [];
    if (scope === 'all' && instructorPairs.length) {
      const instructorRouteKeys = new Set(instructorPairs.map((pair) => `${pair.origin_key}->${pair.destination_key}`));
      schoolPairs = schoolPairs.filter((pair) => !instructorRouteKeys.has(`${pair.origin_key}->${pair.destination_key}`));
    }
  }

  const stats = emptyStats();
  stats.scope = scope;
  stats.skipped_instructors_missing_address_count = skippedEmptyInstructorAddress;
  stats.skipped_count = skippedEmptyInstructorAddress + skippedEmptySchoolAddress + duplicateCount;
  stats.failures.push(...skippedInstructorFailures.slice(0, 50));
  stats.total_count = instructorPairs.length + schoolPairs.length;
  stats.required_count = stats.total_count;
  if (payrollExtras) {
    stats.month = payrollExtras.month;
    stats.relevant_meeting_count = payrollExtras.relevant_meeting_count;
    stats.relevant_instructor_count = payrollExtras.relevant_instructor_count;
    stats.relevant_location_count = payrollExtras.relevant_location_count;
    stats.missing_instructor_address_count = payrollExtras.missing_instructor_address_count;
    stats.unresolved_location_count = payrollExtras.unresolved_location_count;
    stats.ambiguous_location_count = payrollExtras.ambiguous_location_count;
    stats.exceptions = payrollExtras.exceptions;
  }

  // Scheduling maintenance reads only the current typed route universe plus exact
  // legacy fallbacks. Payroll keeps its separate whole-cache path because its route
  // universe includes generic attendance locations that do not share this schema.
  const allPairs = [...instructorPairs, ...schoolPairs];
  const cacheRowsResult = scope === 'payroll_month'
    ? await loadAllRows(db, 'scheduling_travel_cache', SCHEDULING_CACHE_BUILD_COLUMNS)
    : await loadRelevantSchedulingCacheRows(db, instructorPairs, schoolPairs);
  if (cacheRowsResult.error) return jsonResponse({ error: 'cache_read_failed' }, 500);

  const cacheByRoute = new Map<string, Record<string, unknown>>();
  const cacheByEntityPair = new Map<string, Record<string, unknown>>();
  for (const row of cacheRowsResult.rows) {
    const originKey = text(row.origin_key);
    const destinationKey = text(row.destination_key);
    if (originKey && destinationKey) cacheByRoute.set(`${originKey}->${destinationKey}`, row);
    const originEntity = text(row.origin_entity_key);
    const destinationEntity = text(row.destination_entity_key);
    if (originEntity && destinationEntity) cacheByEntityPair.set(`${originEntity}->${destinationEntity}`, row);
  }

  indexCacheEntityRows(cacheByEntityPair, cacheRowsResult.rows);

  const approvedForBuild = await createBuildLocationContext(db, allPairs).approved();
  if (approvedForBuild.error) return jsonResponse({ error: 'cache_read_failed' }, 500);
  const routeStillUsable = (pair: TravelPair) => {
    const cached = cacheRowForPair(pair, cacheByRoute, cacheByEntityPair);
    if (!isUsableForPair(cached, pair)) return false;
    return !cachedRouteConflictsWithApprovedPoints(
      cached,
      approvedForBuild.points.get(pair.origin_entity_key),
      approvedForBuild.points.get(pair.destination_entity_key)
    );
  };

  let existingCount = 0;
  for (const pair of allPairs) {
    if (routeStillUsable(pair)) existingCount += 1;
  }
  stats.existing_count = existingCount;
  stats.missing_count = Math.max(0, stats.required_count - existingCount);
  // Route age is not a refresh condition. Address changes are detected by isUsableForPair
  // and therefore surface as missing until the new permanent route is stored.
  stats.refresh_required_count = 0;

  if (payload.coverage_only === true || text(payload.mode).toLowerCase() === 'coverage') {
    return jsonResponse({ calculated: true, coverage: true, ...stats, done: true, route_metrics: metrics });
  }

  const initialPhase: BuildCursor['phase'] = scope === 'school_school'
    ? 'school_school'
    : 'instructor_school';
  let cursor = decodeCursor(payload.cursor, initialPhase);
  if (scope === 'school_school') cursor.phase = 'school_school';
  if (scope === 'instructor_school') cursor.phase = 'instructor_school';
  if (scope === 'all' && cursor.phase === 'school_school' && instructorPairs.length === 0) {
    cursor.phase = 'school_school';
  }

  const phasePairs = cursor.phase === 'instructor_school' ? instructorPairs : schoolPairs;
  const { pending: slice, nextOffset, skipped } = selectPendingRouteBatch(
    phasePairs, cursor.offset, limit, (pair: TravelPair) => routeStillUsable(pair)
  );
  stats.already_valid_count += skipped;
  stats.phase = cursor.phase;

  // Quota failures are batch-wide, not bad addresses. Stop launching new
  // provider calls after the first 429 and keep any successful cache writes.
  let providerQuotaReached = false;
  const locationContext = createBuildLocationContext(db, slice);
  const outcomes = await mapWithConcurrency(slice, Math.min(BATCH_CONCURRENCY, 2), async (pair) => {
    if (providerQuotaReached) {
      return { dbError: null, failed: true, failure: failureForPair(pair, 'route_provider_rate_limited') };
    }
    const outcome = await processPair(db, pair, key, metrics, locationContext);
    if (outcome.failure?.reason === 'route_provider_rate_limited') providerQuotaReached = true;
    return outcome;
  });
  const dbError = outcomes.find((outcome) => outcome && typeof outcome === 'object' && 'dbError' in outcome && outcome.dbError)?.dbError || null;

  for (const [index, outcome] of outcomes.entries()) {
    if (!outcome || typeof outcome !== 'object' || !('dbError' in outcome)) {
      stats.failed_count += 1;
      stats.processed_count += 1;
      if (slice[index]) stats.failures.push(failureForPair(slice[index], 'route_service_unavailable'));
      continue;
    }
    if (outcome.dbError) {
      if (slice[index]) stats.failures.push(failureForPair(slice[index], 'route_database_failed'));
      continue;
    }
    stats.processed_count += 1;
    if (outcome.inserted) stats.inserted_count += 1;
    else if (outcome.renewed) stats.renewed_count += 1;
    else if (outcome.alreadyValid) stats.already_valid_count += 1;
    else if (outcome.failed) {
      stats.failed_count += 1;
      if (outcome.failure) stats.failures.push(outcome.failure);
    }
  }

  const successfulInserts = stats.inserted_count;
  const successfulRefreshes = stats.renewed_count;
  stats.existing_count = Math.min(stats.required_count, stats.existing_count + successfulInserts);
  stats.missing_count = Math.max(0, stats.missing_count - successfulInserts);
  stats.refresh_required_count = Math.max(0, stats.refresh_required_count - successfulRefreshes);

  if (providerQuotaReached) {
    // Do not advance the build cursor past items left uncalculated by a 429.
    // Cache writes from successful pairs stay persisted; the next run
    // rechecks them and only asks Google for genuinely missing routes.
    return jsonResponse({
      error: 'route_provider_rate_limited',
      reason: 'route_provider_rate_limited',
      ...stats,
      remaining_count: stats.missing_count + stats.refresh_required_count,
      next_cursor: encodeCursor(cursor),
      done: false,
      failures: stats.failures.slice(0, 50)
    }, 429);
  }

  if (dbError) {
    return jsonResponse({
      error: 'cache_write_failed',
      message: 'שמירת מסלול במטמון נכשלה',
      ...stats,
      // Do not expose provider/address details in error payloads.
      failures: stats.failures.slice(0, 50)
    }, 500);
  }

  const phaseDone = nextOffset >= phasePairs.length;
  let nextCursor: string | null = null;
  let done = false;

  if (!phaseDone) {
    nextCursor = encodeCursor({ phase: cursor.phase, offset: nextOffset });
  } else if (scope === 'all' && cursor.phase === 'instructor_school') {
    nextCursor = encodeCursor({ phase: 'school_school', offset: 0 });
    done = schoolPairs.length === 0;
    if (done) nextCursor = null;
  } else {
    done = true;
  }

  const remainingInPhase = Math.max(0, phasePairs.length - nextOffset);
  const remainingOther = scope === 'all' && cursor.phase === 'instructor_school'
    ? schoolPairs.length
    : 0;
  stats.remaining_count = done ? 0 : remainingInPhase + remainingOther;
  stats.done = done;
  stats.next_cursor = nextCursor;
  // Keep failure payload compact and free of instructor/school street addresses.
  stats.failures = stats.failures.slice(0, 50);

  return jsonResponse({
    calculated: true,
    build: true,
    ...stats,
    route_metrics: metrics
  });
}

type DynamicRouteRequest = {
  route_key?: string;
  origin: string;
  destination: string;
  origin_school_name?: string;
  origin_authority_name?: string;
  destination_school_name?: string;
  destination_authority_name?: string;
};

type RouteLookupPayload = {
  routeKey: string;
  origin: string;
  destination: string;
  originKey: string;
  destinationKey: string;
  queryOrigin: string;
  queryDestination: string;
};

const MAX_BATCH_LOOKUP_PAIRS = 80;
const BATCH_LOOKUP_DEST_CHUNK = 20;
const BATCH_LOOKUP_GOOGLE_CONCURRENCY = 6;

function buildDynamicRoutePayload(raw: DynamicRouteRequest): RouteLookupPayload | null {
  const origin = text(raw.origin);
  const destination = text(raw.destination);
  if (!origin || !destination || origin.length > 500 || destination.length > 500) return null;
  const originSchoolName = text(raw.origin_school_name).slice(0, 200);
  const originAuthorityName = text(raw.origin_authority_name).slice(0, 200);
  const destinationSchoolName = text(raw.destination_school_name).slice(0, 200);
  const destinationAuthorityName = text(raw.destination_authority_name).slice(0, 200);
  const queryOrigin = originSchoolName || originAuthorityName
    ? buildGoogleAddressQuery({ schoolName: originSchoolName, address: origin, authorityName: originAuthorityName })
    : buildGoogleAddressQuery({ address: origin });
  const queryDestination = destinationSchoolName || destinationAuthorityName
    ? buildGoogleAddressQuery({
      schoolName: destinationSchoolName,
      address: destination,
      authorityName: destinationAuthorityName
    })
    : buildGoogleAddressQuery({ address: destination });
  const originKey = cacheKey(origin);
  const destinationKey = cacheKey(destination);
  const routeKey = text(raw.route_key) || `${originKey}→${destinationKey}`;
  return {
    routeKey,
    origin,
    destination,
    originKey,
    destinationKey,
    queryOrigin,
    queryDestination
  };
}

async function loadDynamicRouteCacheRows(db: DbClient, pairs: RouteLookupPayload[]) {
  const cacheByRoute = new Map<string, Record<string, unknown>>();
  const destinationsByOrigin = new Map<string, Set<string>>();
  for (const pair of pairs) {
    const destinations = destinationsByOrigin.get(pair.originKey) || new Set<string>();
    destinations.add(pair.destinationKey);
    destinationsByOrigin.set(pair.originKey, destinations);
  }
  const exactLookups: Array<{ originKey: string; destinationKeys: string[] }> = [];
  for (const [originKey, destinations] of destinationsByOrigin) {
    const destinationKeys = [...destinations];
    for (let index = 0; index < destinationKeys.length; index += BATCH_LOOKUP_DEST_CHUNK) {
      exactLookups.push({ originKey, destinationKeys: destinationKeys.slice(index, index + BATCH_LOOKUP_DEST_CHUNK) });
    }
  }
  const legacyResults = await mapWithConcurrency(exactLookups, BATCH_CONCURRENCY, async (lookup) => {
    const { data, error } = await db
      .from('scheduling_travel_cache')
      .select('*')
      .eq('origin_key', lookup.originKey)
      .in('destination_key', lookup.destinationKeys);
    return { data: (data || []) as Record<string, unknown>[], error };
  });
  const legacyError = legacyResults.find((result) => result.error)?.error || null;
  if (legacyError) return { error: legacyError, cacheByRoute };
  for (const result of legacyResults) {
    for (const row of result.data) {
      const originKey = text(row.origin_key);
      const destinationKey = text(row.destination_key);
      if (originKey && destinationKey) cacheByRoute.set(`${originKey}->${destinationKey}`, row);
    }
  }
  return { error: null, cacheByRoute };
}

async function persistDynamicRoute(
  db: DbClient,
  pair: RouteLookupPayload,
  route: { distance_km: number; duration_minutes: number; provider?: string },
  hadPrevious: boolean
) {
  const { error: cacheWriteError } = await db.from('scheduling_travel_cache').upsert({
    origin_key: pair.originKey,
    destination_key: pair.destinationKey,
    distance_km: route.distance_km,
    duration_minutes: route.duration_minutes,
    provider: route.provider || 'google',
    calculated_at: new Date().toISOString(),
    expires_at: PERMANENT_CACHE_EXPIRES_AT,
    origin_address: pair.origin,
    destination_address: pair.destination,
    query_origin_address: pair.queryOrigin,
    query_destination_address: pair.queryDestination
  });
  if (cacheWriteError) {
    return { calculated: false as const, reason: 'cache_write_failed', error: 'cache_write_failed' };
  }
  return {
    calculated: true as const,
    cached: false as const,
    renewed: hadPrevious,
    distance_km: route.distance_km,
    duration_minutes: route.duration_minutes
  };
}

async function resolveDynamicRoutePair(
  db: DbClient,
  googleKey: string,
  pair: RouteLookupPayload,
  cached: Record<string, unknown> | null | undefined,
  metrics?: ReturnType<typeof createRouteMetrics>
) {
  const hadPrevious = !!cached;
  if (isSuspectBlocked(cached)) {
    return { calculated: false as const, reason: 'location_review_required', error: 'location_review_required' };
  }
  if (cached && isLookupCacheValid(cached, pair.origin, pair.destination)) {
    noteCacheHit(metrics);
    return {
      calculated: true as const,
      cached: true as const,
      renewed: false as const,
      needs_refresh: needsRefresh(cached),
      distance_km: Number(cached.distance_km),
      duration_minutes: Number(cached.duration_minutes)
    };
  }
  noteCacheMiss(metrics);

  if (isSamePlace(pair.origin, pair.destination)) {
    const zero = await persistDynamicRoute(db, pair, { distance_km: 0, duration_minutes: 0, provider: 'same_school' }, hadPrevious);
    return zero;
  }

  const route = await computeRouteDeduped(pair.queryOrigin, pair.queryDestination, googleKey, metrics);
  if (!route.ok) {
    return {
      calculated: false as const,
      reason: route.reason,
      error: route.reason
    };
  }
  return persistDynamicRoute(db, pair, route, hadPrevious);
}

async function runBatchDynamicRouteLookup(db: DbClient, googleKey: string, payload: Record<string, unknown>) {
  const metrics = createRouteMetrics('scheduling_lookup');
  const rawPairs = Array.isArray(payload.pairs) ? payload.pairs as DynamicRouteRequest[] : [];
  if (!rawPairs.length) return jsonResponse({ error: 'missing_pairs' }, 400);
  if (rawPairs.length > MAX_BATCH_LOOKUP_PAIRS) {
    return jsonResponse({ error: 'batch_too_large', max: MAX_BATCH_LOOKUP_PAIRS }, 400);
  }

  const byRouteKey = new Map<string, RouteLookupPayload>();
  for (const raw of rawPairs) {
    const built = buildDynamicRoutePayload(raw);
    if (!built) continue;
    if (!byRouteKey.has(built.routeKey)) byRouteKey.set(built.routeKey, built);
  }
  const pairs = [...byRouteKey.values()];
  if (!pairs.length) return jsonResponse({ error: 'missing_or_invalid_locations' }, 400);

  const { error: cacheReadError, cacheByRoute } = await loadDynamicRouteCacheRows(db, pairs);
  if (cacheReadError) {
    return jsonResponse({ calculated: false, reason: 'cache_read_failed', error: 'cache_read_failed' }, 500);
  }

  const results: Record<string, Record<string, unknown>> = {};
  const unresolved: RouteLookupPayload[] = [];

  for (const pair of pairs) {
    const cached = cacheByRoute.get(`${pair.originKey}->${pair.destinationKey}`) || null;
    if (cached && isLookupCacheValid(cached, pair.origin, pair.destination)) {
      noteCacheHit(metrics);
      results[pair.routeKey] = {
        calculated: true,
        cached: true,
        renewed: false,
        needs_refresh: needsRefresh(cached),
        distance_km: Number(cached.distance_km),
        duration_minutes: Number(cached.duration_minutes)
      };
      continue;
    }
    unresolved.push(pair);
  }

  const googleOutcomes = await mapWithConcurrency(unresolved, BATCH_LOOKUP_GOOGLE_CONCURRENCY, async (pair) => {
    const cached = cacheByRoute.get(`${pair.originKey}->${pair.destinationKey}`) || null;
    const outcome = await resolveDynamicRoutePair(db, googleKey, pair, cached, metrics);
    return { pair, outcome };
  });

  for (const item of googleOutcomes) {
    if (item instanceof Error) continue;
    const { pair, outcome } = item;
    results[pair.routeKey] = outcome as Record<string, unknown>;
  }

  return jsonResponse({
    batch_lookup: true,
    calculated: true,
    results,
    stats: {
      requested: pairs.length,
      cache_hits: metrics.cache_hits,
      google_calls: metrics.google_calls,
      unresolved: unresolved.length
    },
    route_metrics: metrics
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) return jsonResponse({ error: 'server_configuration_missing' }, 500);

  const authorization = req.headers.get('Authorization') || '';
  const token = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!token) return jsonResponse({ error: 'authentication_required' }, 401);

  // Privileged DB client stays on the server only — never returned to the browser.
  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: userData, error: userError } = await db.auth.getUser(token);
  const userId = userData?.user?.id;
  if (userError || !userId) return jsonResponse({ error: 'invalid_authentication' }, 401);

  const { data: appUser, error: appUserError } = await db
    .from('users')
    .select('role,is_active,permissions')
    .eq('auth_user_id', userId)
    .eq('is_active', true)
    .maybeSingle();
  if (appUserError) return jsonResponse({ error: 'authorization_check_failed' }, 500);
  let payload: Record<string, unknown> = {};
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400);
  }

  const appRole = String(appUser?.role || '');
  const permissions = appUser?.permissions && typeof appUser.permissions === 'object'
    ? appUser.permissions as Record<string, unknown>
    : {};
  const isEnabledPermission = (value: unknown) => ['yes', 'true', '1'].includes(text(value).toLowerCase());
  const hasSchedulingAccess = appRole === 'admin'
    || isEnabledPermission(permissions.view_operations_scheduling);
  const attendanceEmployeeIds = Array.isArray(payload.employee_ids) ? payload.employee_ids : [];
  const isAttendanceRouteRequest = text(payload.scope).toLowerCase() === 'payroll_month'
    && attendanceEmployeeIds.length > 0
    && attendanceEmployeeIds.length <= 500
    && isEnabledPermission(permissions.view_attendance_control);
  if (!hasSchedulingAccess && !isAttendanceRouteRequest) {
    return jsonResponse({ error: 'scheduling_permission_denied' }, 403);
  }

  const mode = text(payload.mode).toLowerCase();
  const wantsBuild = mode === 'build_cache' || payload.build_cache === true || payload.batch === true;
  const key = Deno.env.get('GOOGLE_MAPS_API_KEY') || '';
  if (mode === 'coverage') {
    payload.coverage_only = true;
    return runBuildCache(db, key, payload);
  }
  if (mode === 'batch_lookup') {
    if (!key) return jsonResponse({ error: 'google_key_not_configured', reason: 'google_key_not_configured' }, 503);
    return runBatchDynamicRouteLookup(db, key, payload);
  }
  if (!key) return jsonResponse({ error: 'google_key_not_configured', reason: 'google_key_not_configured' }, 503);
  if (wantsBuild) {
    if (payload.batch === true && !payload.scope) payload.scope = 'all';
    return runBuildCache(db, key, payload);
  }

  const origin = text(payload.origin);
  const destination = text(payload.destination);
  if (!origin || !destination || origin.length > 500 || destination.length > 500) {
    return jsonResponse({ error: 'missing_or_invalid_locations' }, 400);
  }

  // Dynamic scheduling routes keep the raw canonical address as the cache
  // identity, but use school/authority context for the Google query. This is
  // important for partial catalog addresses such as "הרצל" or "מרחבים".
  const originSchoolName = text(payload.origin_school_name).slice(0, 200);
  const originAuthorityName = text(payload.origin_authority_name).slice(0, 200);
  const destinationSchoolName = text(payload.destination_school_name).slice(0, 200);
  const destinationAuthorityName = text(payload.destination_authority_name).slice(0, 200);
  const queryOrigin = originSchoolName || originAuthorityName
    ? buildGoogleAddressQuery({
      schoolName: originSchoolName,
      address: origin,
      authorityName: originAuthorityName
    })
    : buildGoogleAddressQuery({ address: origin });
  const queryDestination = destinationSchoolName || destinationAuthorityName
    ? buildGoogleAddressQuery({
      schoolName: destinationSchoolName,
      address: destination,
      authorityName: destinationAuthorityName
    })
    : buildGoogleAddressQuery({ address: destination });

  const originKey = cacheKey(origin);
  const destinationKey = cacheKey(destination);
  const { data: cached, error: cacheReadError } = await db
    .from('scheduling_travel_cache')
    .select('*')
    .eq('origin_key', originKey)
    .eq('destination_key', destinationKey)
    .maybeSingle();
  if (cacheReadError) return jsonResponse({ calculated: false, reason: 'cache_read_failed', error: 'cache_read_failed' }, 500);

  const metrics = createRouteMetrics('scheduling_lookup');
  const hadPrevious = !!cached;
  if (isSuspectBlocked(cached)) {
    return jsonResponse({
      calculated: false,
      reason: 'location_review_required',
      error: 'location_review_required',
      route_metrics: metrics
    }, 409);
  }
  if (cached && hasUsableMetrics(cached) && (!text(cached.origin_address) || text(cached.origin_address) === origin)
    && (!text(cached.destination_address) || text(cached.destination_address) === destination)) {
    noteCacheHit(metrics);
    return jsonResponse({
      calculated: true,
      cached: true,
      renewed: false,
      needs_refresh: needsRefresh(cached),
      distance_km: Number(cached.distance_km),
      duration_minutes: Number(cached.duration_minutes),
      route_metrics: metrics
    });
  }
  noteCacheMiss(metrics);

  // Same address text is not sufficient proof of identical physical school locations.
  if (isSamePlace(origin, destination) && originSchoolName && destinationSchoolName
      && localityCompareKey(originSchoolName) !== localityCompareKey(destinationSchoolName)) {
    return jsonResponse({
      calculated: false,
      reason: 'ambiguous_school_location',
      error: 'ambiguous_school_location',
      route_metrics: metrics
    }, 409);
  }
  // Same normalized address: zero local route only when no separate school identity is supplied.
  if (isSamePlace(origin, destination)) {
    const { error: cacheWriteError } = await db.from('scheduling_travel_cache').upsert({
      origin_key: originKey,
      destination_key: destinationKey,
      distance_km: 0,
      duration_minutes: 0,
      provider: 'same_school',
      calculated_at: new Date().toISOString(),
      expires_at: PERMANENT_CACHE_EXPIRES_AT,
      origin_address: origin,
      destination_address: destination,
      query_origin_address: queryOrigin,
      query_destination_address: queryDestination
    });
    if (cacheWriteError) {
      return jsonResponse({
        calculated: false,
        reason: 'cache_write_failed',
        error: 'cache_write_failed',
        route_metrics: metrics
      }, 500);
    }
    return jsonResponse({
      calculated: true,
      cached: false,
      renewed: hadPrevious,
      distance_km: 0,
      duration_minutes: 0,
      route_metrics: metrics
    });
  }

  const route = await computeRouteDeduped(queryOrigin, queryDestination, key, metrics);
  if (!route.ok) {
    return jsonResponse(
      { calculated: false, reason: route.reason, error: route.reason, route_metrics: metrics },
      route.reason === 'route_not_found' ? 422 : 502
    );
  }

  const { error: cacheWriteError } = await db.from('scheduling_travel_cache').upsert({
    origin_key: originKey,
    destination_key: destinationKey,
    distance_km: route.distance_km,
    duration_minutes: route.duration_minutes,
    provider: route.provider,
    calculated_at: new Date().toISOString(),
    expires_at: PERMANENT_CACHE_EXPIRES_AT,
    origin_address: origin,
    destination_address: destination,
    query_origin_address: queryOrigin,
    query_destination_address: queryDestination
  });
  if (cacheWriteError) {
    return jsonResponse({
      calculated: false,
      reason: 'cache_write_failed',
      error: 'cache_write_failed',
      route_metrics: metrics
    }, 500);
  }

  return jsonResponse({
    calculated: true,
    cached: false,
    renewed: hadPrevious,
    distance_km: route.distance_km,
    duration_minutes: route.duration_minutes,
    route_metrics: metrics
  });
});
