// All positions refer to physical lines in the original file, including empty lines.
export class InputError extends Error {
  constructor(code, message, line = 0, field = '') {
    super(message);
    this.code = code;
    this.line = line;
    this.field = field;
  }
}

export function decodeFile(buffer) {
  const bytes = new Uint8Array(buffer);
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' };
  } catch {
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    if (!bom) {
      try {
        return { text: new TextDecoder('shift_jis', { fatal: true }).decode(bytes), encoding: 'Shift-JIS' };
      } catch { /* report the same recovery steps for either encoding */ }
    }
    throw new InputError('encoding', '文字コードを判定できません。CSVをUTF-8で保存し直してください。');
  }
}

function separator(text) {
  // Look only at the first nonblank logical record, outside quoted fields.
  let quoted = false;
  let content = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    }
    if (!quoted && c === '\t') return '\t';
    if (!quoted && (c === '\n' || c === '\r') && content) break;
    if (c.trim()) content = true;
  }
  return ',';
}

export function readCSV(input) {
  const text = input.replace(/^\uFEFF/, '');
  if (/[\0\uFFFD]/.test(text)) {
    throw new InputError('encoding', '文字化けの可能性があります。Excel形式のファイルはCSV UTF-8で保存し直してください。');
  }
  const sep = separator(text);
  const rows = [];
  let line = 1, start = 1;
  let cells = [], value = '', quoted = false, closed = false;
  const invalid = () => {
    throw new InputError('quote', `${cells.length + 1}列目の引用符を確認してください。値の中の " は "" と書きます。`, start);
  };
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    const newline = c === '\r' || c === '\n';
    const crlf = c === '\r' && text[i + 1] === '\n';
    if (quoted) {
      if (c === undefined) invalid();
      if (c === '"') {
        if (text[i + 1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else {
        if (newline) line++;
        value += c;
        if (crlf) { value += '\n'; i++; }
      }
    } else if (c === sep || newline || c === undefined) {
      // An explicit empty field ("") is data. Only skip physically blank lines.
      if (cells.length || value.trim() || closed || c === sep) cells.push(value);
      if (c !== sep) {
        if (cells.length) {
          const width = rows[0]?.cells.length ?? cells.length;
          if (cells.length !== width) {
            throw new InputError('width', `${cells.length}列あります。${Math.min(width, cells.length) + 1}列目付近の区切りと引用符を直し、先頭と同じ${width}列にしてください。`, start);
          }
          rows.push({ line: start, cells });
        }
        cells = [];
        if (crlf) i++;
        start = ++line;
      }
      value = '';
      closed = false;
    } else if (c === '\t') {
      throw new InputError('mixed_separator', `${cells.length + 1}列目にタブがあります。区切りを揃えるか値を引用符で囲んでください。`, start);
    } else if (closed) {
      if (c.trim()) invalid();
    } else if (c === '"') {
      if (value.trim()) invalid();
      value = '';
      quoted = true;
    } else {
      value += c;
    }
  }
  return rows;
}

function csvCell(value) {
  const s = String(value ?? '');
  return /[,"\t\r\n]|^\s|\s$/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}

export function writeCSV(headers, records) {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of records) {
    if (row.length !== headers.length) throw new Error('出力列数が一致しません。');
    lines.push(row.map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function batchCSV(batch) {
  return writeCSV(['ID', 'PIN'], batch.data.map(({ id, pin }) => [id, pin]));
}

export function pinList(rows) {
  if (!rows.length) throw new InputError('empty', 'PINを1件以上入力してください。');
  const first = rows[0];
  const columns = [];
  first.cells.forEach((cell, i) => {
    if (cell.trim().normalize('NFKC').toUpperCase() === 'PIN') columns.push(i);
  });
  if (columns.length > 1) {
    throw new InputError('pin_column', `${columns.map(i => i + 1).join('・')}列目がPINです。見出しを1つにしてください。`, first.line);
  }
  if (first.cells.length === 1 && first.cells[0].trim().normalize('NFKC').toUpperCase() === 'ID') {
    throw new InputError('pin_column', '1列目がIDです。生成したID・PINの2列か、PINだけの一覧を入力してください。', first.line);
  }
  if (!columns.length && first.cells.length > 1) {
    throw new InputError('pin_column', `1〜${first.cells.length}列目にPINの見出しがありません。該当列の先頭に「PIN」と入力してください。`, first.line);
  }
  const column = columns[0] ?? 0;
  const records = rows.slice(columns.length);
  if (!records.length) throw new InputError('empty', '見出しの下にPINのデータを追加してください。', first.line);
  const errors = [];
  const positions = new Map();
  const pins = records.map(({ cells, line }) => {
    const pin = cells[column].trim();
    const marker = pin.normalize('NFKC').toUpperCase();
    if (marker === 'PIN' || (marker === 'ID' && cells.some(c => c.trim().normalize('NFKC').toUpperCase() === 'PIN'))) {
      errors.push(new InputError('pin_header', `${column + 1}列目に見出しがあります。リストの途中にある見出しを除き、全行の列順を揃えてください。`, line));
    }
    if (!positions.has(pin)) positions.set(pin, []);
    positions.get(pin).push(line);
    return pin;
  });
  for (const [pin, lines] of positions) {
    if (!pin || lines.length > 1) {
      const detail = pin ? 'が重複しています。各行を別のPINに直してください。' : 'が空欄です。PINを補ってください。';
      const error = new InputError(pin ? 'duplicate_pin' : 'missing_pin',
        `${column + 1}列目のPIN（${lines.join('・')}行目）${detail}`, lines[0]);
      error.lines = lines;
      errors.push(error);
    }
  }
  return { column, records, pins, errors };
}
