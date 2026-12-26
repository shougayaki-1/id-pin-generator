import { decodeFile } from './csv.js';
import { Issuance } from './issuance.js';

export const sourceLabels = {
  master: '割り当てマスター',
  parent: '保護者公開の回答',
  invite: '一般公開の回答',
  pins: 'PINリスト'
};

export const initialLimits = { unlimited: true, parents: '5', guests: '3', word: 'auto' };

// An input edit synchronously revokes all download rights. A read may only
// finish if that exact pending selection still occupies the same source.
export class Workspace {
  #issuance = new Issuance();
  sources = {};
  limits = { ...initialLimits };
  plan = null;
  result = null;
  stale = false;
  failed = false;

  constructor(parse, inspect) {
    this.parse = parse;
    this.inspect = inspect;
  }

  invalidate() {
    this.#issuance.invalidate();
    if (this.plan || this.result) this.stale = true;
    this.plan = null;
    this.result = null;
    this.failed = false;
  }

  input(key, text, meta = {}) {
    this.invalidate();
    delete this.sources[key];
    if (text.trim()) this.sources[key] = { ...this.parse(key, text), ...meta };
  }

  async load(key, file) {
    this.invalidate();
    const pending = { pending: true, records: [], errors: [], filename: file.name };
    this.sources[key] = pending;
    try {
      const { text, encoding } = decodeFile(await file.arrayBuffer());
      if (this.sources[key] !== pending) return false;
      this.input(key, text, { filename: file.name, encoding });
      if (!this.sources[key]) this.sources[key] = { records: [], errors: [{ code: 'empty', message: '空のファイルです。内容のあるファイルを選ぶか、この入力を消去してください。' }] };
    } catch (error) {
      if (this.sources[key] !== pending) return false;
      this.invalidate();
      this.sources[key] = { records: [], errors: [{
        code: 'file', message: error.code === 'encoding' ? error.message : '読み込めません。ファイルを選び直すか、テキストを貼り付けてください。'
      }] };
    }
    return true;
  }

  configure(changes) {
    this.invalidate();
    Object.assign(this.limits, changes);
  }

  remap(key, field, column) {
    this.invalidate();
    const entry = this.sources[key].fields.find(item => item.id === field);
    this.sources[key].ignored?.delete(column);
    entry.selected = column;
    entry.manual = true;
    return this.validate();
  }

  resetMapping(key) {
    this.invalidate();
    this.sources[key].ignored?.clear();
    for (const field of this.sources[key].fields) {
      field.manual = false;
      field.selected = field.auto;
    }
    return this.validate();
  }

  validate() {
    this.invalidate();
    this.plan = this.inspect(this.sources, this.limits);
    if (this.plan.totals && !this.plan.issues.length) this.plan.diff = this.#issuance.preview(this.plan);
    this.stale = false;
    return this.plan;
  }

  issue() {
    this.result = null;
    this.failed = false;
    try {
      this.result = { ...this.#issuance.commit(this.plan), requested: new Set() };
      return this.result;
    } catch (error) {
      this.failed = true;
      throw error;
    }
  }

  download(type) {
    try {
      return this.#issuance.download(type);
    } catch (error) {
      this.#issuance.invalidate();
      this.result = null;
      this.failed = true;
      throw error;
    }
  }
}
