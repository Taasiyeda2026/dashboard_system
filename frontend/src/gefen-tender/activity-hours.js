// Derive both hour units from one schedule. A flexible/unknown scope stays unset.
export function activityHours(meetings, minutes) {
  if (meetings == null || minutes == null || String(meetings).trim() === '' || String(minutes).trim() === '') return null;
  const count = Number(meetings);
  const duration = Number(minutes);
  if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(duration) || duration <= 0) return null;
  const total = count * duration;
  if (!Number.isSafeInteger(total)) return null;
  return { clock: total / 60, academic: total / 45 };
}
export function formatActivityHours(hours) {
  return hours == null ? '—' : String(Math.round(hours * 100) / 100);
}
