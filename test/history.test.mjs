import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, generationPlan, generate } from '../src/generator.js';
import { emptyHistory, HistoryStore, parseHistory, storageKey } from '../src/history.js';

function env() {
  const storage = {
    value: null,
    getItem(key) { assert.equal(key, storageKey); return this.value; },
    setItem(key, value) { assert.equal(key, storageKey); this.value = value; }
  };
  let queue = Promise.resolve();
  const locks = {
    request(key, options, fn) {
      assert.equal(key, storageKey);
      assert.equal(options.mode, 'exclusive');
      const call = queue.then(fn);
      queue = call.catch(() => {});
      return call;
    }
  };
  const store = new HistoryStore(storage, locks);
  store.reload();
  return { storage, locks, store };
}
const config = generateCount => ({ ...defaultSettings(), generateCount });

test('34 容量不足、保存拒否、破損、ロック不可を成功にしない', async () => {
  const { store, storage, locks } = env();
  const saved = await store.generate(config(3));
  const original = storage.value;
  storage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  for (const task of [() => store.generate(config(4)), () => store.reset(), () => store.saveSettings(config(50)), () => store.replace(emptyHistory())]) {
    await assert.rejects(task(), { code: 'quota' });
    assert.equal(store.data, saved);
    assert.equal(storage.value, original);
  }
  const noLock = new HistoryStore(storage, undefined);
  noLock.reload();
  await assert.rejects(noLock.generate(config(1)), { code: 'storage' });
  storage.value = '{invalid';
  assert.throws(() => store.reload(), { code: 'broken' });
  await assert.rejects(store.generate(config(1)));
  assert.equal(storage.value, '{invalid');
  assert.throws(() => new HistoryStore(null, locks).reload(), { code: 'storage' });
});

test('35,36 件数・桁数・文字種を生成、設定保存とも厳密に検証', async () => {
  const { store, storage } = env();
  const invalid = [0, '', 1.2, -1, 10001, '3e2', ' '].map(config);
  for (const key of ['id', 'pin']) {
    for (const length of [0, 1, '', -1, 3.5, 33, '12x']) {
      const settings = config(1);
      settings[key].length = length;
      invalid.push(settings);
    }
  }
  const noChar = config(1), noFirst = config(1);
  noChar.id.useNum = false;
  noFirst.id.excludeFirst = '0123456789';
  for (const s of [...invalid, noChar, noFirst]) {
    await assert.rejects(store.generate(s));
    await assert.rejects(store.saveSettings(s));
    assert.equal(storage.value, null);
  }
  assert.throws(() => generate(emptyHistory(), config(1), null), { code: 'crypto' });
  const biggest = config(10000);
  biggest.id.length = biggest.pin.length = 32;
  const full = generate(emptyHistory(), biggest);
  assert.equal(full.usedIds.length, 10000);
  assert.ok(full.usedPins.every(s => s.length === 32));
});

test('37,38 旧形式のJSONを検証し、全履歴・使用済み・設定を同時に更新', async () => {
  const { store } = env();
  const original = await store.generate(config(3));
  const backup = JSON.stringify(original);
  await store.generate(config(1));
  const restored = parseHistory(backup);
  assert.deepEqual(await store.replace(restored), original);
  for (const change of [
    x => x.usedIds.pop(), x => x.usedPins.reverse(), x => x.history[0].data.reverse(),
    x => { const [a, b] = x.history[0].data; [a.pin, b.pin] = [b.pin, a.pin]; },
    x => x.history[0].count++, x => x.history[0].data.pop(),
    x => x.history[0].data[0].pin = x.history[0].data[1].pin,
    x => x.history[0].data = 'raw', x => x.settings.id.length = 1,
    x => x.settings = null, x => x.usedIds[1] = x.usedIds[0]
  ]) {
    const bad = JSON.parse(backup);
    change(bad);
    assert.throws(() => parseHistory(JSON.stringify(bad)), { code: 'broken' });
    await assert.rejects(store.replace(bad));
    assert.deepEqual(store.current(), original);
  }
  const metadata = JSON.parse(backup);
  delete metadata.history[0].data;
  assert.equal(parseHistory(JSON.stringify(metadata)).usedPins.length, 3);
  await store.reset();
  assert.deepEqual(store.reload(), emptyHistory());
});

test('39 2画面の同時更新で後発の上書きを止め、再読込後は5件', async () => {
  const { storage, locks, store } = env();
  const other = new HistoryStore(storage, locks);
  other.reload();
  const a = store.generate(config(2)), b = other.generate(config(3));
  await a;
  await assert.rejects(b, { code: 'conflict' });
  assert.equal(other.reload().usedIds.length, 2);
  await other.generate(config(3));
  assert.throws(() => store.current(), { code: 'conflict' });
  await assert.rejects(store.reset(), { code: 'conflict' });
  assert.equal(store.reload().usedPins.length, 5);
});

test('40 Web Cryptoによる2,500＋500件はID、PINとも3,000件一意', async () => {
  const { store } = env();
  await store.generate(config(2500));
  const data = await store.generate(config(500));
  for (const values of [data.usedIds, data.usedPins]) {
    assert.equal(new Set(values).size, 3000);
    assert.ok(values.every(x => !/^0|[eE]/.test(x)));
  }
});

test('50 残り1件から16通りを使い切り、条件外の旧履歴を除外', async () => {
  const { store, storage } = env();
  const settings = config(15);
  settings.id.exclude = '01234567';
  await store.generate(settings);
  settings.generateCount = 1;
  assert.equal(generationPlan(settings, store.data).id.remaining, 1n);
  const full = await store.generate(settings);
  assert.equal(new Set(full.usedIds).size, 16);
  assert.ok(full.usedIds.every(s => /^[89]{4}$/.test(s)));
  assert.equal(generationPlan(settings, full, false).id.remaining, 0n);
  const before = storage.value;
  await assert.rejects(store.generate(settings), { code: 'capacity' });
  assert.equal(storage.value, before);
  settings.id.exclude = '12345689';
  assert.equal(generationPlan(settings, full).id.remaining, 8n);
  settings.pin = { ...full.settings.id };
  settings.pin.exclude = '123456789';
  settings.pin.excludeFirst = '';
  settings.generateCount = 2;
  assert.throws(() => generationPlan(settings, full), { code: 'capacity' });
});
