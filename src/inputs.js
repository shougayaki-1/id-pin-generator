import { InputError, readCSV, pinList } from './csv.js';

function ascii(value) {
  return String(value ?? '').trim().replace(/[０-９Ａ-Ｚａ-ｚ：／]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

// Do not run numeric normalisation on names, relations, IDs or PINs.
export function quantity(value) {
  const raw = ascii(value);
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  }
  if (/^[零〇]$/.test(raw)) return 0;
  const digit = c => '〇一二三四五六七八九'.indexOf(c);
  if (/^[一二三四五六七八九]$/.test(raw)) return digit(raw);
  const m = raw.match(/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/);
  if (!m) return null;
  return 10 * (m[1] ? digit(m[1]) : 1) + (m[2] ? digit(m[2]) : 0);
}

export function studentKey(value) {
  const raw = ascii(value).toUpperCase();
  const compact = raw.match(/^([1-9])([1-9A-Z])(\d{2})$/);
  const japanese = raw.match(/^(.+?)\s*年\s*(.+?)\s*組\s*(.+?)\s*番$/);
  const parts = compact?.slice(1) ?? japanese?.slice(1) ?? raw.split(/\s*[-－ー‐‑–—−]\s*|\s+/);
  if (parts.length !== 3) return null;
  const year = quantity(parts[0]);
  const group = /^[A-Z]$/.test(parts[1]) ? parts[1] : quantity(parts[1]);
  const number = quantity(parts[2]);
  if (!(year >= 1 && year <= 9) || !/^[1-9A-Z]$/.test(String(group)) || !(number >= 1 && number <= 99)) return null;
  return `${year}${group}${String(number).padStart(2, '0')}`;
}

// Validate calendar fields before comparison. Unzoned Forms times use JST.
// Never rely on the browser locale, Date.parse rollover or the input row order.
export function timestamp(value) {
  const raw = ascii(value).replace(/^(\d{4})年(\d{1,2})月(\d{1,2})日/, '$1/$2/$3');
  const m = raw.match(/^(\d{4})([/-])(\d{1,2})\2(\d{1,2})(?:T|\s+)(午前|午後)?\s*(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return null;
  const y = Number(m[1]), month = Number(m[3]), day = Number(m[4]);
  let h = Number(m[6]);
  const minute = Number(m[7]), second = Number(m[8] ?? 0);
  if (m[5]) {
    if (h < 1 || h > 12) return null;
    h = h % 12 + (m[5] === '午後' ? 12 : 0);
  }
  if (y < 1000 || h > 23 || minute > 59 || second > 59) return null;
  const t = Date.UTC(y, month - 1, day, h, minute, second, Number((m[9] ?? '').padEnd(3, '0')));
  const date = new Date(t);
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  let offset = 540;
  if (m[10] === 'Z') offset = 0;
  else if (m[10]) {
    const hours = Number(m[10].slice(1, 3)), minutes = Number(m[10].slice(-2));
    if (hours > 23 || minutes > 59) return null;
    offset = (hours * 60 + minutes) * (m[10][0] === '-' ? -1 : 1);
  }
  return t - offset * 60000;
}

const normalizeHeader = text => text.normalize('NFKC').toLowerCase().replace(/[\s:・_()【】\[\]]/g, '');

function headerSlot(header) {
  const m = header.match(/(?:招待者|招待客|来場者|来場客|ゲスト|入場者)(?:第)?(\d+)/)
    ?? header.match(/(\d+)人目(?:の)?(?:招待者|招待客|来場者|ゲスト)/)
    ?? header.match(/(?:氏名|名前|続柄|関係)(\d+)$/);
  if (!m) return null;
  const number = Number(m[1]);
  if (number < 1 || number > 20) throw new InputError('slot_range', '招待者欄の番号は1〜20です。見出しを確認してください。', 1);
  return number;
}

function matchField(headers, id, label, test, required = true, slot = 0) {
  const candidates = [];
  headers.forEach((h, i) => { if (test(h, i)) candidates.push(i); });
  const auto = candidates.length === 1 ? candidates[0] : -1;
  return { id, label, slot, candidates, required, auto, selected: auto, manual: false };
}

export function guestFields(headers, slot) {
  const suffix = h => {
    if (headerSlot(h) !== slot) return '';
    // Use an allow-list: "招待者1の保護者氏名" or a phonetic column isn't the guest.
    const match = h.match(/^(?:(?:招待者|招待客)(?:第)?\d+(?:人目)?|\d+人目(?:の)?(?:招待者|招待客))(?:の)?(.+)$/);
    return match?.[1] ?? '';
  };
  return [
    matchField(headers, 'guest' + slot, `招待者${slot} 氏名`,
      h => /^(?:氏名|名前|お名前)(?:漢字)?$/.test(suffix(h)), true, slot),
    matchField(headers, 'relation' + slot, `招待者${slot} 続柄`,
      h => /^(?:生徒との|本人との)?(?:続柄|関係)$/.test(suffix(h)),
      headers.some(h => headerSlot(h) === slot && /続柄|関係/.test(h)), slot)
  ];
}

function mapForm(key, original) {
  const headers = original.map(normalizeHeader);
  const fields = [
    matchField(headers, 'time', '完了時刻', h => /^(完了時刻|完了日時|タイムスタンプ|timestamp|completiontime)$/.test(h)),
    matchField(headers, 'key', '年組番号', h => /^(生徒の?)?(年組番号|年組出席番号|学年組番号|組番号)$/.test(h)),
    matchField(headers, 'student', '生徒氏名', h => /^(生徒|本人|申請生徒)(本人)?の?(氏名|名前|お名前)$/.test(h))
  ];
  if (key === 'parent') {
    fields.push(matchField(headers, 'count', '入場予定人数',
      h => /^(?:保護者(?:等)?の?)?(?:入場予定人数|入場人数|来場予定人数|人数|来場者数|保護者数)$/.test(h)));
  } else {
    const slots = new Set(headers.map(headerSlot).filter(Boolean));
    if (!slots.size) slots.add(1);
    for (const slot of [...slots].sort((a, b) => a - b)) fields.push(...guestFields(headers, slot));
  }
  return fields;
}

// Unrecognised questions must not silently disappear when other slots match.
// Exempt only standard Forms metadata. Other populated columns need a decision.
export function unassigned(source) {
  if (!source.ignored) return [];
  const mapped = new Set(source.fields.map(field => field.selected));
  const columns = [];
  source.header.cells.forEach((name, column) => {
    if (mapped.has(column) || /^(id|開始時刻|開始日時|メール|メールアドレス|電子メール|名前|最終変更時刻|starttime|email|lastmodifiedtime)$/.test(normalizeHeader(name))) return;
    const row = source.records.find(r => r.cells[column].trim());
    if (row) columns.push({ column, name, example: row.cells[column] });
  });
  return columns;
}

export function mappingErrors(source) {
  const errors = [];
  const selected = new Map();
  const header = source.header;
  for (const f of source.fields) {
    const { id, label, candidates, required, selected: col } = f;
    if (!Number.isInteger(col) || col < 0 || col >= header.cells.length) {
      if (required || candidates.length || col !== -1) {
        const why = !f.manual && candidates.length > 1 ? '候補が複数あります。' : '列が未指定です。';
        errors.push(new InputError('unresolved', `${label}の${why}見出しと値を確認して列を選んでください。`, header.line, id));
      }
    } else if (selected.has(col)) {
      errors.push(new InputError('reused', `${col + 1}列目を「${selected.get(col)}」と「${label}」に使っています。別々の列を選んでください。`, header.line, id));
    } else selected.set(col, label);
  }
  for (const { column, name } of unassigned(source)) {
    if (source.ignored.has(column)) continue;
    errors.push(new InputError('unassigned', `${column + 1}列目「${name}」に値があります。回答欄を割り当てるか、招待者の情報でないことを確認してください。`, header.line, 'extra' + column));
  }
  return errors;
}

function checkMaster(header) {
  const [key, id, quota] = header.cells.map(normalizeHeader);
  if (header.cells.length !== 3 || !/^(年組番号|年組出席番号|学年組番号)$/.test(key) ||
      !/^(生徒)?id$/.test(id) || !/^(許可した土曜券の枚数|許可枚数|許可枠|割当枠|割り当て枠|招待枠|上限|枠|枚数|quota)$/.test(quota)) {
    throw new InputError('master_header', '見出しを「年組番号,ID,許可した土曜券の枚数」の順で3列にしてください。', header.line);
  }
}

export function parseSource(key, text) {
  const result = { records: [], errors: [], fields: [] };
  try {
    const rows = readCSV(text);
    if (key === 'pins') return { ...result, ...pinList(rows) };
    if (!rows.length) throw new InputError('empty', '見出しとデータを入力してください。');
    const [header, ...records] = rows;
    Object.assign(result, { header, records });
    if (key === 'master') checkMaster(header);
    else result.fields = mapForm(key, header.cells);
    if (key === 'invite') result.ignored = new Set();
    if (!records.length) throw new InputError('empty', '見出しのみです。データを加えるか、使わないフォームを消去してください。', header.line);
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    result.errors.push(e);
  }
  return result;
}

export function mappedExample(source, field) {
  const index = field.selected;
  if (index < 0) return '';
  const value = source.records.find(row => row.cells[index].trim())?.cells[index] ?? '';
  return displayValue(field.id, value);
}

export function displayValue(field, value) {
  const safe = { key: studentKey, count: quantity, quota: quantity };
  const normalized = Object.hasOwn(safe, field) ? safe[field](value) : null;
  return normalized !== null && String(normalized) !== value ? `${value} → ${normalized}` : value;
}
