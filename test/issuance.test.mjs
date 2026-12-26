import test from 'node:test';
import assert from 'node:assert/strict';
import { readCSV } from '../src/csv.js';
import { Issuance } from '../src/issuance.js';

function draft() {
  return {
    issues: [], adjustments: [], slots: 2,
    students: [{ key: '1102', name: '生徒甲', id: 'A102', quota: 2, parent: 2, guests: [
      { name: '招待客Ａ', relation: '友人', slot: 1 }, { name: '招待客Ｂ', relation: '親戚', slot: 2 }
    ] }],
    pins: ['P101', 'P102', 'P103'],
    totals: { students: 1, parents: 1, guests: 2, visitors: 4, requested: 4, required: 3, shortage: 0, excluded: 0 }
  };
}

function noFiles(session) {
  for (const type of ['system', 'print', 'warnings']) assert.throws(() => session.download(type));
}

test('03,27,43 初回と再実行の不足・必須データ欠落・途中例外でも保存不可。再開後は1回分のみ', () => {
  const session = new Issuance();
  const plan = draft();
  for (const invalid of [
    { ...plan, totals: { ...plan.totals, shortage: 1 } },
    { ...plan, pins: [] }, { ...plan, issues: ['error'] }, { ...plan, pins: ['P101', 'P102'] },
    { ...plan, slots: 1 }, { ...plan, adjustments: [null] }
  ]) {
    assert.throws(() => session.commit(invalid));
    noFiles(session);
    assert.deepEqual(session.commit(plan).counts, { system: 3, print: 1, warnings: 0 });
    assert.equal(readCSV(session.download('system').content).length, 4);
    assert.equal(readCSV(session.download('print').content).length, 2);
  }
  session.invalidate();
  noFiles(session);
});

test('04 重複は割当・保存の両時点で検出', () => {
  const session = new Issuance();
  const plan = draft();
  session.commit(plan);
  plan.pins[1] = plan.pins[0];
  assert.throws(() => session.download('print'));
  noFiles(session);
  assert.throws(() => session.commit(plan));
  noFiles(session);
});

test('21 記号入りID、PIN、フリガナ、改行入り氏名と列幅', () => {
  const session = new Issuance();
  const plan = draft();
  plan.pins[0] = 'p,"1';
  plan.students[0].id = 'A,"2';
  plan.students[0].guests[0].name = '客,Ａ\r\n"甲"';
  session.commit(plan);
  const tickets = readCSV(session.download('system').content);
  const print = readCSV(session.download('print').content);
  assert.equal(tickets.length, 4);
  assert.equal(tickets[0].cells.length, 8);
  assert.deepEqual(tickets[1].cells.slice(0, 2), ['A,"2', 'p,"1']);
  assert.equal(tickets[2].cells[5], '客,Ａ\r\n"甲"');
  assert.equal(print[1].cells.length, 18);
  assert.equal(print[1].cells[7], 'ピー・,・"・1');
  assert.equal(print[1].cells[8], tickets[2].cells[5]);
});

test('32 同一作業内での取消・追加・割当の移動を確定前と確定後に比較', () => {
  const session = new Issuance();
  assert.equal(session.preview(draft()), null);
  session.commit(draft());
  session.invalidate();
  const plan = draft();
  plan.students[0].parent = 0;
  Object.assign(plan.totals, { parents: 0, required: 2, requested: 2, visitors: 2 });
  const diff = { added: 0, cancelled: 1, changed: 2, reassigned: 2, moved: 2 };
  assert.deepEqual(session.preview(plan), diff);
  assert.deepEqual(session.commit(plan).diff, diff);
  assert.equal(session.preview(draft()).added, 1);
});
import { Workspace } from '../src/workspace.js';

test('05,26,28 入力ごとの消去・空ファイル・読込失敗・遅いファイル・設定変更で失効', async () => {
  const state = new Workspace((key, text) => ({ records: [text], fields: [{ id: 'name' }] }), draft);
  const start = () => { state.validate(); state.issue(); };
  const file = text => ({ name: 'fake.csv', arrayBuffer: async () => new TextEncoder().encode(text) });
  for (const key of ['master', 'parent', 'invite', 'pins']) {
    for (const source of ['master', 'parent', 'invite', 'pins']) state.input(source, 'same');
    for (const action of [
      () => state.input(key, ''), () => state.input(key, ' \t\n'),
      () => state.load(key, file('')), () => state.load(key, { arrayBuffer: async () => { throw new Error(); } })
    ]) {
      state.input(key, 'old');
      start();
      await action();
      assert.equal(state.sources[key]?.records.length || 0, 0);
      assert.equal(state.result, null);
      noFiles(state);
      for (const other of Object.keys(state.sources).filter(x => x !== key)) assert.deepEqual(state.sources[other].records, ['same']);
    }
    start();
    let finish;
    const slow = state.load(key, { arrayBuffer: () => new Promise(resolve => { finish = resolve; }) });
    noFiles(state);
    await state.load(key, file('new'));
    finish(new Uint8Array([65]));
    assert.equal(await slow, false);
    assert.deepEqual(state.sources[key].records, ['new']);
  }
  for (const change of [{ parents: '1' }, { guests: '1' }, { unlimited: false }, { word: '1' }]) {
    start();
    state.configure(change);
    assert.equal(state.stale, true);
    noFiles(state);
  }
  start();
  state.remap('invite', 'name', -1);
  noFiles(state);
});
