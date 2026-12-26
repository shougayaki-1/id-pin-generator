export class HistoryError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function defaultSettings() {
  const id = { length: 4, useNum: true, useUpper: false, useLower: false, useSym: false, exclude: 'eE', excludeFirst: '0' };
  return { id, pin: { ...id, useUpper: true }, generateCount: 100 };
}

const alphabet = {
  useNum: '0123456789',
  useUpper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  useLower: 'abcdefghijklmnopqrstuvwxyz',
  useSym: '!@#$%^&*()_+-=[]{}|;:,.<>?'
};

function wholeNumber(value, min, max, name) {
  if (!/^\d+$/.test(String(value)) || Number(value) < min || Number(value) > max) {
    throw new HistoryError('range', `${name}は${min.toLocaleString('ja-JP')}〜${max.toLocaleString('ja-JP')}の整数で入力してください。`);
  }
  return Number(value);
}

function domain(label, rule, used) {
  const length = wholeNumber(rule.length, 4, 32, label + 'の桁数');
  let chars = '';
  for (const [flag, set] of Object.entries(alphabet)) if (rule[flag]) chars += set;
  const pool = [...chars].filter(c => !rule.exclude.includes(c)).join('');
  const first = [...pool].filter(c => !rule.excludeFirst.includes(c)).join('');
  if (!pool || !first) throw new HistoryError('pool', label + 'の先頭に使える文字がありません。文字種と除外文字を確認してください。');

  const base = BigInt(pool.length);
  const capacity = BigInt(first.length) * base ** BigInt(length - 1);
  // Mixed-radix indices represent the entire space, including 32-character rules.
  const excluded = [];
  for (const value of used) {
    if (value.length !== length || !first.includes(value[0])) continue;
    let index = BigInt(first.indexOf(value[0]));
    for (let i = 1; i < length; i++) {
      const digit = pool.indexOf(value[i]);
      if (digit < 0) { index = -1n; break; }
      index = index * base + BigInt(digit);
    }
    if (index >= 0n) excluded.push(index);
  }
  excluded.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);

  function at(rank) {
    // The i-th excluded value has exactly excluded[i] - i available values below it.
    let lo = 0, hi = excluded.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (excluded[mid] - BigInt(mid) <= rank) lo = mid + 1;
      else hi = mid;
    }
    let index = rank + BigInt(lo);
    let tail = '';
    for (let i = 1; i < length; i++) {
      tail = pool[Number(index % base)] + tail;
      index /= base;
    }
    return first[Number(index)] + tail;
  }
  return { capacity, remaining: capacity - BigInt(excluded.length), at, rules: { ...rule, length } };
}

export function generationPlan(settings, history, checkRemaining = true) {
  const count = wholeNumber(settings.generateCount, 1, 10000, '生成件数');
  const id = domain('ID', settings.id, history.usedIds);
  const pin = domain('PIN', settings.pin, history.usedPins);
  for (const [label, set] of [['ID', id], ['PIN', pin]]) {
    if (checkRemaining && set.remaining < BigInt(count)) {
      throw new HistoryError('capacity', `${label}の残りは${set.remaining.toLocaleString('ja-JP')}件です。件数を減らすか桁数・文字種を増やしてください。`);
    }
  }
  return { count, id, pin, settings: { id: id.rules, pin: pin.rules, generateCount: count } };
}

function randomBelow(n, cryptoAPI) {
  const bits = (n - 1n).toString(2).length;
  const mask = (1n << BigInt(bits)) - 1n;
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  // Reject the short upper interval instead of biasing the output with modulo.
  for (let attempt = 0; attempt < 128; attempt++) {
    cryptoAPI.getRandomValues(bytes);
    let value = 0n;
    for (const byte of bytes) value = value * 256n + BigInt(byte);
    value &= mask;
    if (value < n) return value;
  }
  throw new HistoryError('random', '乱数を取得できません。ブラウザを再起動してください。');
}

function sample(domain, count, cryptoAPI) {
  // A sparse Fisher–Yates shuffle needs only one entry per draw and can
  // generate the last available code without retrying any used credentials.
  const moved = new Map();
  let size = domain.remaining;
  return Array.from({ length: count }, () => {
    const index = randomBelow(size, cryptoAPI);
    const rank = moved.get(index) ?? index;
    size--;
    moved.set(index, moved.get(size) ?? size);
    return domain.at(rank);
  });
}

export function generate(history, settings, cryptoAPI = globalThis.crypto, now = new Date()) {
  const plan = generationPlan(settings, history);
  if (typeof cryptoAPI?.getRandomValues !== 'function') {
    throw new HistoryError('crypto', 'このブラウザでは安全な乱数を使えません。最新のEdgeまたはChromeで開き直してください。');
  }
  const ids = sample(plan.id, plan.count, cryptoAPI);
  const pins = sample(plan.pin, plan.count, cryptoAPI);
  const batchIds = new Set(history.history.map(item => item.batchId));
  let stamp = now.getTime();
  while (batchIds.has('BATCH_' + stamp)) stamp++;
  const batch = {
    batchId: 'BATCH_' + stamp, date: now.toLocaleString('ja-JP'), count: plan.count,
    idRules: plan.id.rules, pinRules: plan.pin.rules,
    data: ids.map((id, i) => ({ id, pin: pins[i] }))
  };
  return {
    settings: plan.settings, history: [batch, ...history.history],
    usedIds: history.usedIds.concat(ids), usedPins: history.usedPins.concat(pins)
  };
}
