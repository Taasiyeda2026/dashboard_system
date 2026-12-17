export function meetingCancellationCheckboxHtml({ cancelled = false, date = '' } = {}) {
  return `<label><input type="checkbox" data-meeting-cancelled${cancelled ? ' checked' : ''}${date ? '' : ' disabled'}> בוטל</label>`;
}

export function meetingCancellationsFromForm(form) {
  const entries = [];
  form.querySelectorAll('[data-meeting-dates-edit] [data-meeting-cancelled]:checked').forEach((input) => {
    const dateInput = input.closest('.activity-drawer__date-card')?.querySelector('[data-meeting-idx]');
    if (dateInput?.value) entries.push([Number(dateInput.dataset.meetingIdx) + 1, dateInput.value]);
  });
  return Object.fromEntries(entries);
}
