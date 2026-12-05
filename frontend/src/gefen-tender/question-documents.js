import { SHAREPOINT_BASE } from './constants.js';

const site = new URL(SHAREPOINT_BASE);
const sitePath = site.pathname.split('/').slice(0, 3).join('/').toLowerCase();

function fileUrl(value) {
  try {
    const url = new URL(value);
    const path = decodeURIComponent(url.pathname).replace(/^\/:[a-z]:\/r(?=\/sites\/)/i, '');
    if (url.origin !== site.origin || url.username || url.password
      || !path.toLowerCase().startsWith(sitePath + '/')
      || !/\.[a-z0-9]{1,10}$/i.test(path.split('/').at(-1))) return null;
    return { url: url.href, path, name: path.split('/').at(-1) };
  } catch {
    return null;
  }
}

export function normalizeQuestionDocument(value) {
  if (!value || Object.keys(value).some((key) => !['name', 'type', 'url'].includes(key))
    || !['name', 'type', 'url'].every((key) => typeof value[key] === 'string' && value[key].trim() && !value[key].includes('\0'))) return null;
  const file = fileUrl(value.url.trim());
  if (!file || file.name.normalize() !== value.name.trim().normalize()) return null;
  return { name: value.name.trim(), type: value.type.trim(), url: file.url };
}

export function questionDocumentIdentity(url) {
  return fileUrl(url)?.path.normalize().toLowerCase();
}

export function questionDocuments(payload, basket, id) {
  const docs = payload?.question_documents?.[basket]?.[id];
  return Array.isArray(docs) ? docs : [];
}

export function visibleQuestionDocuments(payload, basket, id) {
  return questionDocuments(payload, basket, id).map(normalizeQuestionDocument).filter(Boolean);
}

const supportingTypes = {
  112: { 6: ['התאמה ורלוונטיות'], 21: ['מדדי הערכה', 'כלי הערכה'] },
  114: { 10: ['התאמה ורלוונטיות'], 13: ['מדדי הערכה'] },
  706: { 5: ['טבלת קריטריוני STEM'] }
};

export function questionDocumentTypes(basket, number) {
  return supportingTypes[Number(basket)]?.[Number(number)] || [];
}
