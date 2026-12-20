// ISO day, never the student's/instructor's local timezone.
export function meetingClock(activity, date, meeting = {}) {
  const override = activity.meeting_time_overrides?.[String(date).slice(0, 10)];
  return {
    start_time: override?.start_time ?? (meeting.start_time || activity.start_time),
    end_time: override?.end_time ?? (meeting.end_time || activity.end_time)
  };
}
