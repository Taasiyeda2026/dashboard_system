// Legacy dates hold one clock. A double date has a clock per physical date_N slot.
export function meetingClock(activity, date, meeting = {}) {
  const day = activity.meeting_time_overrides?.[String(date).slice(0, 10)];
  const override = day?.by_slot ? day.by_slot[meeting.slot ?? meeting.meeting_no] : day;
  return {
    start_time: override?.start_time ?? (meeting.start_time || activity.start_time),
    end_time: override?.end_time ?? (meeting.end_time || activity.end_time)
  };
}

export function clocksOnDay(activity, date) {
  const resolved = activity.resolved_meetings?.filter(m => (m.meeting_date || m.date) === date);
  if (resolved?.length) return resolved;
  const clocks = activity.meeting_time_overrides?.[date]?.by_slot;
  if (!clocks) return [meetingClock(activity, date)];
  return Object.keys(clocks).map(key => ({
    meeting_no: Number(key), meeting_id: activity.row_id ? activity.row_id + '#' + key : '',
    ...clocks[key]
  }));
}
