import test from 'node:test';
import assert from 'node:assert/strict';
import { readCSV, writeCSV, batchCSV, pinList, decodeFile } from '../src/csv.js';
import { example } from './fixtures.mjs';

const parse = text => pinList(readCSV(text));

test('01 生成CSVのPIN列だけを列順に関係なく採用', () => {
  assert.deepEqual(parse(example.pins).pins, ['P101', 'P102', 'P103']);
  const reversed = parse('\uFEFF  PIN , ID \r\n 0001 ,A\r\n  002,B\r\n');
  assert.equal(reversed.column, 0);
  assert.deepEqual(reversed.pins, ['0001', '002']);
  for (const text of ['ID\n1001\n1002', 'ID,コード\nA,1', 'PIN,ID,PIN\n1,A,2', 'ID,PIN\nA']) {
    assert.throws(() => parse(text), e => e.line > 0 && e.message.includes('列'));
  }
});

test('02 単列の先頭、先頭ゼロ、見出し有無', () => {
  for (const head of ['PIN\n', '', ' pin \r\n']) {
    assert.deepEqual(parse(head + '0001\n002\n \n0002').pins, ['0001', '002', '0002']);
  }
  assert.throws(() => parse('PIN\n'), { code: 'empty' });
});

test('04 重複は全行を報告し、空欄もエラーにする', () => {
  for (const text of ['PIN\n X\nX \nX', 'ID,PIN\n1,X\n2, X\n3,X']) {
    const { pins, errors } = parse(text);
    assert.deepEqual(pins, ['X', 'X', 'X']);
    assert.match(errors[0].message, /2・3・4行目/);
  }
  assert.equal(parse('ID,PIN\n1,').errors[0].code, 'missing_pin');
});

test('20,21,22,24 CSV/TSV・引用中の改行とタブ・0・BOM・元行番号', () => {
  const data = [['前"後', '改\n行', '改\r\n行', 'A\tB', '0', 'a,b', ''], ['1', '2', '3', '4', 0, '6', '']];
  const csv = writeCSV(['a', 'b', 'c', 'd', 'e', 'f', 'g'], data);
  assert.ok(csv.startsWith('\uFEFF'));
  const rows = readCSV(csv);
  assert.equal(rows[2].line, 5);
  assert.deepEqual(rows[1].cells, data[0]);
  assert.equal(rows[2].cells[4], '0');
  assert.deepEqual(readCSV('a\tb\n"x\ty"\tA,B')[1].cells, ['x\ty', 'A,B']);
  assert.deepEqual(readCSV('a,b\n"x\ty",z')[1].cells, ['x\ty', 'z']);
  assert.deepEqual(parse(batchCSV({ data: [{ id: ',x', pin: 'p,"3' }] })).pins, ['p,"3']);
  for (const bad of ['a,b\n"\n', 'x"y', '"x"y,z', 'a,b\nc,d,e', 'a\n\0']) assert.throws(() => readCSV(bad));
  assert.throws(() => writeCSV(['a'], [[0, 1]]));
});

test('33 UTF-8 / BOM / Shift-JIS decode and invalid byte handling', () => {
  for (const prefix of ['', '\uFEFF']) {
    const { text } = decodeFile(new TextEncoder().encode(prefix + example.pins));
    assert.equal(parse(text).pins[0], 'P101');
  }
  assert.deepEqual(decodeFile([0x82, 0xa0]), { text: 'あ', encoding: 'Shift-JIS' });
  for (const data of [[0xff], [0xef, 0xbb, 0xbf, 0x82, 0xa0]]) assert.throws(() => decodeFile(data));
});
