import { defaultSettings, generate, generationPlan, HistoryError } from './generator.js';

export const storageKey = 'unified_ticket_generator_data';

export function emptyHistory() {
  return { settings: defaultSettings(), history: [], usedIds: [], usedPins: [] };
}

function checkArchive(ok) {
  if (!ok) throw new HistoryError('broken', '履歴の形式・件数・使用済み一覧が一致しません。元のデータは変更していません。正しいバックアップを確認してください。');
}

function cleanRule(r) {
  checkArchive(r && Number.isInteger(r.length) && r.length > 0 && r.length <= 32);
  const rule = { length: r.length };
  for (const key of ['useNum', 'useUpper', 'useLower', 'useSym']) {
    checkArchive(typeof r[key] === 'boolean');
    rule[key] = r[key];
  }
  for (const key of ['exclude', 'excludeFirst']) {
    checkArchive(typeof r[key] === 'string');
    rule[key] = r[key];
  }
  return rule;
}

function checkValue(value) {
  return typeof value === 'string' && value.length > 0 && value.trim() === value && !/[\0\r\n]/.test(value);
}

// Read the original storage key/shape. Whitelist fields instead of merging
// untrusted JSON into live settings or inserting it into markup.
export function parseHistory(text) {
  let raw;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { checkArchive(false); }
  checkArchive(raw && raw.settings && Array.isArray(raw.history));
  const { usedIds, usedPins } = raw;
  checkArchive(Array.isArray(usedIds) && Array.isArray(usedPins) && usedIds.length === usedPins.length);
  checkArchive(usedIds.every(checkValue) && usedPins.every(checkValue));
  const ids = new Set(usedIds), pins = new Set(usedPins), batches = new Set();
  checkArchive(ids.size === usedIds.length && pins.size === usedPins.length);
  const settings = {
    id: cleanRule(raw.settings.id), pin: cleanRule(raw.settings.pin), generateCount: raw.settings.generateCount
  };
  checkArchive(Number.isInteger(settings.generateCount));
  try { generationPlan(settings, emptyHistory(), false); }
  catch { checkArchive(false); }
  let total = 0;
  const history = raw.history.map(b => {
    checkArchive(b && checkValue(b.batchId) && !batches.has(b.batchId) && checkValue(b.date));
    checkArchive(Number.isSafeInteger(b.count) && b.count > 0);
    batches.add(b.batchId);
    total += b.count;
    const batch = { batchId: b.batchId, date: b.date, count: b.count,
      idRules: cleanRule(b.idRules), pinRules: cleanRule(b.pinRules) };
    // Old metadata-only batches can still reserve their codes, never re-export them.
    if (b.data !== undefined) {
      checkArchive(Array.isArray(b.data) && b.count === b.data.length);
      const offset = usedIds.length - total;
      batch.data = b.data.map((row, i) => {
        // Both the legacy and current generator append the used lists in
        // chronological order and prepend each batch to history.
        checkArchive(row && usedIds[offset + i] === row.id && usedPins[offset + i] === row.pin);
        checkArchive(ids.delete(row.id) && pins.delete(row.pin));
        return { id: row.id, pin: row.pin };
      });
    }
    return batch;
  });
  checkArchive(total === usedIds.length);
  return { settings, history, usedIds, usedPins };
}

const unavailable = () => new HistoryError('storage', 'ブラウザの保存領域が使えません。通常のウィンドウで開き、保存の許可と空き容量を確認してください。用意済みのCSVで発券できます。');
const conflict = () => new HistoryError('conflict', '別の画面で履歴が更新されました。保存を中止しました。「履歴を再読込」で最新の履歴を確認してください。');

export class HistoryStore {
  #text;
  #storage;
  #locks;
  data = null;

  constructor(storage, locks) {
    this.#storage = storage;
    this.#locks = locks;
  }

  get writable() { return Boolean(this.data && this.#locks?.request); }

  #read() {
    try { return this.#storage.getItem(storageKey); }
    catch { throw unavailable(); }
  }

  reload() {
    this.data = null;
    this.#text = this.#read();
    this.data = this.#text === null ? emptyHistory() : parseHistory(this.#text);
    return this.data;
  }

  current() {
    if (!this.data) throw unavailable();
    if (this.#read() !== this.#text) throw conflict();
    return this.data;
  }

  async #update(makeNext) {
    if (!this.writable) throw unavailable();
    const previous = this.#text;
    return this.#locks.request(storageKey, { mode: 'exclusive' }, () => {
      // Check again inside the lock, including queued operations in this window.
      if (this.#text !== previous) throw conflict();
      const next = makeNext(this.current());
      const text = JSON.stringify(next);
      const checked = parseHistory(text);
      if (this.#read() !== previous) throw conflict();
      try { this.#storage.setItem(storageKey, text); }
      catch (error) {
        if (error.name === 'QuotaExceededError') {
          throw new HistoryError('quota', '空き容量不足で保存できませんでした。現在の履歴をJSONで保管し、ブラウザの空き容量を確保するか、件数を減らしてください。');
        }
        throw unavailable();
      }
      if (this.#read() !== text) throw conflict();
      this.data = checked;
      this.#text = text;
      return this.data;
    });
  }

  generate(settings) { return this.#update(data => generate(data, settings)); }
  saveSettings(settings) {
    return this.#update(data => ({ ...data, settings: generationPlan(settings, data).settings }));
  }
  replace(archive) { return this.#update(() => archive); }
  reset() { return this.#update(emptyHistory); }
}
