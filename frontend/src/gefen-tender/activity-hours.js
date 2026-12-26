// Derive both hour units from one schedule. A flexible/unknown scope stays unset.
export function activityHours(meetings, minutes, finalMinutes = null) {
  if (meetings == null || minutes == null || String(meetings).trim() === '' || String(minutes).trim() === '') return null;
  const count = Number(meetings);
  const duration = Number(minutes);
  if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(duration) || duration <= 0) return null;
  const hasFinal = finalMinutes != null && String(finalMinutes).trim() !== '';
  const finalDuration = hasFinal ? Number(finalMinutes) : duration;
  if (!Number.isSafeInteger(finalDuration) || finalDuration <= 0) return null;
  const total = (count - 1) * duration + finalDuration;
  if (!Number.isSafeInteger(total)) return null;
  return { clock: total / 60, academic: total / 45 };
}
export function formatActivityHours(hours) {
  return hours == null ? '—' : String(Math.round(hours * 100) / 100);
}

/** Display complete 45-minute periods and any remaining minutes, without rounding the schedule. */
export function formatAcademicHours(hours) {
  if (hours == null || !Number.isFinite(hours)) return '—';
  const minutes = Math.round(hours * 45);
  const whole = Math.floor(minutes / 45);
  const remainder = minutes % 45;
  return remainder ? `${whole} + ${remainder} דק׳` : String(whole);
}
