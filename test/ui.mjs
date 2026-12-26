import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { example } from './fixtures.mjs';

export async function workflow({ page, click, enter, file, text, move, fill, confirmIssue, shot, download }) {
  await shot('start');
  await click('new');
  await shot('generator');
  await page.keyboard.press('Escape');
  await file('master', Buffer.from('944e916794d48d862c49442c8b9689c282b582bd9379976a8c9482cc968790940d0a313130322c413130322c8251', 'hex'));
  assert.match(await text('description-master'), /Shift-JIS/);
  await enter({ parent: example.parent, invite: example.invite, pins: example.pins });
  await click('guide');
  assert.equal(await page.locator('#chapter-1').getAttribute('open'), '');
  await page.keyboard.press('Escape');
  await click('validate');
  await shot('validation', true);
  await page.locator('#map-parent-key').selectOption('-1');
  assert.equal(await page.locator('#review-next').isDisabled(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'map-parent-key');
  await page.locator('#map-parent-key').selectOption('1');
  assert.match(await text('group-parent'), /手動/);
  await click('review-next');
  await click('issue');
  const csv = await download('save-system', /^system_import\.csv$/, 'example-system.csv');
  assert.deepEqual(csv.trim().split('\r\n').slice(1).map(row => row.split(',').slice(0, 2)),
    [['A102', 'P101'], ['A102', 'P102'], ['A102', 'P103']]);
  await move(1);
  await fill('guests', '1');
  assert.equal(await page.locator('#save-system').count(), 0);
  await click('validate');
  await click('review-next');
  const toggle = page.locator('#step3 .adjust-group summary');
  await toggle.focus();
  await page.keyboard.press('Space');
  assert.match(await text('step3'), /招待客Ｂ/);
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#step3 .adjust-group').getAttribute('open'), null);
  await click('approve');
  await click('issue');
  await move(1);
  await click('clear-invite');
  await confirmIssue();
  assert.match(await text('step4'), /招待券 0枚/);
  await move(1);
  await enter({ pins: 'PIN' });
  await click('validate');
  assert.equal(await page.locator('#save-system').count(), 0);
  assert.equal(await page.locator('#review-next').isDisabled(), true);
}

export async function library({ page, click, fill, text, enter, move, confirmIssue, download }) {
  await enter({ master: example.master, parent: example.parent, invite: example.invite });
  await click('new');
  await fill('generateCount', '0');
  assert.equal(await page.locator('#generate').isDisabled(), true);
  await fill('generateCount', '3');
  await click('generate');
  await click('use-generated');
  await confirmIssue();
  await move(1);
  await click('history');
  const json = await download('backup', /^ticket_generator_backup_.*\.json$/, 'archive.json');
  assert.equal(JSON.parse(json).usedIds.length, 3);
  await click('reload-history');
  await click('close');
  assert.equal(await page.locator('[data-step="4"]').isDisabled(), false);
  await click('new');
  await fill('generateCount', '1');
  await click('generate');
  await page.locator('#use-generated').waitFor();
  await click('close');
  await page.reload();
  await click('history');
  assert.match(await text('library'), /4件（2回）/);
  const load = csv => page.locator('#restore').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(csv) });
  await load('{}');
  await page.getByText(/変更していません/).first().waitFor();
  assert.match(await text('library'), /4件（2回）/);
  page.once('dialog', d => d.dismiss());
  await load(json);
  assert.match(await text('library'), /4件（2回）/);
  const messages = [];
  page.on('dialog', d => { messages.push(d.message()); return d.accept(); });
  await load(json);
  await page.getByText('バックアップを復元しました。').waitFor();
  assert.match(messages[0], /現在 4件.*復元後 3件/);
  assert.equal(await page.locator('#save-generated').count(), 0);
  const csv = await download(page.getByRole('button', { name: 'CSVを再出力' }), /^tickets_history_.+\.csv$/, 'history.csv');
  assert.equal(csv.trim().split('\n').length, 4);
  await click('reset');
  await page.getByText('履歴と設定をリセットしました。').waitFor();
  assert.equal(await page.locator('.batch').count(), 0);
  assert.equal(await page.locator('#save-generated').count(), 0);
}

export async function resilience({ page, enter, click, text, file, move, download, shot }) {
  await enter(example);
  for (const pins of ['PIN\n 001 \n001\n001', 'ID,PIN\nA,001\nB,001\nC, 001 ']) {
    await file('pins', pins, 'private-A102.csv');
    await click('validate');
    assert.match(await text('step2'), /2・3・4行目/);
    assert.match(await text('step2'), /保留 3件/);
    await click('support');
    const report = await download(page.getByRole('button', { name: '診断情報を保存' }), /^diagnosis.txt$/, 'diagnosis.txt');
    assert.match(report, /duplicate_pin/);
    assert.doesNotMatch(report, /private|A102|生徒甲|001|1102|招待客|P101|\.csv/);
    await click('close');
    await move(1);
  }
  await file('pins', example.pins);
  await enter({ invite: example.invite.replaceAll('招待者1', '招待者一') });
  await click('validate');
  await shot('unassigned', true);
  await click('add-slot');
  await page.locator('#map-invite-guest1').selectOption('3');
  await page.locator('#map-invite-relation1').selectOption('4');
  assert.equal(await page.locator('#review-next').isDisabled(), false);
  await move(1);
  await file('invite', '');
  assert.match(await text('error-invite'), /空のファイル/);
  await click('validate');
  assert.equal(await page.locator('#review-next').isDisabled(), true);
}

export async function accessibility({ page, portalMode, appUrl, portalUrl, shot, click, download, enter, text, move }) {
  await page.addInitScript({ path: 'node_modules/axe-core/axe.min.js' });
  async function audit() {
    const violations = await page.evaluate(async () => {
      const result = await axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
      return result.violations.map(v => [v.id, v.nodes.map(n => n.target)]);
    });
    assert.deepEqual(violations, []);
  }
  await portalMode(true); // Loopback-only portal; all other HTTP(S) is aborted by the test.
  await page.goto(portalUrl);
  await shot('portal', true);
  await audit();
  await page.locator('#nav-dl-btn').hover();
  await page.locator('#nav-dl-btn').focus();
  await audit();
  const downloaded = await download('hero-dl-btn', /^kaiseisai_ticket_system\.html$/, 'portal-download.html');
  assert.equal(downloaded, readFileSync(appUrl, 'utf8'));
  await portalMode(false);
  await page.goto(new URL('portal-download.html', appUrl).href);
  await audit();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  await click('new');
  await audit();
  await page.keyboard.press('Escape');
  await enter({ ...example, parent: example.parent.replace('完了時刻', '完了時刻の確認'.repeat(10)) });
  await click('validate');
  await audit();
  await page.locator('#map-parent-time').selectOption('0');
  await click('review-next');
  await audit();
  await click('issue');
  await audit();
  assert.match(await text('step4'), /出力可能/);
  for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080], [1024, 768], [390, 844], [683, 384]]) {
    await page.setViewportSize({ width, height });
    for (const n of [1, 2, 3, 4]) {
      await move(n);
      await shot('width-' + width + '-step-' + n, true);
    }
  }
}
