import test from 'node:test';
import assert from 'node:assert/strict';
import { example, school } from './fixtures.mjs';
import { readCSV } from '../src/csv.js';
import { studentKey, quantity, timestamp, parseSource, mappedExample, displayValue } from '../src/inputs.js';
import { Workspace } from '../src/workspace.js';
import { inspect } from '../src/review.js';

function prepare(changes = {}, limits = {}) {
  const work = new Workspace(parseSource, inspect);
  work.configure(limits);
  for (const [name, text] of Object.entries({ ...example, ...changes })) work.input(name, text);
  work.validate();
  return work;
}

function issue(work) {
  assert.deepEqual(work.plan.issues, []);
  work.issue();
  const rows = type => readCSV(work.download(type).content).map(r => r.cells);
  return { system: rows('system'), print: rows('print'), warnings: work.result.counts.warnings ? rows('warnings') : [] };
}

function blocked(work, code) {
  assert.ok(work.plan.issues.some(e => e.code === code), JSON.stringify(work.plan.issues));
  assert.throws(() => work.issue());
  for (const type of ['system', 'print', 'warnings']) assert.throws(() => work.download(type));
}

test('01,02 生徒IDと使用順が生成元に一致、両フォーム・片方ずつ', () => {
  for (const pins of [example.pins, 'P101\nP102\nP103', 'PIN\nP101\nP102\nP103']) {
    const { system, print } = issue(prepare({ pins }));
    assert.deepEqual(system.slice(1).map(t => t.slice(0, 2)), ['P101', 'P102', 'P103'].map(p => ['A102', p]));
    assert.equal(print[1].length, 18);
    assert.deepEqual([6, 11, 16].map(i => print[1][i]), ['P101', 'P102', 'P103']);
    assert.equal(print[1][7], 'ピー・1・0・1');
  }
  assert.equal(issue(prepare({ parent: '' })).system.length, 3);
  assert.equal(issue(prepare({ invite: '' })).system.length, 2);
  blocked(prepare({ invite: '', parent: '' }), 'no_forms');
  blocked(prepare({ master: '' }), 'required');
  blocked(prepare({ pins: '' }), 'required');
});

test('03,27,43 3枚→不足1件→見出しのみ→補充で旧結果や途中結果が残らない', () => {
  const w = prepare();
  issue(w);
  w.input('pins', 'P101\nP102');
  const { required, available, shortage } = w.validate().totals;
  assert.deepEqual([required, available, shortage], [3, 2, 1]);
  blocked(w, 'shortage');
  w.input('pins', 'PIN');
  w.validate();
  blocked(w, 'empty');
  w.input('pins', example.pins);
  w.validate();
  assert.equal(issue(w).system.length, 4);
  blocked(prepare({ pins: 'X\nX\nX' }), 'duplicate_pin');
});

test('05,06 番号重複とIDの重複は異なる原因。両行番号を示す', () => {
  for (const [row, code] of [['1-1-02,A555,3', 'duplicate_number'], ['1103,A102,3', 'duplicate_id']]) {
    const w = prepare({ master: example.master + '\n' + row });
    blocked(w, code);
    assert.match(w.plan.issues[0].message, /2行目.+3行目/);
  }
});

test('07 フォーム間・再回答内の氏名違いは集約前に保留', () => {
  blocked(prepare({ invite: example.invite.replace('甲', '乙') }), 'name_across');
  blocked(prepare({ parent: example.parent + '\n2026/05/01 09:00,1-1-02,生徒乙,2' }), 'name_within');
  const same = prepare({ invite: example.invite.replace('招待客Ａ', '生徒甲') });
  assert.equal(issue(same).system[2][5], '生徒甲');
});

test('08,23,41 年組番号の表記を統一し、曖昧な番号では止める', () => {
  for (const raw of ['1102', '1-1-02', '１－１－０２', '1年1組2番', '1 1 02', '一 年 一 組 二 番', '１ー１ー２']) {
    const w = prepare({ parent: example.parent.replace('1102', raw), master: example.master.replace('1102', raw) });
    assert.equal(studentKey(raw), '1102');
    assert.equal(issue(w).print.length, 2);
  }
  for (const raw of ['1112', '一年一組十二番', '1年1組12番', '１－１－１２', '一-一-十二', '1 1 12', '１年１組１２番']) assert.equal(studentKey(raw), '1112');
  assert.equal(studentKey('１年ａ組２番'), '1A02');
  for (const raw of ['112', '', '1#1#02', '不明', '1-1-00', '1-1', '1.1.2']) {
    assert.equal(studentKey(raw), null);
    blocked(prepare({ parent: example.parent.replace('1102', raw) }), 'number');
  }
});

test('09,10,11,31 必須列の未指定・同点・重複を停止して手動選択で回復', () => {
  for (const [header, field, column] of [['年組番号', 'key', 1], ['入場予定人数', 'count', 3], ['完了時刻', 'time', 0], ['生徒氏名', 'student', 2]]) {
    const w = prepare({ parent: example.parent.replace(header, '新設問') + '\n2026/06/01 11:00,1102,生徒甲,1' });
    blocked(w, 'unresolved');
    w.remap('parent', field, column);
    assert.equal(issue(w).system[1][7], '1');
    w.remap('parent', field, -1);
    blocked(w, 'unresolved');
  }
  const w = prepare({ parent: example.parent.replace('年組番号', '年組番号,年組番号').replace('1102', '1102,1102') });
  blocked(w, 'unresolved');
  w.remap('parent', 'key', 1);
  issue(w);
  w.resetMapping('parent');
  blocked(w, 'unresolved');
  w.remap('invite', 'guest1', 2);
  blocked(w, 'reused');
});

test('12,13 不正日時・同時刻の矛盾を保留し、有効な最新回答のみ採用', () => {
  const newer = '\n2026/06/01 11:00:00,1102,生徒甲,1';
  const w = prepare({ parent: example.parent + newer + '\n2026/06/01 09:00,1102,生徒甲,3' });
  assert.equal(w.plan.superseded.parent, 2);
  assert.equal(issue(w).print[1][4], '1');
  assert.equal(timestamp('2026-06-01T02:00:00Z'), timestamp('2026/6/1 11:00'));
  assert.equal(timestamp('2026年6月1日 午後1:00'), timestamp('2026-06-01T13:00:00+09:00'));
  for (const invalid of ['2026/02/29 10:00', '2026/1/1 25:00', '2026-12-11', 'x', '']) {
    blocked(prepare({ parent: example.parent.replace('2026/06/01 10:00', invalid) + newer }), 'time');
  }
  blocked(prepare({ parent: example.parent + newer.replace('11:', '10:') }), 'tie');
});

test('14,15,47 数値の例・計算が一致し、空欄・負数・小数を0と区別', () => {
  for (const raw of ['２', '二', '2']) {
    const w = prepare({ parent: example.parent.slice(0, -1) + raw, master: example.master.slice(0, -1) + raw });
    const p = w.sources.parent;
    assert.equal(mappedExample(p, p.fields[3]), displayValue('quota', raw));
    assert.deepEqual(issue(w).print[1].slice(3, 5), ['2', '2']);
  }
  for (const raw of ['', '-2', '0.5', '２人', '1e2', 'a1', '9007199254740993']) {
    assert.equal(quantity(raw), null);
    blocked(prepare({ parent: example.parent.slice(0, -1) + raw }), 'count');
    blocked(prepare({ master: example.master.slice(0, -1) + raw }), 'quota');
  }
  const zero = issue(prepare({ parent: example.parent.slice(0, -1) + '０' }));
  assert.equal(zero.print[1][4], '0');
  assert.equal(zero.system.length, 3);
});

test('16,17 招待者1/2/10と来場者の区別、列の手動指定', () => {
  const wide = example.invite.replaceAll('者1', '者１').replaceAll('者2', '者２');
  assert.equal(issue(prepare({ invite: wide })).system[3][5], '招待客Ｂ');
  const ten = prepare({ invite: wide.replaceAll('者２', '者１０') });
  assert.equal(ten.plan.slots, 10);
  assert.equal(issue(ten).system[3][5], '招待客Ｂ');
  const w = prepare({ invite: wide.replaceAll('招待者', '来場者') });
  blocked(w, 'unresolved');
  for (const [i, field] of ['guest1', 'relation1', 'guest2', 'relation2'].entries()) w.remap('invite', field, i + 3);
  assert.equal(issue(w).system[2][5], '招待客Ａ');
});
test('18,25,45,46 未登録、ID空欄、保護者上限を排他的に計上', () => {
  const limits = { unlimited: false, parents: '2' };
  for (const [master, reason] of [['1102,,2', 'blank'], ['1103,B103,3', 'missing'], ['1102,A102,2', 'parentLimit']]) {
    for (const count of [2, 7]) {
      const w = prepare({ master: example.master.split('\n')[0] + '\n' + master, parent: example.parent.slice(0, -1) + count, invite: '' }, limits);
      const { system, print, warnings } = issue(w);
      const valid = reason === 'parentLimit';
      assert.equal(system.length, valid ? 2 : 1);
      assert.equal(print.length, 2);
      assert.equal(print[1][0], master.slice(0, 4));
      assert.equal(w.plan.totals.excluded, count - (valid ? 2 : 0));
      if (!valid) {
        assert.ok(!Number(print[1][4]) && !print[1].slice(5, 8).join(''));
        assert.equal(warnings[1][5], '');
        assert.equal(warnings[1][2], '0');
        assert.equal(warnings[1][3], String(count));
      } else assert.equal(system[1][7], '2');
      if (w.plan.totals.excluded) {
        assert.equal(w.plan.adjustments[0].reason, reason);
        assert.equal(warnings.length, 2);
        assert.equal(warnings[1].length, 8);
      }
    }
  }
});

test('19,29,48 回答枠・上限・名簿・Word列を独立して処理、空欄を飛ばして先着順', () => {
  for (const quota of [0, 1, 2, 3]) {
    for (const limit of [1, 2, 3]) {
      const w = prepare({ master: example.master.slice(0, -1) + quota }, { guests: String(limit) });
      const accepted = Math.min(limit, quota, 2);
      const { system, print, warnings } = issue(w);
      assert.equal(print[1].length, 18);
      assert.equal(w.limits.guests, String(limit));
      assert.equal(system.length, 2 + accepted);
      assert.equal(w.plan.totals.excluded, 2 - accepted);
      if (accepted > 0) assert.equal(system[2][5], '招待客Ａ');
      if (accepted < 2) assert.match(warnings[1][6], /招待客Ｂ/);
    }
  }
  const w = prepare({ invite: example.invite.replace('招待客Ａ,友人', ',') }, { guests: '1', word: '3' });
  const output = issue(w);
  assert.equal(output.system[2][5], '招待客Ｂ');
  assert.equal(output.print[1].length, 23);
  blocked(prepare({ invite: example.invite.replace('招待客Ａ', '') }), 'orphan');
  blocked(prepare({}, { word: '1' }), 'word_width');
  for (const value of ['0', '-1', '', '3.5', '21']) {
    for (const key of ['word', 'guests', 'parents']) blocked(prepare({}, { unlimited: false, [key]: value }), 'limit');
  }
});

test('20,22,24,49 招待者名の原表記をプレビューとCSVで保持、タブ区切り', () => {
  for (const [raw, actual] of [['客Ａー１', '客Ａー１'], ['"客,甲"', '客,甲'], ['"客\n甲"', '客\n甲'], ['"客\t甲"', '客\t甲']]) {
    const w = prepare({ invite: example.invite.replace('招待客Ａ', raw) });
    const form = w.sources.invite;
    assert.equal(mappedExample(form, form.fields[3]), actual);
    const { system, print } = issue(w);
    assert.equal(system[2][5], actual);
    assert.equal(print[1][8], actual);
  }
  assert.equal(issue(prepare({ invite: example.invite.replaceAll(',', '\t') })).system.length, 4);
});

test('26,28,30 入力・設定変更後は必ず再検証。列は自動復元しない', () => {
  const w = prepare();
  issue(w);
  w.configure({ guests: '1' });
  assert.throws(() => w.download('system'));
  w.validate();
  const { system, print, warnings } = issue(w);
  assert.equal(system.length, 3);
  assert.equal(print[1][16], '');
  assert.equal(warnings[1][6], '招待客Ｂ');
  w.remap('invite', 'guest2', -1);
  w.configure({ guests: '3' });
  w.validate();
  blocked(w, 'unresolved');
  assert.equal(w.sources.invite.fields.find(f => f.id === 'guest2').selected, -1);
  assert.equal(w.sources.invite.fields.length, 7);
  w.input('invite', '   ');
  w.validate();
  assert.equal(issue(w).system.length, 2);
});

test('42 6学年900人・2列と1列で生成元の全2,700件を使用順で照合', () => {
  const data = school();
  const single = data.pins.split('\r\n').slice(1).map(s => s.split(',')[1]);
  for (const pins of [data.pins, single.join('\n')]) {
    const w = prepare({ ...data, pins });
    assert.deepEqual(w.plan.totals, { students: 900, parents: 900, guests: 1800, visitors: 3600, required: 2700, available: 2700, shortage: 0, excluded: 0, requested: 3600 });
    const { system, print } = issue(w);
    assert.equal(print.length, 901);
    assert.deepEqual(system.slice(1).map(row => row[1]), single);
    assert.deepEqual(print.slice(1).flatMap(row => [row[6], row[11], row[16]]), single);
    w.input('pins', single.slice(1).join('\n'));
    assert.equal(w.validate().totals.shortage, 1);
    blocked(w, 'shortage');
  }
});
test('レビュー 連結したCSV見出しをPINにせず、読めない追加設問も黙って捨てない', () => {
  for (const pins of ['ID,PIN\n1001,P101\nID,PIN\n1002,P102', 'PIN\nP101\nPIN\nP102', 'ID,PIN\n1001,P101\nPIN,ID\n1002,P102']) {
    blocked(prepare({ pins }), 'pin_header');
  }
  for (const role of ['招待者二', '来場者B']) {
    const w = prepare({ invite: example.invite.replaceAll('招待者2', role) });
    blocked(w, 'unassigned');
    assert.deepEqual(w.plan.issues.map(e => e.field), ['extra5', 'extra6']);
  }
});
test('レビュー 招待者の保護者氏名やフリガナは招待者氏名として採用しない', () => {
  for (const field of ['招待者1の保護者氏名', '招待者1 氏名（フリガナ）', '招待者1氏名と電話番号']) {
    const w = prepare({ invite: example.invite.replace('招待者1 氏名', field) });
    blocked(w, 'unresolved');
    assert.equal(w.sources.invite.fields.find(f => f.id === 'guest1').selected, -1);
  }
});

test('レビュー 読込中の検証後に失敗しても保留中の判定を破棄', async () => {
  const w = prepare();
  let reject;
  const file = { name: 'failed', arrayBuffer: () => new Promise((_, fail) => { reject = fail; }) };
  const task = w.load('master', file);
  assert.equal(w.validate().issues[0].code, 'loading');
  reject(new Error());
  await task;
  assert.equal(w.plan, null);
  assert.equal(w.validate().issues[0].code, 'file');
  const duplicate = prepare({ pins: 'PIN\nX\nX\nX' });
  assert.deepEqual(duplicate.plan.issues[0].lines, [2, 3, 4]);
});
test('レビュー フォーム内とフォーム間を別々に比較し、不正な時刻と混在区切りを保留', () => {
  for (const key of ['parent', 'invite']) {
    const extra = example[key].split('\n')[1].replace('甲', '乙');
    const codes = prepare({ [key]: example[key] + '\n' + extra }).plan.issues.map(e => e.code);
    assert.ok(codes.includes('name_within') && codes.includes('name_across'));
  }
  for (const invalid of ['2026/06/01 11:00日', '2026/06/01TT11:00', '2026年06/01 11:00']) assert.equal(timestamp(invalid), null);
  blocked(prepare({ pins: 'PIN\n1001\tP101\n1002\tP102' }), 'mixed_separator');
});
