import { studentKey, quantity, timestamp, mappingErrors } from './inputs.js';
import { sourceLabels } from './workspace.js';

const numberHint = '年組番号を「1102」「1年1組2番」のように年・組・出席番号が分かる形式に直してください。';
const countHint = '0以上の整数で入力してください。申請なし・許可なしは0と明記します。';

function readMaster(records, report) {
  const master = new Map(), ids = new Map();
  for (const { line, cells } of records) {
    const [raw, rawId, rawQuota] = cells;
    const key = studentKey(raw), id = rawId.trim(), quota = quantity(rawQuota);
    if (!key) report('master', 'number', `「${raw}」の` + numberHint, line);
    if (quota === null) report('master', 'quota', '3列目の許可枠は' + countHint, line);
    if (!key) continue;
    if (master.has(key)) {
      const first = master.get(key);
      report('master', 'duplicate_number',
        `年組番号が重複しています。${first.line}行目「${first.raw}」と${line}行目「${raw}」はどちらも${key}です。名簿を1人1行に直してください。`, line, '', [first.line, line]);
    } else master.set(key, { key, id, quota, raw, line });
    if (id && ids.has(id) && ids.get(id).key !== key) {
      const first = ids.get(id);
      report('master', 'duplicate_id',
        `生徒IDが重複しています。${first.line}行目「${first.raw}」→${first.key}と${line}行目「${raw}」→${key}に異なるIDを割り当ててください。`, line, '', [first.line, line]);
    } else if (id) ids.set(id, { line, raw, key });
  }
  return master;
}

function readAnswers(source, form, report, identities) {
  const latest = new Map();
  const seenAt = new Map();
  const columns = Object.fromEntries(form.fields.map(f => [f.id, f.selected]));
  const slots = form.fields.filter(f => f.id.startsWith('guest')).map(f => f.slot).sort((a, b) => a - b);
  for (const { line, cells } of form.records) {
    const get = id => cells[columns[id]] ?? '';
    const raw = get('key'), key = studentKey(raw), name = get('student');
    const time = timestamp(get('time'));
    if (!key) report(source, 'number', `「${raw}」の` + numberHint, line, 'key');
    if (!name.trim()) report(source, 'name', '生徒氏名が空欄です。元の回答を確認してください。', line, 'student');
    if (time === null) report(source, 'time', '完了時刻が無効です。年月日と時刻を確認してください（例 2026/06/01 13:05:00）。', line, 'time');
    if (key && name.trim()) {
      // Identity checks precede removal of older submissions.
      if (!identities.has(key)) identities.set(key, { parent: new Map(), invite: new Map() });
      const groups = identities.get(key);
      const same = groups[source];
      const other = groups[source === 'parent' ? 'invite' : 'parent'];
      const describe = prior => `${sourceLabels[prior.source]}${prior.line}行目「${prior.raw}・${prior.name}」と、この回答「${raw}・${name}」は同じ番号${key}です。元の回答と照合してください。`;
      if (same.size && !same.has(name)) {
        const prior = same.values().next().value;
        report(source, 'name_within', '同じフォーム内で氏名が異なります。' + describe(prior), line, 'student', [prior.line, line]);
      }
      const prior = [...other.values()].find(item => item.name !== name);
      if (prior) report(source, 'name_across', 'フォーム間で氏名が異なります。' + describe(prior), line, 'student');
      if (!same.has(name)) same.set(name, { name, line, source, raw });
    }
    const answer = { line, name, time, guests: [] };
    if (source === 'parent') {
      answer.count = quantity(get('count'));
      if (answer.count === null) report(source, 'count', '入場予定人数は' + countHint, line, 'count');
    } else {
      for (const slot of slots) {
        const guest = get('guest' + slot), relation = get('relation' + slot);
        if (guest.trim()) answer.guests.push({ slot, name: guest, relation });
        else if (relation.trim()) report(source, 'orphan', `招待者${slot}の続柄だけが入力されています。氏名を補うか両方を空欄にしてください。`, line, 'guest' + slot);
      }
    }
    if (!key || time === null) continue;
    const identity = `${key}/${time}`;
    const value = JSON.stringify([name, answer.count, answer.guests]);
    const sameTime = seenAt.get(identity);
    if (sameTime && sameTime.value !== value) {
      report(source, 'tie', `${key}の${sameTime.line}行目と${line}行目で完了時刻が同じですが内容が異なります。採用する回答を確認し、片方に絞ってください。`, line, 'time', [sameTime.line, line]);
    } else seenAt.set(identity, { line, value });
    if (!latest.has(key) || latest.get(key).time < time) latest.set(key, answer);
  }
  return latest;
}

function buildPlan(master, parents, invitations, limits, pins, slots, report) {
  const students = [], adjustments = [];
  const totals = {
    students: master.size, parents: 0, guests: 0, visitors: 0, requested: 0,
    excluded: 0, available: pins.length, required: 0, shortage: 0
  };
  const numbers = new Set([...master.keys(), ...parents.keys(), ...invitations.keys()]);
  for (const key of [...numbers].sort()) {
    const entry = master.get(key), p = parents.get(key), g = invitations.get(key);
    const name = p?.name ?? g?.name ?? '不明';
    const reason = !entry ? 'missing' : !entry.id ? 'blank' : '';
    const quota = reason ? 0 : entry.quota;
    const parent = !p ? null : reason ? 0 : limits.unlimited ? p.count : Math.min(p.count, Number(limits.parents));
    const requested = g?.guests ?? [];
    const cap = Math.min(quota, Number(limits.guests));
    const guests = requested.slice(0, cap);
    if (guests.length > slots) report('limits', 'word_width', `${key}は招待券${guests.length}枚の予定です。Wordの招待枠を増やすか「自動」に戻してください。`, 0, 'word');
    const excludedParents = (p?.count ?? 0) - (parent ?? 0);
    if (excludedParents > 0) {
      const all = `保護者等 ${p.count}名`;
      adjustments.push({
        source: 'parent', line: p.line, key, name, reason: reason || 'parentLimit',
        requested: p.count, limit: parent, allowed: parent, excluded: excludedParents, all,
        accepted: parent ? `許可分 ${parent}名` : '', cut: reason ? all : `超過分 ${excludedParents}名`
      });
    }
    if (requested.length > guests.length) {
      const join = items => items.map(item => item.name).join('、');
      adjustments.push({
        source: 'invite', line: g.line, key, name, reason: reason || 'inviteLimit',
        requested: requested.length, limit: cap, allowed: guests.length, excluded: requested.length - guests.length,
        all: join(requested), accepted: join(guests), cut: join(requested.slice(guests.length))
      });
    }
    // Keep every roster member in the Word file, and no one outside it.
    if (entry) students.push({ key, name, id: entry.id, quota, parent, guests });
    totals.requested += (p?.count ?? 0) + requested.length;
    totals.visitors += (parent ?? 0) + guests.length;
    totals.parents += parent ? 1 : 0;
    totals.guests += guests.length;
    totals.excluded += excludedParents + requested.length - guests.length;
  }
  totals.required = totals.parents + totals.guests;
  totals.shortage = Math.max(0, totals.required - totals.available);
  if (!Number.isSafeInteger(totals.requested)) report('parent', 'overflow', '申請人数が大きすぎます。入力値を確認してください。');
  if (totals.shortage) report('pins', 'shortage',
    `必要${totals.required}件・使用可能${totals.available}件。PINが${totals.shortage}件不足しています。重複のないPINを補ってください。`);
  return { students, adjustments, totals, slots, pins };
}

export function inspect(sources, limits) {
  const issues = [], masterRows = [], identities = new Map();
  const report = (source, code, message, line = 0, field = '', lines = [line]) =>
    issues.push({ source, code, message, line, field, lines });
  const answers = { parent: new Map(), invite: new Map() };
  const superseded = { parent: 0, invite: 0 };
  let master = new Map();
  if (!sources.parent && !sources.invite) report('parent', 'no_forms', '保護者公開・一般公開の少なくとも一方の回答を入力してください。');
  for (const key of Object.keys(sourceLabels)) {
    const s = sources[key];
    if (!s) {
      if (key === 'master' || key === 'pins') report(key, 'required', sourceLabels[key] + 'を入力してください。');
      continue;
    }
    if (s.pending) { report(key, 'loading', '読込中です。完了後に検証してください。'); continue; }
    const errors = s.errors.length || !s.fields.length ? s.errors : mappingErrors(s);
    for (const e of errors) report(key, e.code, e.message, e.line, e.field, e.lines);
    if (errors.length || key === 'pins') continue;
    if (key === 'master') {
      master = readMaster(s.records, report);
      for (const row of master.values()) masterRows.push(row);
    } else {
      answers[key] = readAnswers(key, s, report, identities);
      if (!issues.some(e => e.source === key)) superseded[key] = s.records.length - answers[key].size;
    }
  }
  for (const [name, label] of [['parents', '保護者の上限'], ['guests', '招待の上限'], ['word', 'Wordの招待枠']]) {
    if ((name === 'parents' && limits.unlimited) || (name === 'word' && limits.word === 'auto')) continue;
    if (!/^(?:[1-9]|1\d|20)$/.test(String(limits[name]))) report('limits', 'limit', label + 'を1〜20の整数で指定してください。', 0, name);
  }
  const info = { issues, superseded, masterRows, adjustments: [] };
  if (issues.length) return info;
  const slots = limits.word !== 'auto' ? Number(limits.word)
    : sources.invite ? Math.max(...sources.invite.fields.map(f => f.slot)) : Number(limits.guests);
  return { ...info, ...buildPlan(master, answers.parent, answers.invite, limits, sources.pins.pins, slots, report) };
}
