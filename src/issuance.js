import { writeCSV } from './csv.js';

const letters = 'エー ビー シー ディー イー エフ ジー エイチ アイ ジェイ ケー エル エム エヌ オー ピー キュー アール エス ティー ユー ブイ ダブリュー エックス ワイ ゼット'.split(' ');

export function furigana(pin) {
  return [...pin].map(c => /^[A-Za-z]$/.test(c) ? letters[c.toUpperCase().charCodeAt(0) - 65] : c).join('・');
}

export const fileTypes = {
  system: { filename: 'system_import.csv', title: 'Web登録用', unit: '枚' },
  print: { filename: 'print_merge.csv', title: 'Word差し込み印刷用', unit: '人' },
  warnings: { filename: 'warnings_list_adjust.csv', title: '調整対象者一覧', unit: '件' }
};

export const reasons = {
  missing: '割り当てマスターに生徒の年組番号なし',
  blank: '割り当てマスターのID未設定',
  parentLimit: '保護者枠制限の上限超過',
  inviteLimit: '招待可能制限枠の上限超過'
};

function outputHeaders(slots) {
  const print = ['年組番号', '生徒氏名', '生徒_ID', '割当枠', '保護者_人数', '保護者_ID', '保護者_PIN', '保護者_フリガナ'];
  for (let i = 1; i <= slots; i++) {
    for (const field of ['氏名', '続柄', 'ID', 'PIN', 'フリガナ']) print.push(`招${i}_${field}`);
  }
  return {
    print,
    system: ['ID', 'PIN', '券種', '年組番号', '生徒氏名', '来場者名', '続柄', '入場人数'],
    warnings: ['年組番号', '生徒氏名', '配付可能制限枠数', '申請総数', '申請来場者全員', '発行された来場者', '除外(カット)された来場者', '除外理由']
  };
}

function ensure(condition) {
  if (!condition) throw new Error('発券結果の照合に失敗しました。入力を確認し、再実行してください。');
}

// Validate both representations against the source in assignment order.
// Also called just before a file can leave the application.
function verify(plan, rows) {
  const { students, totals, pins, slots, adjustments } = plan;
  const used = new Set();
  let cursor = 0, parents = 0, visitors = 0;
  ensure(rows.print.length === students.length && students.length === totals.students);
  for (const [index, student] of students.entries()) {
    const { key, name, id, quota, parent, guests } = student;
    const print = rows.print[index];
    ensure(print.length === 8 + 5 * slots && guests.length <= slots);
    ensure(print[0] === key && print[1] === name && print[2] === id && print[3] === quota);
    function check(type, visitor, relation, count, offset) {
      const line = rows.system[cursor];
      const pin = pins[cursor++];
      ensure(id && pin && !used.has(pin));
      used.add(pin);
      ensure(line?.length === 8 && line[0] === id && line[1] === pin && line[2] === type);
      ensure(line[3] === key && line[4] === name && line[5] === visitor && line[6] === relation && line[7] === count);
      ensure(print[offset] === id && print[offset + 1] === pin && print[offset + 2] === furigana(pin));
      visitors += count;
    }
    if (parent > 0) {
      ensure(print[4] === parent);
      check('入場券', name + 'の保護者', '保護者', parent, 5);
      parents++;
    } else {
      ensure((print[4] === '' || print[4] === 0) && print.slice(5, 8).every(v => v === ''));
    }
    guests.forEach(({ name, relation }, i) => {
      const start = 8 + 5 * i;
      ensure(print[start] === name && print[start + 1] === relation);
      check('招待券', name, relation, 1, start + 2);
    });
    ensure(print.slice(8 + 5 * guests.length).every(v => v === ''));
  }
  ensure(cursor === rows.system.length && cursor === totals.required && parents === totals.parents);
  ensure(cursor - parents === totals.guests && visitors === totals.visitors && !totals.shortage);
  ensure(rows.warnings.length === adjustments.length);
  ensure(adjustments.reduce((n, a) => n + a.excluded, 0) === totals.excluded);
  ensure(totals.requested === visitors + totals.excluded);
  for (const [i, a] of adjustments.entries()) {
    const row = rows.warnings[i];
    ensure(row.length === 8 && row[0] === a.key && row[1] === a.name && row[2] === a.limit && row[3] === a.requested);
    ensure(row[4] === a.all && row[5] === a.accepted && row[6] === a.cut && row[7] === reasons[a.reason]);
    ensure(a.excluded > 0 && a.requested === a.allowed + a.excluded);
  }
}

function allocate({ students, pins, slots, adjustments }) {
  const system = [], print = [];
  for (const { key, name, id, quota, parent, guests } of students) {
    const row = [key, name, id, quota, parent ?? ''];
    function issue(type, visitor, relation, count) {
      const pin = pins[system.length];
      ensure(pin);
      system.push([id, pin, type, key, name, visitor, relation, count]);
      row.push(id, pin, furigana(pin));
    }
    if (parent) issue('入場券', name + 'の保護者', '保護者', parent);
    else row.push('', '', '');
    for (const guest of guests) {
      row.push(guest.name, guest.relation);
      issue('招待券', guest.name, guest.relation, 1);
    }
    while (row.length < 8 + 5 * slots) row.push('');
    print.push(row);
  }
  const warnings = adjustments.map(a => [a.key, a.name, a.limit, a.requested, a.all, a.accepted, a.cut, reasons[a.reason]]);
  return { system, print, warnings };
}

// Compare each student's original answer slot, even when earlier tickets disappeared.
// Only held for this window. Comparison data never authorizes a download.
export function comparison(plan, previous) {
  const tickets = new Map();
  const diff = { added: 0, cancelled: 0, changed: 0, reassigned: 0 };
  for (const { key, id, name, parent, guests } of plan.students) {
    function add(slot, details) {
      const keySlot = `${key}/${slot}`;
      const pin = plan.pins[tickets.size];
      const data = JSON.stringify([id, name, details]);
      tickets.set(keySlot, { data, pin });
      const old = previous?.get(keySlot);
      if (!old) diff.added++;
      else {
        if (old.pin !== pin) diff.reassigned++;
        if (old.data !== data || old.pin !== pin) diff.changed++;
      }
    }
    if (parent) add(0, parent);
    for (const g of guests) add(g.slot, [g.name, g.relation]);
  }
  if (previous) for (const key of previous.keys()) if (!tickets.has(key)) diff.cancelled++;
  // A PIN might move to a newly added slot even if no continuing slot changes.
  const oldOwner = new Map();
  if (previous) for (const [key, t] of previous) oldOwner.set(t.pin, key);
  diff.moved = [...tickets].filter(([key, t]) => oldOwner.has(t.pin) && oldOwner.get(t.pin) !== key).length;
  return { tickets, diff: previous ? diff : null };
}

export class Issuance {
  #saved = null;
  #previous = null;

  invalidate() { this.#saved = null; }

  preview(plan) {
    return comparison(plan, this.#previous).diff;
  }

  commit(plan) {
    this.invalidate();
    ensure(!plan.issues.length && !plan.totals.shortage);
    const rows = allocate(plan);
    verify(plan, rows);
    const headers = outputHeaders(plan.slots);
    const csv = {};
    const counts = {};
    for (const type of Object.keys(fileTypes)) {
      counts[type] = rows[type].length;
      csv[type] = writeCSV(headers[type], rows[type]);
    }
    const { tickets, diff } = comparison(plan, this.#previous);
    this.#previous = tickets;
    this.#saved = { plan, rows, csv };
    return { counts, diff };
  }

  download(type) {
    const saved = this.#saved;
    ensure(saved && Object.hasOwn(fileTypes, type));
    try {
      verify(saved.plan, saved.rows);
      ensure(type !== 'warnings' || saved.rows.warnings.length > 0);
      return { filename: fileTypes[type].filename, content: saved.csv[type] };
    } catch (error) {
      this.invalidate();
      throw error;
    }
  }
}
