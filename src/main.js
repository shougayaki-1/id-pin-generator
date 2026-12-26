import { Workspace, sourceLabels } from './workspace.js';
import { parseSource } from './inputs.js';
import { inspect } from './review.js';
import { byId, el, icon, note, badge, format, button, filePicker, showDialog, saveFile } from './view.js';
import { createLibrary } from './library.js';
import { screens } from './screens.js';

const work = new Workspace(parseSource, inspect);
const labels = Object.keys(sourceLabels);
const steps = [...document.querySelectorAll('[data-step]')];
const intro = [
  byId('intro').textContent,
  '取り込んだ件数と、回答の各列に対応する項目を確認します。',
  '枚数、来場人数、除外される申請を確認してください。この段階ではまだ発券されません。',
  '同じ発券結果のファイルをまとめて保管し、登録と印刷に使います。'
];
const hints = {
  master: '年組番号・生徒ID・招待の許可枠',
  parent: 'Formsの回答（1家庭につき1枚）',
  invite: 'Formsの回答（招待者1人につき1枚）',
  pins: 'ID・PINの2列のまま、またはPIN単列'
};
const placeholders = {
  master: '年組番号,ID,許可した土曜券の枚数\n1102,A102,2',
  parent: '完了時刻,年組番号,生徒氏名,入場予定人数\n2026/06/01 10:00,1102,生徒甲,2',
  invite: '完了時刻,年組番号,生徒氏名,招待者1 氏名,招待者1 続柄\n2026/06/01 10:00,1102,生徒甲,招待客Ａ,友人',
  pins: 'ID,PIN\n1001,P101\n1002,P102'
};
let step = 1;
const library = createLibrary(work, useBatch, refresh);
const pages = screens(work, navigate, fixInput);

function status(key) {
  const data = work.sources[key];
  const issue = work.plan?.issues.some(e => e.source === key);
  if (!data) return badge(issue ? '未入力・要確認' : '未入力', issue ? 'bad' : '');
  if (data.pending) return badge('読込中', 'info');
  if (data.errors.length || issue) return badge('要確認', 'bad');
  return work.plan ? badge('検証済み', 'good') : badge('取込済み', 'info');
}

function refresh() {
  const accepted = labels.filter(key => work.sources[key]?.records.length && !work.sources[key].errors.length);
  byId('progress').textContent = `${accepted.length}種類 取込済み`;
  const missing = [];
  if (!accepted.includes('master')) missing.push('名簿');
  if (!accepted.includes('parent') && !accepted.includes('invite')) missing.push('回答1種以上');
  if (!accepted.includes('pins')) missing.push('PINリスト');
  byId('todo').textContent = missing.length ? `必要な入力　${missing.join('・')}` : '入力が揃いました。列と内容を検証してください。';
  for (const key of labels) {
    const data = work.sources[key];
    const source = data?.fromBatch ? '生成履歴' : data?.filename ?? '貼り付け';
    const description = data && !data.pending && !data.errors.length
      ? `${format(data.records.length)}件 · ${source}${data.encoding ? '（' + data.encoding + '）' : ''}${key === 'pins' ? ' · PINは' + (data.column + 1) + '列目' : ''}`
      : hints[key];
    byId('description-' + key).textContent = description;
    byId('status-' + key).replaceChildren(status(key));
    byId('clear-' + key).hidden = !data;
    const problem = data?.errors[0];
    const err = byId('error-' + key);
    err.textContent = problem ? (problem.line ? problem.line + '行目　' : '') + problem.message : '';
    err.hidden = !problem;
  }
  byId('notice').replaceChildren();
  if (work.stale) byId('notice').append(note('info', '入力または設定が変わりました。もう一度検証して発券を確定するまで、以前の結果は保存できません。'));
  const limitErrors = inspect({}, work.limits).issues.filter(e => e.source === 'limits');
  byId('limit-error').textContent = limitErrors.map(e => e.message).join(' ');
  if (!work.result) byId('step4').replaceChildren();
  if (!work.plan) {
    byId('step2').replaceChildren();
    byId('step3').replaceChildren();
  }
  steps[2].disabled = !work.plan?.totals || work.plan.issues.some(e => e.code !== 'shortage');
  steps[3].disabled = !work.result;
}

function navigate(next, focusId) {
  if (next === 2 && !work.plan) work.validate();
  if (next === 3 && (!work.plan?.totals || work.plan.issues.some(e => e.code !== 'shortage'))) next = 2;
  if (next === 4 && !work.result && !work.failed) return;
  step = next;
  refresh();
  steps.forEach((item, i) => {
    const current = i + 1 === step;
    if (current) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
    item.classList.toggle('past', i + 1 < step);
    byId('step' + (i + 1)).hidden = !current;
  });
  byId('screen-title').textContent = steps[step - 1].lastChild.textContent;
  byId('intro').textContent = intro[step - 1];
  if (step !== 1) pages[step](focusId);
  if (focusId && byId(focusId)) {
    const target = byId(focusId);
    const group = target.closest('details');
    if (group) group.open = true;
    target.focus({ preventScroll: true });
    if (target.getBoundingClientRect().bottom > innerHeight || target.getBoundingClientRect().top < 0) {
      target.scrollIntoView({ block: 'center' });
    }
  } else {
    byId('screen-title').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

function openPaste(key, open = true) {
  byId('editor-' + key).hidden = !open;
  const toggle = byId('toggle-' + key);
  toggle.setAttribute('aria-expanded', String(open));
  if (open) byId('paste-' + key).focus();
  else toggle.focus();
}

function fixInput(key, line = 0, field = '') {
  if (key === 'limits') { navigate(1, field || 'guests'); return; }
  navigate(1);
  openPaste(key);
  const input = byId('paste-' + key);
  if (line && input.value) {
    const start = input.value.split('\n').slice(0, line - 1).reduce((n, row) => n + row.length + 1, 0);
    input.setSelectionRange(start, start);
    const end = input.value.indexOf('\n', start);
    input.setSelectionRange(start, end < 0 ? input.value.length : end);
  }
}

function useBatch(batch) {
  const old = work.sources.pins;
  if (old && old.fromBatch !== batch.batchId &&
      !confirm(`現在のPINリスト（${format(old.records.length)}件）を、${batch.date}に生成した${format(batch.count)}件で置き換えますか？　以前の発券結果は保存できなくなります。`)) return false;
  if (!old || old.fromBatch !== batch.batchId) {
    // Pass through exactly the same parser as CSV import, without exposing IDs on the page.
    work.input('pins', library.csv(batch), { fromBatch: batch.batchId });
    byId('paste-pins').value = '';
    byId('editor-pins').hidden = true;
    byId('toggle-pins').setAttribute('aria-expanded', 'false');
  }
  byId('dialog').close();
  navigate(1, 'toggle-pins');
  byId('notice').append(note('good', `${batch.date}のPIN ${format(batch.count)}件を結合に使用中です。生徒IDは割り当てマスターから取得します。`));
  return true;
}

function sourceInput(key) {
  const label = sourceLabels[key];
  const required = key === 'master' || key === 'pins';
  const input = el('textarea', {
    id: 'paste-' + key, rows: 4, spellcheck: 'false', autocomplete: 'off',
    placeholder: placeholders[key], 'aria-describedby': 'hint-' + key
  });
  input.addEventListener('input', () => {
    work.input(key, input.value);
    refresh();
  });
  const toggle = button('貼り付け', () => openPaste(key, byId('editor-' + key).hidden), '', 'paste', 'toggle-' + key);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'editor-' + key);
  toggle.setAttribute('aria-label', label + 'を貼り付け');
  const picker = filePicker(label + 'のファイル選択', 'file-' + key, async file => {
    input.value = '';
    byId('editor-' + key).hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    const task = work.load(key, file);
    refresh();
    if (await task) {
      // A file read that finishes after a validation attempt must refresh that view.
      if (step === 2) navigate(2);
      else refresh();
    }
  });
  const clear = button('', () => {
    input.value = '';
    work.input(key, '');
    refresh();
    openPaste(key, false);
  }, 'quiet compact', 'remove', 'clear-' + key);
  clear.setAttribute('aria-label', label + 'を消去');
  clear.title = label + 'を消去';
  return el('div', { class: 'source' },
    el('div', { class: 'source-line' },
      el('div', { class: 'source-id' }, el('span', { class: 'tile' }, icon(key === 'pins' ? 'key' : key)),
        el('div', {}, el('div', { class: 'source-heading' }, el('h3', {}, label),
          el('span', { class: 'requirement' }, required ? '必須' : 'どちらか必須')),
        el('p', { class: 'muted small', id: 'description-' + key }))),
      el('span', { id: 'status-' + key, role: 'status' }),
      el('div', { class: 'input-actions' }, toggle, picker, clear)),
    el('div', { class: 'editor', id: 'editor-' + key, hidden: true },
      el('label', { for: input.id }, label + 'の貼り付け欄'),
      el('p', { id: 'hint-' + key, class: 'small muted' },
        'Ctrl＋V で貼り付けるとすぐに反映されます。ファイルや生成履歴から取り込んだ内容は、ここに貼り付けると置き換わります。'),
      input, button('入力欄を閉じる', () => openPaste(key, false), 'link')),
    el('div', { class: 'error-text', id: 'error-' + key, role: 'alert' }));
}

function openHelp(chapter = 0) {
  const content = byId('manual').content.cloneNode(true);
  showDialog('教員向け操作マニュアル', content);
  if (chapter) {
    const target = byId('chapter-' + chapter);
    target.open = true;
    target.querySelector('summary').focus();
    target.scrollIntoView({ block: 'start' });
  }
}

function openSupport() {
  // Construct an allow-listed summary. Never copy free text, exceptions or browser metadata.
  const counts = labels.map(key => work.sources[key]?.records.length ?? 0);
  const codes = [...new Set((work.plan?.issues ?? []).map(e => e.code))];
  const info = [
    '開成祭チケット発行システム v2',
    '操作段階 ' + step,
    '入力件数（名簿・保護者・一般・リスト） ' + counts.join(' / '),
    '処理状態 ' + (work.failed ? '失敗' : work.result ? '確定' : '未確定'),
    '確認項目 ' + (codes.join(', ') || 'なし'),
    '履歴 ' + library.status()
  ].join('\n');
  const box = el('textarea', { id: 'diagnostic', rows: 7, readonly: true }, info);
  showDialog('お問い合わせ', note('info', '問い合わせには下の診断情報だけをお使いください。自動で送信されることはありません。'),
    el('label', { for: box.id }, '共有用の診断情報'), box,
    el('div', { class: 'row' }, button('全文を選択', () => box.select()), button('診断情報を保存', () => saveFile('diagnosis.txt', info, 'text/plain'), 'primary', 'save')),
    el('p', {}, '選択後に Ctrl＋C でコピーできます。入力画面・調整一覧・CSV・履歴・バックアップは、個人情報や認証情報を含むため送付しないでください。'));
}

for (const element of document.querySelectorAll('[data-icon]')) element.prepend(icon(element.dataset.icon));
for (const key of labels) byId('sources').append(sourceInput(key));
for (let n = 1; n <= 20; n++) byId('word').append(new Option(`${n}枠に固定`, String(n)));
for (const id of ['unlimited', 'parents', 'guests', 'word']) {
  const input = byId(id);
  input.addEventListener('input', () => {
    work.configure({ [id]: id === 'unlimited' ? input.checked : input.value });
    byId('parent-limit').hidden = work.limits.unlimited;
    refresh();
  });
}
for (const item of steps) item.addEventListener('click', () => navigate(Number(item.dataset.step)));
byId('validate').append(icon('right'));
byId('validate').onclick = () => navigate(2);
byId('existing').onclick = () => openPaste('pins');
byId('new').onclick = library.openGenerator;
byId('history').onclick = library.openHistory;
byId('close').onclick = () => byId('dialog').close();
byId('dialog').addEventListener('close', () => byId('dialog-body').replaceChildren());
byId('help').onclick = () => openHelp();
byId('guide').onclick = () => openHelp(step);
byId('support').onclick = openSupport;
refresh();
