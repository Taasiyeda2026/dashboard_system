/**
 * Travel is one daily chain, independent of the number of attendance reports.
 * The first and last legs have a 45-minute deductible. Every transfer between
 * activities at different institutions is payable from its first minute. No leg is
 * ever duplicated. Consecutive activities at the same institution form one work
 * sequence: the gap between them is not travel, so it carries no time
 * cancellation, kilometers or fare.
 */
export const DAILY_TRAVEL_DEDUCTIBLE_MINUTES = 45;
export const DAILY_TRAVEL_LEG_KINDS = Object.freeze(['outbound', 'between', 'return']);

export function isSameInstitutionLeg(leg) {
  return leg?.kind === 'between' && leg.sameLocation === true;
}

function homeLegCancellationMinutes(leg, duration) {
  const deductible = DAILY_TRAVEL_DEDUCTIBLE_MINUTES;
  if (duration <= deductible) return 0;
  if (!Object.hasOwn(leg, 'paidCoverage')) return duration - deductible;
  if (!Array.isArray(leg.paidCoverage) || !Number.isFinite(leg.anchorSecond)) return null;
  const outbound = leg.kind === 'outbound';
  let cursor = leg.anchorSecond + (outbound ? -duration : deductible) * 60;
  const end = leg.anchorSecond + (outbound ? -deductible : duration) * 60;
  let minutes = 0;
  for (const [start, finish] of leg.paidCoverage) {
    if (finish <= cursor || start >= end) continue;
    if (start > cursor) minutes += Math.floor((start - cursor) / 60);
    cursor = Math.min(end, finish);
  }
  return minutes + Math.floor((end - cursor) / 60);
}

export function dailyTravelCancellationMinutes(legs = []) {
  if (!Array.isArray(legs)) return null;
  let total = 0;
  for (const leg of legs) {
    if (!DAILY_TRAVEL_LEG_KINDS.includes(leg.kind)) return null;
    if (isSameInstitutionLeg(leg)) continue;
    const between = leg.kind === 'between';
    const value = between && Object.hasOwn(leg, 'eligibleMinutes') ? leg.eligibleMinutes
      : between ? leg.gapMinutes : leg.minutes;
    if (value == null || value === '') return null;
    const minutes = Number(value);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) return null;
    const eligible = between ? minutes : homeLegCancellationMinutes(leg, minutes);
    if (eligible === null) return null;
    total += eligible;
  }
  return total;
}

export function summarizeDailyTravel(legs = []) {
  if (!Array.isArray(legs) || legs.length < 2) {
    return { complete: false, kilometers: null, cancellationMinutes: null };
  }
  const kinds = legs.map(leg => leg.kind);
  if (kinds[0] !== 'outbound' || kinds.at(-1) !== 'return'
    || kinds.slice(1, -1).some(kind => kind !== 'between')) {
    return { complete: false, kilometers: null, cancellationMinutes: null };
  }
  const minutes = dailyTravelCancellationMinutes(legs);
  const kilometersValid = legs.every(leg => {
    const raw = leg.kilometers;
    if (isSameInstitutionLeg(leg)) return true;
    return raw != null && raw !== ''
      && Number.isFinite(Number(raw)) && Number(raw) >= 0;
  });
  const kilometers = kilometersValid
    ? Math.round(legs.reduce((sum, leg) => {
      return sum + (isSameInstitutionLeg(leg) ? 0 : Number(leg.kilometers));
    }, 0) * 100) / 100
    : null;
  const durationsValid = legs.every(leg => {
    if (isSameInstitutionLeg(leg)) return true;
    const value = leg.kind === 'between' ? leg.gapMinutes : leg.minutes;
    return value != null && value !== '' && Number.isInteger(Number(value))
      && Number(value) >= 0 && Number(value) <= 1440;
  });
  return { complete: durationsValid && kilometers !== null, kilometers,
    cancellationMinutes: minutes };
}

export function buildDailyTravelLegs(records = [], homeLabel = 'בית') {
  const physical = (records || []).filter(record => !record.isOnline && !record.isRemote
    && record.activityType !== 'ביטול זמן' && record.generationKind !== 'travel_time_cancellation'
    && record.date && record.startTime && record.endTime)
    .slice().sort((a,b) => String(a.startTime).localeCompare(String(b.startTime))
      || String(a.recordId).localeCompare(String(b.recordId)));
  if (!physical.length) return [];
  const label = record => record.destinationAddress || record.school || record.location || '';
  const stops = physical.map(row => ({ recordId: String(row.recordId || ''),
    label: label(row), startTime: row.startTime, endTime: row.endTime }));
  const result = [{ kind: 'outbound', from: homeLabel, to: stops[0].label,
    toRecordId: stops[0].recordId, minutes: null, kilometers: null }];
  for (let index = 1; index < stops.length; index++) {
    result.push({ kind: 'between', from: stops[index-1].label, to: stops[index].label,
      fromRecordId: stops[index-1].recordId, toRecordId: stops[index].recordId,
      minutes: null, kilometers: null });
  }
  result.push({ kind: 'return', from: stops.at(-1).label, to: homeLabel,
    fromRecordId: stops.at(-1).recordId, minutes: null, kilometers: null });
  return result;
}

const normalizeInstitution = value => String(value ?? '').trim().toLowerCase();

function recordInstitutionKey(record = {}) {
  const schoolId = record.school_id ?? record.schoolId;
  if (schoolId != null && schoolId !== '') return 'id:' + schoolId;
  const label = [record.destinationAddress, record.destination_address_snapshot,
    record.school, record.school_name_snapshot, record.authority_name_snapshot]
    .map(normalizeInstitution).find(Boolean);
  return label ? 'label:' + label : '';
}

/** Groups consecutive physical activities at one institution into a single work sequence. */
export function buildWorkSequences(records = []) {
  const physical = (records || []).filter(record => !record.isOnline && !record.isRemote
    && record.activityType !== 'ביטול זמן' && record.activity_type !== 'ביטול זמן'
    && !(record.generationKind || record.generation_kind)
    && (record.startTime || record.start_time) && (record.endTime || record.end_time))
    .map(record => ({ record, start: String(record.startTime || record.start_time).slice(0, 5),
      end: String(record.endTime || record.end_time).slice(0, 5), key: recordInstitutionKey(record) }))
    .sort((a, b) => a.start.localeCompare(b.start));
  const sequences = [];
  for (const item of physical) {
    const last = sequences.at(-1);
    if (last && item.key && last.key === item.key) {
      last.end = item.end > last.end ? item.end : last.end;
      last.count += 1;
      last.recordIds.push(String(item.record.recordId ?? item.record.id ?? ''));
    } else {
      sequences.push({ key: item.key, start: item.start, end: item.end, count: 1,
        label: item.record.school || item.record.school_name_snapshot
          || item.record.destinationAddress || item.record.destination_address_snapshot || '',
        recordIds: [String(item.record.recordId ?? item.record.id ?? '')] });
    }
  }
  return sequences;
}

export function dailyTravelReportStatus(records, report) {
  const hasPhysical = buildDailyTravelLegs(records).length > 0;
  if (!hasPhysical) return 'not_required';
  if (report?.no_travel === true) return 'not_required';
  if (!report) return 'missing';
  return summarizeDailyTravel(report.legs).complete ? 'reported' : 'missing';
}
