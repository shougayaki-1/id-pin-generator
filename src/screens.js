import { byId, el, icon, button, badge, note, format, saveFile } from './view.js';
import { sourceLabels } from './workspace.js';
import { mappedExample, guestFields, displayValue, unassigned } from './inputs.js';
import { fileTypes, reasons } from './issuance.js';

const mappingId = (key, id) => 'map-' + key + '-' + id;

function countPair(label, count, unit, tone = '') {
  return el('div', { class: 'count-pair ' + tone }, el('dt', {}, label),
    el('dd', {}, el('strong', {}, format(count)), ' ' + unit));
}

function difference(diff) {
  if (!diff) return el('p', { class: 'small muted' }, '前回との比較不可　この画面で初めての発券です。');
  return el('div', { class: 'comparison' },
    el('h3', {}, 'この画面での前回との比較'),
    el('p', {}, `変更 ${diff.changed}枚（うちPIN変更 ${diff.reassigned}枚）・取消 ${diff.cancelled}枚・追加 ${diff.added}枚`),
    el('p', {}, `別の券へのPIN移動 ${diff.moved}件。年組番号と保護者券・招待枠の番号ごとに比較しています。`),
    note('warn', '再処理では全件を作り直します。旧ファイルと混ぜないでください。配付・登録済みの場合は、旧券の扱いを責任者と決めてから進めてください。'));
}

function summaryCards(plan) {
  const t = plan.totals;
  return el('div', { class: 'columns summary-cards' },
    el('section', { class: 'panel pad' },
      el('h2', {}, '発券の内訳'),
      el('dl', { class: 'totals' },
        countPair('対象生徒', t.students, '人'),
        countPair('合計発券', t.required, '枚', 'accent'),
        countPair('来場予定', t.visitors, '人')),
      el('dl', { class: 'lines' },
        countPair('保護者券（1家庭につき1枚）', t.parents, '枚'),
        countPair('招待券（1人につき1枚）', t.guests, '枚'),
        countPair('除外対象', t.excluded, '人')),
      el('p', { class: 'small muted' }, `印刷用は名簿全員（${format(t.students)}人分）です。Wordの招待枠は${plan.slots}枠（${8 + plan.slots * 5}列）です。`)),
    el('section', { class: 'panel pad' },
      el('h2', {}, 'PINの過不足'),
      el('dl', { class: 'lines pin-lines' },
        countPair('必要なPIN', t.required, '件'),
        countPair('使用可能', t.available, '件'),
        countPair('不足', t.shortage, '件', t.shortage ? 'error-text' : 'ok-text')),
      t.shortage ? note('bad', `${format(t.shortage)}件不足しています。`) :
        note('good', t.available === t.required ? '必要なPINが揃っています。' : `先頭から割り当て、${format(t.available - t.required)}件が余ります。`)));
}

function adjustments(plan, fix) {
  const count = plan.adjustments.length;
  const total = plan.totals.excluded;
  if (!count) return note('good', '上限超過や名簿不備による除外はありません。');
  const section = el('section', { class: 'panel adjustments' },
    el('div', { class: 'panel-title' }, el('h2', {}, '調整・除外の内訳'), badge(`${format(total)}人を除外`, 'warn')));
  for (const reason of ['missing', 'blank', 'parentLimit', 'inviteLimit']) {
    const items = plan.adjustments.filter(a => a.reason === reason);
    if (!items.length) continue;
    const count = items.reduce((n, item) => n + item.excluded, 0);
    const important = ['missing', 'blank'].includes(reason);
    const detail = el('details', { class: 'adjust-group' },
      el('summary', {}, badge(important ? '要確認' : '上限調整', important ? 'bad' : 'warn'),
        ' ' + reasons[reason] + `（${format(count)}人）`),
      el('p', { class: 'small muted' }, ({
        missing: '元の回答と名簿の年組番号を照合してください。名簿にない生徒は印刷用にも含まれません。',
        blank: '名簿のID欄を確認してください。IDがない生徒の通知には発券情報が入りません。',
        parentLimit: '保護者の上限までを1枚にまとめ、超過人数を除外します。',
        inviteLimit: '名簿と全体の上限の小さい方まで、回答の先頭から採用します。'
      })[reason]));
    for (const a of items) {
      const row = el('div', { class: 'adjust-row' },
        el('strong', {}, `${a.key}　${a.name}（${a.source === 'parent' ? '保護者' : '一般'}・${a.line}行目）`),
        el('p', {}, `申請 ${a.requested}人 ／ 許可 ${a.allowed}人 ／ 除外 ${a.excluded}人`),
        a.accepted ? el('p', { class: 'verbatim' }, '採用　' + a.accepted) : null,
        el('p', { class: 'verbatim' }, '除外　' + a.cut));
      if (fix) row.append(button('元の回答を確認', () => fix(a.source, a.line), 'link', 'edit'));
      detail.append(row);
    }
    if (fix) detail.append(button(important ? '名簿を確認' : '発券の設定を確認',
      () => fix(important ? 'master' : 'limits', 0, reason === 'parentLimit' ? 'unlimited' : 'guests'), 'link', 'left'));
    section.append(detail);
  }
  return section;
}

export function screens(work, navigate, fix) {
  function problems(plan) {
    const list = el('div', { class: 'problem-list' });
    const more = el('details', {}, el('summary', {}, `残り${format(Math.max(plan.issues.length - 5, 0))}件を表示`));
    plan.issues.forEach(({ code, source, message, line, field }, i) => {
      const mapping = ['unresolved', 'reused', 'unassigned'].includes(code);
      const title = (sourceLabels[source] ?? '発券の設定') + (line ? ' ' + line + '行目' : '');
      const jump = () => mapping ? navigate(2, mappingId(source, field)) : fix(source, line, field);
      (i < 5 ? list : more).append(el('div', { class: 'problem-row' },
        el('div', {}, el('strong', {}, title), el('p', {}, message)),
        button(mapping ? '列を選ぶ' : '入力を直す', jump, 'link', 'edit')));
    });
    if (plan.issues.length > 5) list.append(more);
    return el('div', { role: 'alert' }, note('bad', el('strong', {}, `要確認　${format(plan.issues.length)}件を修正するまで発券できません。`), list));
  }

  function mapping(key, data) {
    const group = el('div', { class: 'mapping' });
    const resetId = 'reset-' + key;
    group.append(el('div', { class: 'row' },
      el('strong', {}, '列の割り当て'),
      button('自動判定に戻す', () => {
        work.resetMapping(key);
        navigate(2, resetId);
      }, 'link', 'history', resetId)));
    const header = el('div', { class: 'map-row map-head', 'aria-hidden': 'true' },
      ...['項目', '元の列番号・列名', '値の例', '判定'].map(s => el('span', {}, s)));
    group.append(header);
    for (const field of data.fields) {
      const id = mappingId(key, field.id);
      const error = work.plan.issues.some(e => e.source === key && e.field === field.id && ['unresolved', 'reused'].includes(e.code));
      const select = el('select', { id, 'aria-label': sourceLabels[key] + ' ' + field.label, 'aria-invalid': String(error) },
        new Option(field.required ? '列を選んでください' : '指定なし', '-1'),
        ...data.header.cells.map((h, i) => new Option(`${i + 1}列目　${h || '（見出しなし）'}`, String(i))));
      select.value = String(field.selected);
      select.onchange = () => {
        work.remap(key, field.id, Number(select.value));
        navigate(2, id);
      };
      const label = error ? '未解決' : field.manual ? '手動' : field.selected < 0 ? '任意' : '自動';
      const longHeader = data.header.cells[field.selected];
      group.append(el('div', { class: 'map-row' },
        el('label', { for: id }, field.label, field.required ? '' : '（任意）'),
        el('div', {}, select, longHeader?.length > 12 ? el('p', { class: 'small muted' }, longHeader) : null),
        el('span', { class: 'verbatim example' }, mappedExample(data, field) || '—'),
        badge(label, error ? 'bad' : field.manual ? 'info' : '')));
    }
    if (key === 'invite') {
      for (const { column, name, example } of unassigned(data)) {
        const id = mappingId(key, 'extra' + column);
        const checkbox = el('input', { type: 'checkbox', id, checked: data.ignored.has(column) });
        checkbox.onchange = () => {
          if (checkbox.checked) data.ignored.add(column);
          else data.ignored.delete(column);
          work.validate();
          navigate(2, id);
        };
        group.append(el('div', { class: 'map-extra' },
          el('p', {}, `割り当てのない列　${column + 1}列目「${name}」（例　${example}）`),
          el('label', { class: 'check' }, checkbox, `${column + 1}列目は招待者情報に当たらないため使用しない`)));
      }
      const slots = data.fields.filter(f => f.id.startsWith('guest')).map(f => f.slot);
      let nextSlot = 1;
      while (slots.includes(nextSlot)) nextSlot++;
      const added = data.fields.filter(f => f.added);
      group.append(el('div', { class: 'row' },
        el('span', { class: 'small muted' }, `回答欄 ${slots.length}組 ／ 発行上限 ${work.limits.guests}人。未認識の設問は手動で追加できます。`),
        nextSlot <= 20 ? button('回答欄を追加', () => {
          data.fields.push(...guestFields([], nextSlot).map(f => ({ ...f, added: added.length + 1 })));
          data.fields.sort((a, b) => a.slot - b.slot);
          work.validate();
          navigate(2, mappingId(key, 'guest' + nextSlot));
        }, 'link', 'plus', 'add-slot') : null,
        added.length ? button('追加した最後の欄を外す', () => {
          const last = Math.max(...added.map(f => f.added));
          data.fields = data.fields.filter(f => f.added !== last);
          work.validate();
          navigate(2, 'add-slot');
        }, 'link', 'remove') : null));
    }
    return group;
  }

  function details(key, data, expanded) {
    const count = data?.records.length ?? 0;
    const errors = work.plan.issues.filter(e => e.source === key);
    const affected = new Set(errors.flatMap(e => e.lines));
    const held = affected.has(0) || affected.has(data?.header?.line)
      ? count : data?.records.filter(record => affected.has(record.line)).length ?? 0;
    const earlier = work.plan.superseded[key] ?? 0;
    const status = errors.length ? badge('要確認', 'bad') : data ? badge('検証済み', 'good') : badge('未入力');
    const text = data ? `${format(count)}件` : errors.length ? '入力が必要です' : '今回は使用しません';
    const summary = el('summary', {}, el('span', { class: 'source-heading' }, sourceLabels[key], status),
      el('span', { class: 'muted summary-meta' }, text,
        errors.length ? `　保留 ${format(held)}件・確認 ${format(errors.length)}件` : '',
        earlier ? `　旧回答等 ${format(earlier)}件を除外` : ''));
    const box = el('details', { class: 'review-block', id: 'group-' + key, open: expanded }, summary);
    const body = el('div', { class: 'review-body' });
    if (data && !data.errors.length && !data.pending) {
      if (key === 'parent' || key === 'invite') body.append(mapping(key, data));
      else if (key === 'master') {
        body.append(el('p', { class: 'small muted' }, '名簿の先頭3件（年組番号・ID・許可枠）'));
        for (const { cells } of data.records.slice(0, 3)) {
          body.append(el('p', { class: 'verbatim' }, [displayValue('key', cells[0]), cells[1] || 'ID空欄', displayValue('quota', cells[2])].join('　／　')));
        }
      } else {
        body.append(el('p', {}, `${data.column + 1}列目をPINとして使用します。先頭の値　`,
          el('code', {}, data.pins[0])), el('p', { class: 'small muted' }, '2列のリストのIDは発券には使用しません。'));
      }
    }
    body.append(button(sourceLabels[key] + (data ? 'を変更' : 'を入力'), () => fix(key), 'link', 'edit'));
    box.append(body);
    return box;
  }

  function verification(focusId) {
    const plan = work.plan;
    const ready = plan.totals && plan.issues.every(e => e.code === 'shortage');
    const selected = plan.issues.find(e => e.field && e.source !== 'limits')?.source;
    const panel = el('section', { class: 'panel review' },
      el('div', { class: 'panel-title' }, el('h2', {}, '取込内容と列の確認'),
        el('span', { class: 'muted small' }, '詳細に個人情報を含みます。周囲にご注意ください。')));
    for (const [key, data] of Object.keys(sourceLabels).map(k => [k, work.sources[k]])) {
      const open = focusId ? byId('group-' + key)?.open : key === (selected ?? (work.sources.parent ? 'parent' : 'invite'));
      panel.append(details(key, data, Boolean(open && data)));
    }
    const next = button('発券前の最終確認へ', () => navigate(3), 'primary', 'right', 'review-next');
    next.disabled = !ready;
    const items = [
      plan.issues.length ? problems(plan) : note('good', '入力の検証が終わりました。各項目の列名と値の例が正しいかご確認ください。'),
      panel,
      el('div', { class: 'actions' }, button('データ準備に戻る', () => navigate(1), '', 'left'), next)
    ];
    byId('step2').replaceChildren(...items);
  }

  function confirmation() {
    const plan = work.plan;
    const important = plan.adjustments.some(a => ['blank', 'missing'].includes(a.reason));
    const previous = Boolean(plan.diff);
    const approve = el('input', { id: 'approve', type: 'checkbox' });
    const requireApproval = (important || previous || !plan.totals.required) && !work.result;
    const submit = button(work.result ? '確定した結果を見る' : 'この内容で発券', () => {
      if (requireApproval && !approve.checked || plan.issues.length) return;
      if (!work.result) {
        try { work.issue(); }
        catch { /* The result screen reports failure and contains no previous files. */ }
      }
      navigate(4);
    }, 'primary', 'right', 'issue');
    approve.onchange = () => { submit.disabled = !approve.checked || Boolean(plan.issues.length); };
    submit.disabled = Boolean(plan.issues.length) || requireApproval;
    const section = byId('step3');
    section.replaceChildren();
    if (plan.issues.length) section.append(problems(plan));
    section.append(summaryCards(plan), adjustments(plan, fix), difference(plan.diff));
    if (requireApproval && !plan.issues.length) {
      section.append(el('label', { class: 'check approve' }, approve,
        [important && '名簿の不備による除外', previous && '全件の再作成とPINの再割り当て', !plan.totals.required && '発券0枚'].filter(Boolean).join('、') + 'を確認しました'));
    }
    section.append(el('div', { class: 'actions' }, button('入力内容の検証に戻る', () => navigate(2), '', 'left'), submit));
  }

  function results() {
    const section = byId('step4');
    const back = button('発券前の確認に戻る', () => navigate(3), '', 'left');
    if (!work.result || work.failed) {
      section.replaceChildren(note('bad', '処理に失敗しました。保存できる結果はありません。入力を確認し、もう一度検証してください。'), back);
      return;
    }
    const { plan, result } = work;
    const panel = el('div', { class: 'panel outputs' },
      el('div', { class: 'panel-title' }, el('h2', {}, 'ファイルの保存'),
        el('span', { class: 'muted small' }, '各ファイルを同じフォルダーに保存してください。')));
    for (const [type, spec] of Object.entries(fileTypes)) {
      const count = result.counts[type];
      const skip = !count && type === 'warnings';
      const state = el('span', { class: 'save-state small', role: 'status' },
        skip ? '対象なし' : result.requested.has(type) ? '保存操作済み' : '未操作');
      const save = button('保存', () => {
        try {
          const { filename, content } = work.download(type);
          saveFile(filename, content);
          result.requested.add(type);
          state.textContent = '保存操作済み';
        } catch {
          if (!work.result) navigate(4);
          else state.textContent = '保存操作に失敗。再試行してください。';
        }
      }, 'tinted', 'save', 'save-' + type);
      save.setAttribute('aria-label', spec.filename + ' を保存');
      save.disabled = skip;
      panel.append(el('div', { class: 'output-row' },
        el('div', { class: 'source-id' }, el('span', { class: 'tile' }, icon(({ system: 'web', print: 'print', warnings: 'file' })[type])),
          el('div', {}, el('h3', {}, spec.title), el('p', { class: 'muted small' }, spec.filename))),
        el('strong', {}, format(count) + spec.unit), state, save));
    }
    const t = plan.totals;
    section.replaceChildren(
      note('good', el('strong', {}, `出力可能　${format(t.required)}枚の発券結果を確定しました。`),
        `　保護者券 ${format(t.parents)}枚・招待券 ${format(t.guests)}枚・来場予定 ${format(t.visitors)}人`),
      note('info', 'CSVはExcelで直接開かず、全列を文字列として取り込んでください。先頭ゼロ・記号・数式誤認を防ぎ、発券先とWordで原本と一致するか確認します。'),
      panel, el('p', { class: 'small muted' }, '「保存操作済み」はブラウザに保存を依頼した状態です。保存先でファイル名・件数・先頭と末尾を確認してください。'),
      adjustments(plan), difference(result.diff),
      el('div', { class: 'actions' }, back, button('データ準備へ戻る', () => navigate(1), 'link', 'edit')));
  }

  return { 2: verification, 3: confirmation, 4: results };
}
