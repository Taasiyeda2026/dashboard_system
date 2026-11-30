import { EXCEL_FORMS } from './constants.js';
import { catalogRefForExport } from './knowledge-fill.js';
import { normalizePersonExperienceRecords, normalizePersonRecommenders } from './program-records.js';

/** Default empty cell maps — user completes after uploading official templates. */
export const DEFAULT_TEMPLATE_MAPS = {
  159: {
    sheet: 'גיליון1',
    columns: {
      name: 'A',
      domain: 'B',
      detail: 'C',
      contact_name: 'D',
      phone: 'E',
      relation: 'F',
      cv: 'G'
    },
    start_row: 2,
    notes: 'יש לאמת מול NISAYON_MEFATCHIM_159 לאחר העלאת תבנית המקור'
  },
  160: {
    sheet: 'גיליון1',
    columns: {
      name: 'A',
      domain: 'B',
      detail: 'C',
      contact_name: 'D',
      phone: 'E',
      relation: 'F',
      cv: 'G'
    },
    start_row: 2,
    notes: 'יש לאמת מול NISAYON_MAFIILIM_160 לאחר העלאת תבנית המקור'
  },
  174: {
    sheet: 'גיליון1',
    columns: {
      meeting: 'A',
      audience: 'B',
      topics: 'C',
      content: 'D',
      methods: 'E',
      skills: 'F',
      catalog_ref: 'G'
    },
    start_row: 2,
    notes: 'יש לאמת מול TOCHNIT_LEMIDA_174 לאחר העלאת תבנית המקור'
  }
};

function personFormRows(person, roleHint = '') {
  const p = person.payload || {};
  const exps = normalizePersonExperienceRecords(p.person_experience_records);
  const recs = normalizePersonRecommenders(p.person_recommenders);
  const primaryRec = recs[0] || {};
  const cvYesNo = (p.cv_url || (Array.isArray(p.documents) && p.documents.length) || p.cv_attached === true)
    ? 'כן'
    : (p.cv_attached === false ? 'לא' : '');
  if (exps.length) {
    return exps.map((e) => ({
      name: person.title,
      domain: e.domain || p.experience_domain || '',
      detail: e.detail || '',
      contact_name: e.contact_name || primaryRec.name || p.recommender_name || '',
      phone: e.phone || primaryRec.phone || p.recommender_phone || '',
      relation: e.relation || primaryRec.relation || p.recommender_relation || '',
      cv: cvYesNo || p.cv_url || '',
      role: e.role || roleHint
    }));
  }
  return [{
    name: person.title,
    domain: p.experience_domain || p.roles || '',
    detail: p.development_experience || p.teaching_experience || p.experience || '',
    contact_name: primaryRec.name || p.recommender_name || '',
    phone: primaryRec.phone || p.recommender_phone || '',
    relation: primaryRec.relation || p.recommender_relation || '',
    cv: cvYesNo || p.cv_url || '',
    role: roleHint
  }];
}

export function templateMeta(code, payload = {}) {
  const form = EXCEL_FORMS.find((f) => f.code === Number(code));
  return {
    code: Number(code),
    title: form?.title || String(code),
    file: form?.file || '',
    sharepoint_url: payload.sharepoint_url || '',
    storage_path: payload.storage_path || '',
    mapping: payload.mapping || DEFAULT_TEMPLATE_MAPS[Number(code)] || { sheet: '', columns: {}, start_row: 2 },
    uploaded_at: payload.uploaded_at || null,
    mapping_verified: payload.mapping_verified === true
  };
}

function setCell(ws, addr, value) {
  const v = value == null ? '' : value;
  ws[addr] = { t: typeof v === 'number' ? 'n' : 's', v };
}

/**
 * Fill an uploaded official workbook in-memory using a cell map.
 * Does not invent structure — copies the uploaded template and writes mapped cells only.
 */
export function fillTemplateWorkbook(XLSX, templateArrayBuffer, mapping, rows) {
  const wb = XLSX.read(templateArrayBuffer, { type: 'array', cellStyles: true });
  const sheetName = mapping.sheet && wb.SheetNames.includes(mapping.sheet)
    ? mapping.sheet
    : wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws) throw new Error('גיליון לא נמצא בתבנית');
  const start = Number(mapping.start_row || 2);
  const cols = mapping.columns || {};
  rows.forEach((row, i) => {
    const r = start + i;
    Object.entries(cols).forEach(([key, col]) => {
      if (!col) return;
      setCell(ws, `${col}${r}`, row[key] ?? '');
    });
  });
  // refresh range
  if (!ws['!ref']) ws['!ref'] = 'A1';
  return wb;
}

export function rowsForForm(code, program, peopleRows = []) {
  const p = program.payload || {};
  const grades = String(p.grades || p.details?.grades || '').trim();
  if (Number(code) === 151) {
    return (Array.isArray(p.stem_criteria) ? p.stem_criteria : []).flatMap((group) =>
      (group.criteria || []).map((criterion) => ({
        group: group.group || group.title || '',
        group_min: group.minimum ?? '',
        criterion: criterion.label || criterion.id || '',
        students: criterion.students || '',
        educators: criterion.educators || '',
        evidence: typeof criterion.sources === 'string' ? criterion.sources : JSON.stringify(criterion.sources || []),
        notes: criterion.notes || ''
      }))
    );
  }
  if (Number(code) === 159) {
    const ids = p.developer_ids || [];
    const fromIds = peopleRows.filter((r) => ids.includes(r.id));
    if (fromIds.length) {
      return fromIds.flatMap((r) => personFormRows(r, 'מפתח'));
    }
    return String(p.developers || '').split(/\n+/).filter(Boolean).map((name) => ({
      name: name.trim(), domain: '', detail: '', contact_name: '', phone: '', relation: '', cv: ''
    }));
  }
  if (Number(code) === 160) {
    const ids = p.operator_ids || [];
    const fromIds = peopleRows.filter((r) => ids.includes(r.id));
    if (fromIds.length) {
      return fromIds.flatMap((r) => personFormRows(r, 'מפעיל'));
    }
    return String(p.operators || '').split(/\n+/).filter(Boolean).map((name) => ({
      name: name.trim(), domain: '', detail: '', contact_name: '', phone: '', relation: '', cv: ''
    }));
  }
  if (Number(code) === 174) {
    if (Array.isArray(p.syllabus_sessions) && p.syllabus_sessions.length) {
      return p.syllabus_sessions.map((item, i) => {
        const stage = item.age_stage && item.age_stage !== 'כללי' ? item.age_stage : '';
        const audience = String(item.audience || '').trim()
          || [stage, grades].filter(Boolean).join(' · ');
        return {
          meeting: item.meeting_label || item.meeting_number || item.meeting || (i + 1),
          audience,
          topics: item.topic || item.topics || '',
          content: item.content || '',
          methods: item.methods || '',
          skills: item.skills_values || item.skills || '',
          catalog_ref: catalogRefForExport(item) || String(item.catalog_ref || '').trim()
        };
      });
    }
    if (Array.isArray(p.syllabus_items) && p.syllabus_items.length) {
      return p.syllabus_items.map((item, i) => ({
        meeting: item.meeting ?? i + 1,
        audience: item.audience || grades || '',
        topics: item.topics || '',
        content: item.content || '',
        methods: item.methods || '',
        skills: item.skills || '',
        catalog_ref: item.catalog_ref || ''
      }));
    }
    return String(p.syllabus || '').split(/\n+/).filter(Boolean).map((line, i) => ({
      meeting: i + 1,
      audience: grades || '',
      topics: line.trim(),
      content: '',
      methods: '',
      skills: '',
      catalog_ref: ''
    }));
  }
  return [];
}

const xmlEscape = (value) => String(value ?? '').replace(/[&<>"']/g,
  (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
const xmlUnescape = (value) => String(value).replace(/&(amp|lt|gt|quot|apos);/g,
  (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity]));

/**
 * Patch only existing mapped input cells in the original XLSX ZIP. Everything
 * else (worksheets, styles, validations, formulas, merges, relationships, etc.)
 * is copied byte-for-byte at the entry-content level. Unlike a workbook
 * read/write cycle this never drops XML features the spreadsheet library
 * doesn't understand. Fail closed on unverified/missing maps or formula cells.
 */
export async function fillVerifiedTemplateFile(templateBytes, stored, rows) {
  if (stored?.mapping_verified !== true) throw new Error('מיפוי התבנית טרם אומת; ניתן להפיק חבילת נתונים בלבד');
  const mapping = stored.mapping;
  if (!mapping?.sheet || !mapping.columns || !Number.isInteger(Number(mapping.start_row))
    || Number(mapping.start_row) < 1 || !Object.keys(mapping.columns).length) {
    throw new Error('מיפוי התבנית חסר או אינו תקין');
  }
  if (!rows.length) throw new Error('אין נתונים שמורים להפקה');
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import('fflate');
  const files = unzipSync(new Uint8Array(templateBytes), {
    filter: (file) => {
      if (file.originalSize > 20_000_000) throw new Error('תבנית גדולה מדי לעיבוד בטוח');
      return true;
    }
  });
  if (Object.keys(files).some((path) => path.startsWith('_xmlsignatures/'))) {
    throw new Error('התבנית חתומה דיגיטלית; מילוי אוטומטי יפגע בחתימה ולכן נעצר');
  }
  const workbook = strFromU8(files['xl/workbook.xml'] || new Uint8Array());
  const sheets = [...workbook.matchAll(/<sheet\b([^>]+)\/?>/g)].map((match) => {
    const attrs = Object.fromEntries([...match[1].matchAll(/([\w:]+)="([^"]*)"/g)]
      .map((item) => [item[1], xmlUnescape(item[2])]));
    return attrs;
  });
  const sheet = sheets.find((item) => item.name === mapping.sheet);
  if (!sheet) throw new Error('הגיליון הממופה אינו קיים בתבנית; לא נבחר גיליון חלופי');
  const rels = strFromU8(files['xl/_rels/workbook.xml.rels'] || new Uint8Array());
  const relationship = [...rels.matchAll(/<Relationship\b([^>]+)\/?>/g)]
    .map((match) => Object.fromEntries([...match[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]])))
    .find((item) => item.Id === sheet['r:id']);
  if (!relationship || relationship.TargetMode === 'External') throw new Error('מיפוי הגיליון אינו תקין');
  const sheetPath = relationship.Target.startsWith('/') ? relationship.Target.slice(1) : `xl/${relationship.Target}`;
  if (!files[sheetPath]) throw new Error('קובץ הגיליון הממופה חסר');
  let xml = strFromU8(files[sheetPath]);
  rows.forEach((row, index) => {
    for (const [field, column] of Object.entries(mapping.columns)) {
      if (!/^[A-Z]{1,3}$/.test(column)) throw new Error('עמודת מיפוי אינה תקינה');
      const address = `${column}${Number(mapping.start_row) + index}`;
      const cellRe = new RegExp(`<c\\b([^>]*?\\br="${address}"[^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/c>)`);
      const cell = cellRe.exec(xml);
      if (!cell) throw new Error(`תא ${address} אינו קיים בתבנית; יש לאמת את טווח המילוי`);
      if (/<(?:\w+:)?f(?:\s|\/|>)/.test(cell[2] || '')) throw new Error(`תא ${address} מכיל נוסחה ולא יידרס`);
      const attributes = cell[1].replace(/\s+t="[^"]*"/g, '');
      const value = row[field] ?? '';
      const content = typeof value === 'number' && Number.isFinite(value)
        ? `<c${attributes}><v>${value}</v></c>`
        : `<c${attributes} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
      // Use a function replacement: answer text containing $& must stay literal.
      xml = xml.replace(cellRe, () => content);
    }
  });
  files[sheetPath] = strToU8(xml);
  return zipSync(files);
}
