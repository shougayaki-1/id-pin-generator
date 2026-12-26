import { batchCSV, decodeFile } from './csv.js';
import { generationPlan, defaultSettings, HistoryError } from './generator.js';
import { HistoryStore, storageKey, parseHistory, emptyHistory } from './history.js';
import { byId, button, el, badge, note, format, showDialog, saveFile, filePicker } from './view.js';

function ruleForm(label, key, rule) {
  const field = el('fieldset', {}, el('legend', {}, label + 'の条件'));
  const group = el('div', { class: 'check-list' });
  for (const [flag, text] of Object.entries({ useNum: '数字', useUpper: '英大文字', useLower: '英小文字', useSym: '記号' })) {
    group.append(el('label', { class: 'check' }, el('input', {
      type: 'checkbox', id: key + '-' + flag, checked: rule[flag], 'aria-label': label + 'に' + text + 'を使う'
    }), text));
  }
  function input(id, text, options = {}) {
    const name = key + '-' + id;
    return el('div', { class: 'setting' }, el('label', { for: name }, text),
      el('input', { id: name, 'aria-label': label + 'の' + text, value: rule[id], ...options }));
  }
  field.append(input('length', '桁数', { type: 'number', min: 4, max: 32 }), group,
    input('exclude', '除外文字'), input('excludeFirst', '先頭から除外'));
  return field;
}

function settingsFromForm() {
  const settings = { generateCount: byId('generateCount').value };
  for (const key of ['id', 'pin']) {
    const rule = {};
    for (const field of Object.keys(defaultSettings()[key])) {
      const element = byId(key + '-' + field);
      rule[field] = element.type === 'checkbox' ? element.checked : element.value;
    }
    settings[key] = rule;
  }
  return settings;
}

const dateTag = () => new Date().toISOString().replace(/[-T:]/g, '').split('.')[0];
const privacy = '履歴とJSONにはID・PINが含まれます。学校指定の場所で管理し、他の人に送らないでください。';
const saveHint = '保存操作済み。ブラウザのダウンロード一覧と保存先のファイルを確認してください。';

export function createLibrary(work, useBatch, refresh) {
  let store, fault, latest, backupOf, busy = false, restoring = 0;
  const requested = new Set();
  const display = byId('history-note');
  function status() {
    if (fault) return fault.code;
    return store.writable ? '利用可' : '読取のみ';
  }
  function report(error) {
    const result = error instanceof HistoryError ? error : new HistoryError('storage', '保存できません。通常のウィンドウで開き、ブラウザの保存許可と空き容量を確認してください。');
    if (['conflict', 'storage', 'broken'].includes(result.code)) {
      fault = result;
      display.textContent = result.message;
    }
    return result.message;
  }
  function discardReferences() {
    latest = null;
    backupOf = null;
    requested.clear();
    if (work.sources.pins?.fromBatch) {
      work.input('pins', '');
      refresh();
      // Handle a history replacement in a different tab while on a later step.
      if (byId('step1').hidden) document.querySelector('[data-step="1"]').click();
    }
  }
  function reload() {
    const before = store?.data;
    try {
      store = new HistoryStore(window.localStorage, navigator.locks);
      store.reload();
      fault = null;
      display.textContent = store.writable ? '' : 'このブラウザでは履歴の同時更新を防げないため、読取のみです。EdgeまたはChromeでお試しください。';
    } catch (e) { report(e); }
    if (!before) return;
    const after = store?.data;
    const batches = new Map(after?.history.map(b => [b.batchId, b]) ?? []);
    const unchanged = new Set();
    for (const record of before.history) {
      const next = batches.get(record.batchId);
      if (next && record.data && JSON.stringify(record.data) === JSON.stringify(next.data)) unchanged.add(record.batchId);
    }
    if (latest && !unchanged.has(latest)) latest = null;
    for (const key of requested) if (!unchanged.has(key)) requested.delete(key);
    if (work.sources.pins?.fromBatch && !unchanged.has(work.sources.pins.fromBatch)) discardReferences();
  }
  reload();
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return;
    try { store?.current(); }
    catch {
      reload();
      if (!fault) display.textContent = '別の画面から更新された履歴を再読込しました。件数を確認してください。';
      if (byId('dialog').open && byId('library')) openHistory();
    }
  });
  byId('dialog').addEventListener('close', () => { restoring++; });

  function listBatch(batch, isNew) {
    const key = batch.batchId;
    const used = key === work.sources.pins?.fromBatch;
    const info = el('p', { class: 'muted small', role: 'status' },
      requested.has(key) ? saveHint : '生成CSVの保存操作はまだ行っていません。');
    const actions = el('div', { class: 'button-group' });
    function current() {
      const found = store.current().history.find(item => item.batchId === key);
      if (!found?.data) throw new HistoryError('conflict', '対象の履歴が変更されました。再読込してください。');
      return found;
    }
    if (batch.data) {
      actions.append(button(isNew ? '生成CSVを保存' : 'CSVを再出力', () => {
        try {
          const record = current();
          const tag = isNew ? dateTag() : 'history_' + record.date.replace(/[^0-9]+/g, '_');
          saveFile('tickets_' + tag + '.csv', batchCSV(record));
          requested.add(key);
          info.textContent = saveHint;
        } catch (error) { info.textContent = report(error); }
      }, '', 'save', isNew ? 'save-generated' : ''),
      button(used ? '結合に使用中' : 'このリストを結合に使用', () => {
        try { useBatch(current()); }
        catch (error) { info.textContent = report(error); }
      }, 'primary', 'right', isNew ? 'use-generated' : ''));
    }
    const section = el('section', { class: 'batch' },
      el('div', { class: 'row' },
        el('h3', {}, isNew ? `${format(batch.count)}件を生成しました` : batch.date),
        badge(isNew ? '履歴に記録済み' : `${format(batch.count)}件`, 'good')),
      el('p', { class: 'small muted' }, `ID ${batch.idRules.length}桁・PIN ${batch.pinRules.length}桁`, used ? '　結合に使用中' : ''));
    if (batch.data) {
      const preview = el('details', {}, el('summary', {}, 'ID・PINを確認（先頭5件）'));
      for (const item of batch.data.slice(0, 5)) preview.append(el('p', {}, el('code', {}, item.id + '　／　' + item.pin)));
      section.append(preview, actions, info);
    } else section.append(el('p', {}, 'データ本体がない旧履歴です。重複判定だけに使います。'));
    return section;
  }

  function openGenerator() {
    if (fault || !store?.writable) { openHistory(); return; }
    const initial = store.data.settings;
    const controls = el('div', { class: 'rule-grid' }, ruleForm('ID', 'id', initial.id), ruleForm('PIN', 'pin', initial.pin));
    const count = el('input', { type: 'number', min: 1, max: 10000, id: 'generateCount', value: initial.generateCount });
    const feedback = el('div', { role: 'status', id: 'generation-status' });
    const remaining = el('div', { class: 'small muted', id: 'remaining' });
    const settings = button('設定のみ保存', () => run(false), '', '', 'save-settings');
    const go = button('ID・PINを生成', () => run(true), 'primary', 'plus', 'generate');
    const root = el('div', { id: 'library', class: 'stack' },
      el('p', {}, '保護者券は1家庭1件、招待券は1人1件で数えます。生徒IDには名簿のIDを使います。'),
      el('div', { class: 'row' }, el('label', { for: count.id }, '生成件数（1〜10,000件）'), count),
      controls, el('p', { class: 'small muted' }, '各4〜32桁。表計算ソフトによる誤変換を減らすため、初期設定では e と E、先頭の 0 を除きます。記号の使用前に登録先との互換性を確認してください。'),
      remaining, el('div', { class: 'row' }, settings, go), feedback);
    function check() {
      if (!root.isConnected || busy) return;
      const values = settingsFromForm();
      go.disabled = settings.disabled = true;
      feedback.replaceChildren();
      remaining.replaceChildren();
      try {
        const plan = generationPlan(values, store.data, false);
        remaining.textContent = `未使用の組み合わせ　ID ${format(plan.id.remaining)}件 ／ PIN ${format(plan.pin.remaining)}件`;
        generationPlan(values, store.data);
        settings.disabled = false;
        if (!globalThis.crypto?.getRandomValues) throw new HistoryError('crypto', 'この環境で安全な乱数を使えません。最新のChromeまたはEdgeで開いてください。');
        go.disabled = false;
      } catch (error) { feedback.append(note('bad', report(error))); }
    }
    async function run(generateNew) {
      if (busy || !root.isConnected) return;
      busy = true;
      go.disabled = settings.disabled = true;
      feedback.replaceChildren();
      const values = settingsFromForm();
      for (const field of root.querySelectorAll('input')) field.disabled = true;
      try {
        const data = generateNew ? await store.generate(values) : await store.saveSettings(values);
        if (generateNew) latest = data.history[0].batchId;
        if (!root.isConnected) return;
        if (generateNew) {
          showDialog('生成結果', el('div', { class: 'stack', id: 'library' },
            listBatch(data.history[0], true), note('info', 'このまま結合に使用できます。CSVはID・PINの2列のまま保存し、Excelで直接開かず全列を文字列として取り込んでください。'),
            button('生成履歴とバックアップ', openHistory, 'link', 'history')));
        } else feedback.append(note('good', '生成条件をこのブラウザに保存しました。'));
      } catch (error) {
        if (generateNew) latest = null;
        feedback.append(note('bad', '未保存　' + report(error)), button('生成履歴を確認', openHistory, 'link'));
      } finally {
        busy = false;
        for (const field of root.querySelectorAll('input')) field.disabled = false;
        go.disabled = settings.disabled = Boolean(fault);
      }
    }
    root.oninput = check;
    showDialog('ID・PINを新しく生成', root);
    check();
    count.focus();
    count.select();
  }

  function openHistory() {
    const root = el('div', { id: 'library', class: 'stack' });
    const message = el('div', { role: 'status' });
    const retry = button('履歴を再読込', () => { reload(); openHistory(); }, '', 'history', 'reload-history');
    if (fault || !store?.data) {
      root.append(note('bad', fault?.message ?? '保存領域を利用できません。'), retry,
        el('p', {}, '壊れた履歴は上書きしません。元のファイルを残したまま、別の通常ブラウザで開いて有効なバックアップを復元してください。既存CSVでの発券は続けられます。'));
      showDialog('生成履歴とバックアップ', root);
      return;
    }
    const data = store.data;
    const count = data.usedIds.length;
    const backup = button('JSONを保存', () => {
      try {
        const archive = store.current();
        saveFile('ticket_generator_backup_' + dateTag() + '.json', JSON.stringify(archive), 'application/json');
        backupOf = archive;
        message.replaceChildren(note('info', saveHint));
      } catch (e) { message.replaceChildren(note('bad', report(e))); }
    }, '', 'save', 'backup');
    backup.disabled = !count;

    async function replace(file) {
      if (busy) return;
      const request = ++restoring;
      const restore = Boolean(file);
      let archive;
      try {
        if (restore) {
          const bytes = await file.arrayBuffer();
          if (request !== restoring || !root.isConnected) return;
          archive = parseHistory(decodeFile(bytes).text);
        } else archive = emptyHistory();
        if (store.current() !== data) throw new HistoryError('conflict', '履歴が変わりました。再読込してください。');
        const prompt = restore
          ? `現在 ${format(count)}件 → 復元後 ${format(archive.usedIds.length)}件（${archive.history.length}回分）`
          : `現在 ${format(count)}件 → リセット後 0件`;
        const reminder = count && backupOf !== data ? '現在の履歴のバックアップはこの画面で保存操作をしていません。\n' : '';
        if (!confirm(`${prompt}\n${reminder}生成条件、全履歴、使用済みID・PINをすべて置き換えます。以前の番号は重複判定の対象外になることがあります。結合に使用中の生成履歴も解除されます。\n現在のJSONを安全に保管したことを確認しましたか？`)) return;
        if (!restore && !confirm('全履歴をリセットしますか？　この操作は取り消せません。')) return;
        busy = true;
        if (restore) await store.replace(archive);
        else await store.reset();
        discardReferences();
        if (!root.isConnected) return;
        openHistory();
        byId('library').prepend(note('good', restore ? 'バックアップを復元しました。' : '履歴と設定をリセットしました。'));
      } catch (e) {
        // Invalid candidate files must never mark a healthy, stored history as corrupt.
        const text = e instanceof HistoryError && e.code === 'conflict' ? report(e) :
          e.name === 'Error' && e.code ? e.message : 'ファイルを読み込めません。正しいJSONを指定してください。';
        message.replaceChildren(note('bad', '変更していません。' + text));
      } finally { busy = false; }
    }

    const list = el('div', { class: 'history-list' });
    for (const batch of data.history) list.append(listBatch(batch, latest === batch.batchId));
    const actions = el('div', { class: 'button-group' }, backup);
    if (store.writable) {
      actions.append(filePicker('バックアップJSONから復元', 'restore', replace, '.json'), button('全履歴リセット', () => replace(), 'danger', 'remove', 'reset'));
    }
    root.append(el('div', { class: 'row' }, el('h3', {}, `生成履歴　${format(count)}件（${data.history.length}回）`), retry),
      note('info', store.writable ? 'このブラウザの保存領域から読み込みました。' : display.textContent, '端末やHTMLを替える前にJSONを保存し、新しい環境で復元してください。'),
      el('p', { class: 'small' }, privacy + ' リセット後は以前の番号との重複を防げません。CSVはExcelで直接開かず全列を文字列として取り込んでください。'),
      actions, message, list);
    showDialog('生成履歴とバックアップ', root);
  }
  return { openGenerator, openHistory, status, csv: batchCSV };
}
