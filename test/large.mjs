import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { school } from './fixtures.mjs';

export async function largeStudy({ page, output, shot, click, fill, text, enter, file, move, download, confirmIssue }) {
  const { master, parent, invite } = school();
  for (const [key, input] of Object.entries({ master, parent, invite })) {
    writeFileSync(output + '/' + key + '.csv', input);
    await file(key, '\uFEFF' + input, key + '.csv');
  }
  await click('new');
  await fill('generateCount', '2700');
  await click('generate');
  await page.locator('#use-generated').waitFor();
  assert.match(await text('dialog'), /2,700件を生成しました/);
  assert.doesNotMatch(await text('dialog'), /ダウンロードが完了|保存操作済み/);
  const csv = await download('save-generated', /^tickets_\d+\.csv$/, 'generated.csv');
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(await text('dialog'), /保存操作済み/);
  // Default generation rules produce alphanumeric codes only. Python also
  // independently parses the actual generated CSV and validates this list.
  const pins = csv.trim().split(/\r?\n/).slice(1).map(line => line.split(',')[1]);
  assert.equal(pins.length, 2700);
  const single = pins.join('\r\n');
  writeFileSync(output + '/pins-only.csv', single);
  await click('use-generated');
  assert.match(await text('description-pins'), /2,700件.*2列目/);
  let first;
  async function exportPair(mode) {
    const pair = [
      await download('save-system', /^system_import\.csv$/, mode + '-system.csv'),
      await download('save-print', /^print_merge\.csv$/, mode + '-print.csv')
    ];
    if (first) assert.deepEqual(pair, first);
    first = pair;
    assert.equal(await page.locator('#save-warnings').isDisabled(), true);
  }
  await click('validate');
  assert.equal(await page.locator('#step2 .badge.good').count(), 4);
  await shot('large-validation', true);
  await click('review-next');
  const summary = (await text('step3')).replace(/\s/g, '');
  for (const value of ['対象生徒900人', '合計発券2,700枚', '来場予定3,600人', '保護者券（1家庭につき1枚）900枚', '招待券（1人につき1枚）1,800枚', '必要なPIN2,700件', '使用可能2,700件', '不足0件']) assert.ok(summary.includes(value), value);
  await shot('large-review');
  await click('issue');
  await exportPair('direct');
  await shot('large-results');
  await move(1);
  console.log('large: direct exported');
  await enter({ pins: pins.slice(0, -1).join('\n') });
  assert.equal(await page.locator('#save-system').count(), 0);
  await click('validate');
  await click('review-next');
  assert.match(await text('step3'), /1件不足/);
  assert.equal(await page.locator('#issue').isDisabled(), true);
  await shot('shortage');
  console.log('large: shortage blocked');
  await page.locator('#step3 .problem-row button').click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'paste-pins');
  await enter({ pins: single });
  await confirmIssue();
  await exportPair('single');
  await move(1);
  await file('pins', csv, 'generated.csv');
  await confirmIssue();
  await exportPair('double');
  await move(1);
  await enter({ pins: csv });
  await confirmIssue();
  await exportPair('pasted');
}

export async function specialRecords({ click, fill, file, download, confirmIssue }) {
  const data = {
    master: '年組番号,ID,許可した土曜券の枚数\r\n1102,"A,""1",２\r\n1103,0002,0',
    parent: '完了時刻,年組番号,生徒氏名,入場予定人数\r\n2026/6/1 13:00,１－１－０２,生徒甲,２',
    invite: '完了時刻,年組番号,生徒氏名,招待者１ 氏名,招待者１ 続柄,招待者２ 氏名,招待者２ 続柄\r\n2026/6/1 13:00,1年1組2番,生徒甲,"客,Ａ\r\n""甲""","友\t人","客乙\nー２",親戚',
    pins: 'ID,PIN\r\n"1,01","P,""1"\r\n0002,0002'
  };
  for (const [key, input] of Object.entries(data)) await file(key, input);
  await fill('guests', '1');
  await confirmIssue();
  for (const [name, filename] of [['system', 'system_import'], ['print', 'print_merge'], ['warnings', 'warnings_list_adjust']]) {
    await download('save-' + name, new RegExp('^' + filename + '\\.csv$'), 'special-' + name + '.csv');
  }
}
