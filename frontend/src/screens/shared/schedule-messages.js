import { escapeHtml } from './html.js';

export function displayName(value) {
  return String(value || '').replace(/(?:ACT-|PAI-|REQ-)[\w-]+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, '').trim();
}

// Group presentation only. The original warnings remain the acknowledgement.
export function scheduleMessages(rows, describe) {
  const groups = new Map();
  for (const row of rows) {
    const title = displayName(describe({...row,date:''}));
    if (!groups.has(title)) groups.set(title,new Set());
    if (row.date) groups.get(title).add(displayName(describe(row)));
  }
  return '<ul>' + [...groups].map(([title,lines]) => {
    if (!lines.size) return '<li>' + escapeHtml(title) + '</li>';
    return '<li><details><summary>' + escapeHtml(title) + ' (' + lines.size + ')</summary>'
      + [...lines].map(line => '<p>' + escapeHtml(line) + '</p>').join('') + '</details></li>';
  }).join('') + '</ul>';
}
