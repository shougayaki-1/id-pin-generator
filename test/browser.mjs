import assert from 'node:assert/strict';
import { mkdirSync, copyFileSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { largeStudy, specialRecords } from './large.mjs';
import { workflow, library, accessibility, resilience } from './ui.mjs';

const output = 'test-results';
mkdirSync(output, { recursive: true });
const appUrl = new URL('../test-results/standalone.html', import.meta.url);
copyFileSync(new URL('../app.html', import.meta.url), appUrl);
const portalFiles = new Map(Object.entries({'/index.html': 'text/html', '/styles.css': 'text/css', '/script.js': 'text/javascript', '/app.html': 'text/html'}));
// Serve only the four local assets; do not expose a repository directory.
const portal = createServer((req, res) => {
  if (req.method !== 'GET' || !portalFiles.has(req.url)) { res.writeHead(404).end(); return; }
  res.writeHead(200, {'Content-Type': portalFiles.get(req.url) + '; charset=utf-8'});
  res.end(readFileSync(new URL('..' + req.url, import.meta.url)));
});
let portalOrigin;
const channel = process.env.BROWSER_CHANNEL || undefined;
const browser = await chromium.launch({ channel });
console.log(channel || 'Chromium', browser.version());

async function exercise(name, fn) {
  const errors = [];
  const context = await browser.newContext({
    offline: true, locale: 'ja-JP', viewport: { width: 1366, height: 768 }, acceptDownloads: true
  });
  let portalActive = false;
  const portalMode = async enabled => {
    portalActive = enabled;
    await context.setOffline(!enabled);
  };
  const allowed = req => portalActive && name === 'accessibility' && portalOrigin && req.url().startsWith(portalOrigin) && portalFiles.has(new URL(req.url()).pathname);
  context.on('request', req => {
    if (/^https?:/.test(req.url()) && !allowed(req)) errors.push('Network request ' + req.url());
  });
  await context.route(/^https?:/, route => allowed(route.request()) ? route.continue() : route.abort());
  context.on('page', tab => {
    tab.setDefaultTimeout(30000);
    tab.on('pageerror', e => { errors.push(e.message); console.error(e); });
    tab.on('console', msg => {
      if (msg.type() === 'error') console.error(msg.text());
    });
  });
  const page = await context.newPage();
  const shot = async (title, fullPage = false) => {
    await page.screenshot({ path: output + '/' + title + '.png', fullPage });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, title + ' overflows');
  };
  const click = id => page.locator('#' + id).click();
  const fill = (id, value) => page.locator('#' + id).fill(value);
  const text = id => page.locator('#' + id).innerText();
  const move = n => page.locator(`[data-step="${n}"]`).click();
  async function enter(data) {
    for (const [key, value] of Object.entries(data)) {
      if (!await page.locator('#paste-' + key).isVisible()) await click('toggle-' + key);
      await fill('paste-' + key, value);
      await click('toggle-' + key);
    }
  }
  async function file(key, value, filename = 'input.csv') {
    const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
    await page.locator('#file-' + key).setInputFiles({ name: filename, mimeType: 'text/csv', buffer });
    await page.waitForFunction(id => !document.getElementById('status-' + id).textContent.includes('読込中'), key);
  }
  async function download(target, expected, localName) {
    const task = page.waitForEvent('download');
    if (typeof target === 'string') await click(target);
    else await target.click();
    const item = await task;
    assert.match(item.suggestedFilename(), expected);
    const path = output + '/' + localName;
    await item.saveAs(path);
    assert.equal(await item.failure(), null);
    return readFileSync(path, 'utf8');
  }
  async function confirmIssue() {
    await click('validate');
    await click('review-next');
    if (await page.locator('#approve').isVisible()) await click('approve');
    await click('issue');
    assert.match(await text('step4'), /出力可能/);
  }
  try {
    await page.goto(appUrl.href);
    await fn({ page, context, appUrl, portalMode, portalUrl: portalOrigin + 'index.html', output, shot, click, fill, text, move, enter, file, download, confirmIssue });
    assert.deepEqual(errors, []);
    console.log('PASS ' + name);
  } catch (error) {
    console.error(error);
    await page.screenshot({ path: output + '/failure-' + name + '.png', timeout: 3000 }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

try {
  const groups = { largeStudy, specialRecords, workflow, library, resilience, accessibility };
  const selected = process.argv.slice(2);
  const names = selected.length ? selected : Object.keys(groups);
  if (names.includes('accessibility')) {
    await new Promise((resolve, reject) => { portal.once('error', reject); portal.listen(0, '127.0.0.1', resolve); });
    portalOrigin = 'http://127.0.0.1:' + portal.address().port + '/';
  }
  for (const name of names) await exercise(name, groups[name]);
} finally { await browser.close(); if (portal.listening) await new Promise(resolve => portal.close(resolve)); }
