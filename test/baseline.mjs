// Run only on the old version: git show a2d1412:app.html > test/original.local.html
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { example, school } from './fixtures.mjs';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ offline: true });
  page.on('dialog', d => d.dismiss());
  await page.goto(new URL('./original.local.html', import.meta.url).href);
  async function run(data) {
    return page.evaluate(input => {
      const keys = { master: 'quota', parent: 'formsPar', invite: 'formsInv', pins: 'idpin' };
      for (const [name, value] of Object.entries(input)) {
        document.getElementById('paste_' + keys[name]).value = value;
        handlePastedInput(keys[name]);
      }
      processData();
      return {
        pins: generatedSystemData.map(t => t.pin),
        ids: generatedSystemData.map(t => t.id),
        names: generatedSystemData.map(t => t.visitorName),
        prints: generatedPrintData.length,
        error: document.querySelector('#troubleshooterArea').style.display === 'block',
        save: document.querySelector('#downloadArea').style.display === 'flex'
      };
    }, data);
  }
  const one = 'P101\nP102\nP103';
  const good = { ...example, pins: one };
  assert.deepEqual((await run(example)).pins, ['ID', '1001', '1002']);
  assert.deepEqual((await run(good)).pins, one.split('\n'));
  const short = await run({ pins: 'P101\nP102' });
  assert.ok(short.save && short.error && short.pins.length === 2 && !short.prints);
  assert.equal((await run(good)).pins.length, 3);
  assert.equal((await run({ pins: 'PIN' })).pins.length, 3);
  assert.equal((await run({ pins: one, invite: '' })).pins.length, 3);
  assert.deepEqual((await run({ ...good, pins: 'X\nX\nX' })).pins, ['X', 'X', 'X']);
  assert.ok((await run({ ...good, invite: example.invite.replaceAll('者1', '者１').replaceAll('者2', '者２') })).names.includes('生徒甲'));
  assert.deepEqual((await run({ ...good, master: example.master + '\n1-1-02,A555,2' })).ids, Array(3).fill('A555'));
  console.log('a2d1412: #3–8 reproduced in Chromium ' + browser.version());
  const data = school();
  const expected = data.pins.split('\r\n').slice(1).map(r => r.split(',')[1]);
  for (const pins of [data.pins, expected.join('\n')]) {
    const result = await run({ ...data, pins });
    const matches = result.pins.filter((pin, i) => pin === expected[i]).length;
    console.log({ columns: pins.includes(',') ? 2 : 1, tickets: result.pins.length, matches, prints: result.prints });
    assert.equal(result.pins.length, 2700);
    assert.equal(matches, pins.includes(',') ? 0 : 2700);
  }
} finally {
  await browser.close();
}
