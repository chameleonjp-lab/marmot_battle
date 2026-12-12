import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { messages, go, languages } from '../../src/ui/messages.js';
import { inspectMotion } from './review.mjs';
import { webkit, chromium } from 'playwright';

const root = resolve('dist');
const serve = createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  const prefix = '/marmot_battle/';
  const path = resolve(root, name.slice(prefix.length) || 'index.html');
  if (!name.startsWith(prefix) || !path.startsWith(root + sep)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(path);
    res.setHeader(
      'Content-Type',
      {
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.json': 'application/json',
      }[extname(path)] ?? 'application/octet-stream',
    );
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
async function pointer(page, type, id, side, action = 'guard') {
  await page.evaluate(
    ({ type, id, side, action }) => {
      const button = document.querySelector(
        '#pads button[data-side="' + side + '"][data-action="' + action + '"]',
      );
      const { x, y, width, height } = button.getBoundingClientRect();
      const event = new PointerEvent(type, {
        bubbles: true,
        pointerId: id,
        pointerType: 'touch',
        button: 0,
        buttons: type === 'pointerdown' ? 1 : 0,
        clientX: x + width / 2,
        clientY: y + height / 2,
      });
      Object.defineProperty(event, 'timeStamp', { value: performance.now() });
      button.dispatchEvent(event);
    },
    { type, id, side, action },
  );
}
// Use a copy of the actual built header. Exercise all translations without
// advancing a live game, changing saved language or loading a separate 3D scene for every locale.
async function signalLayouts(browser) {
  const page = await browser.newPage();
  const html = await readFile(resolve(root, 'index.html'), 'utf8');
  await page.setContent(html.replace(/<script[^>]*><\/script>|<link[^>]*>/g, ''));
  await page.addStyleTag({ path: resolve(root, 'ui.css') });
  for (const [width, height] of [[320, 568], [402, 700], [700, 402], [852, 393]]) {
    await page.setViewportSize({ width, height });
    const checks = await page.evaluate(({ messages, go, languages }) => {
      const byId = id => document.getElementById(id);
      const rect = id => byId(id).getBoundingClientRect();
      byId('game').dataset.mode = 'battle';
      for (const id of ['pause', 'hud']) byId(id).hidden = false;
      for (const id of ['banner', 'sound', 'menu']) byId(id).hidden = true;
      const select = byId('language'), signal = byId('signal');
      select.replaceChildren(...Object.entries(languages).map(([value, label]) => new Option(label, value)));
      select.disabled = true;
      const rows = [];
      for (const [locale, m] of Object.entries(messages)) {
        document.documentElement.lang = locale;
        select.value = locale;
        byId('pause').textContent = 'Ⅱ ' + m.pause;
        for (const label of [go[locale], m.overtime]) {
          signal.textContent = label;
          signal.hidden = true;
          const top = rect('field').top;
          signal.hidden = false;
          const s = rect('signal'), p = rect('pause'), l = rect('language');
          rows.push({ locale, label, ok: s.width > 0 && s.height > 0 &&
            s.left > l.right && s.right < p.left && s.top >= 0 && s.bottom <= rect('hud').top &&
            l.left >= 0 && p.right <= innerWidth && s.bottom <= top && top === rect('field').top &&
            signal.scrollWidth <= signal.clientWidth && signal.scrollHeight <= signal.clientHeight });
        }
      }
      return rows;
    }, { messages, go, languages });
    assert.equal(checks.length, 30);
    assert.deepEqual(checks.filter(row => !row.ok), [], 'announcement overlap or layout shift at ' + width);
  }
  await page.close();
}

test('public entry, glTF, basic duel and pause work below the project path', async (t) => {
  await new Promise((r) => serve.listen(0, '127.0.0.1', r));
  t.after(() => serve.close());
  const browser = process.env.CHROMIUM_PATH
    ? await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      })
    : await webkit.launch();
  t.after(() => browser.close());
  await signalLayouts(browser);
  await mkdir('test-results', { recursive: true });
  for (const [width, height] of [
    [402, 700],
    [700, 402],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      locale: 'ja-JP',
      hasTouch: true,
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
    await page.goto('http://127.0.0.1:' + serve.address().port + '/marmot_battle/');
    await page.locator('#start').tap({ force: true });
    await page.waitForSelector('#game[data-mode=intro],#game[data-mode=battle]', {
      timeout: 25000,
    });
    await page.getByRole('button', { name: '導入を飛ばす' }).tap({ force: true });
    await page.clock.runFor(32);
    await page.waitForSelector('#game[data-mode=battle]');
    assert.equal(await page.locator('#signal').innerText(), '開始！');
    assert.equal(await page.locator('#signal').isVisible(), true);
    const rects = await page
      .locator('#pads button')
      .evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().toJSON()));
    for (const b of rects) {
      assert.ok(b.height >= 56 && b.x >= 0 && b.y >= 0 && b.right <= width && b.bottom <= height);
    }
    await page.screenshot({ path: 'test-results/battle-' + width + '.png' });
    if (width === 700)
      await page.locator('#pads [data-side="1"][data-action=push]').tap({ force: true });
    await page.locator('#pause').tap({ force: true });
    await page.waitForSelector('#game[data-mode=paused]');
    const clock = await page.locator('#time').innerText();
    await page.clock.fastForward(1200);
    assert.equal(await page.locator('#time').innerText(), clock);
    await page.getByRole('button', { name: '再開', exact: true }).tap({ force: true });
    await page.waitForSelector('#game[data-mode=battle]');
    if (width === 402) {
      await page.clock.fastForward(835);
      await pointer(page, 'pointerdown', 11, 0);
      await pointer(page, 'pointerdown', 12, 1);
      await page.clock.runFor(32);
      await page.clock.fastForward(420);
      assert.equal(await page.locator('#signal').isVisible(), false);
      assert.equal(await page.locator('.paw[data-side="0"]').getAttribute('data-state'), 'return');
      const [left, right] = await page.locator('.contact').evaluateAll(els =>
        els.map(el => ({ ...el.getBoundingClientRect().toJSON(), action: el.dataset.action })));
      assert.ok(left.right < right.left && left.top > right.top);
      assert.deepEqual([left.action,right.action], ['return','guard']);
      assert.equal(await page.locator('.paw[data-side="1"]').getAttribute('data-state'), 'guard');
      await page.setViewportSize({ width: 700, height: 402 });
      await page.clock.runFor(40);
      await page.waitForSelector('#game[data-mode=paused]');
      assert.match(
        await page.locator('#pads [data-side="0"][data-action=guard]').innerText(),
        /踏ん張る/,
      );
      const homeHit = await page.getByRole('button', { name: 'ホーム' }).evaluate((b) => {
        const r = b.getBoundingClientRect();
        return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      assert.equal(homeHit, true);
      await page.screenshot({ path: 'test-results/paused.png' });
      await page.clock.fastForward(4000);
      await pointer(page, 'pointerdown', 21, 0);
      await pointer(page, 'pointerup', 21, 0);
      await pointer(page, 'pointerdown', 22, 1);
      assert.equal(await page.locator('#game').getAttribute('data-mode'), 'paused');
      await pointer(page, 'pointerdown', 23, 0);
      assert.equal(await page.locator('#game').getAttribute('data-mode'), 'battle');
      await pointer(page, 'pointerup', 23, 1); // crosses to the other side before lifting
      await page.clock.runFor(32);
      assert.equal(await page.locator('.paw[data-side="1"]').getAttribute('data-state'), 'guard');
      await pointer(page, 'pointerup', 22, 0);
      await page.clock.fastForward(160);
      assert.equal(await page.locator('#track').getAttribute('aria-valuenow'), '1');
      await page.clock.fastForward(31000);
      await page.clock.fastForward(2400);
      await page.waitForSelector('#game[data-mode=result]');
      assert.match(await page.locator('#status').innerText(), /左前足 1 \/ 右前足 0/);
      await page.screenshot({ path: 'test-results/result.png' });
      await page.getByRole('button', { name: 'もう一戦' }).tap({ force: true });
      await page.waitForSelector('#game[data-mode=intro]');
      await page.clock.fastForward(3100);
      await page.waitForSelector('#game[data-mode=battle]');
      assert.equal(await page.locator('#track').getAttribute('aria-valuenow'), '0');
      await page.clock.fastForward(31000);
      await page.clock.fastForward(2400);
      assert.match(await page.locator('#status').innerText(), /左前足 0 \/ 右前足 0/);
      await page.getByRole('button', { name: 'ホーム' }).tap({ force: true });
      assert.equal(await page.locator('#game').getAttribute('data-mode'), 'home');
    }
    assert.deepEqual(errors, []);
    await page.close();
  }

  const page = await browser.newPage({ viewport: { width: 402, height: 700 }, locale: 'ja-JP' });
  const url = 'http://127.0.0.1:' + serve.address().port + '/marmot_battle/';
  const tie = await browser.newPage({
    viewport: { width: 700, height: 402 },
    locale: 'ja-JP',
    hasTouch: true,
  });
  await tie.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await tie.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await tie.goto(url);
  await tie.locator('#start').tap({ force: true });
  await tie.getByRole('button', { name: '導入を飛ばす' }).tap({ force: true });
  let at = 0;
  // Counter every first-rival push with the facing paw. Each same-contact clash scores zero.
  for (let beat = 750; beat < 30000; beat += 1450) {
    await tie.clock.fastForward(beat - at);
    at = beat;
    await pointer(tie, 'pointerdown', 31, 0, 'push');
    await pointer(tie, 'pointerup', 31, 0, 'push');
  }
  await tie.clock.fastForward(29970 - at);
  await tie.evaluate(() => window.dispatchEvent(new Event('blur')));
  await tie.waitForSelector('#game[data-mode=paused]');
  await tie.clock.fastForward(4500);
  await tie.getByRole('button', { name: '再開', exact: true }).tap({ force: true });
  await tie.clock.fastForward(70);
  await tie.waitForSelector('#game[data-mode=regroup]');
  await tie.evaluate(() => window.dispatchEvent(new Event('blur')));
  await tie.clock.fastForward(2000);
  assert.equal(await tie.locator('#game').getAttribute('data-mode'), 'paused');
  await tie.getByRole('button', { name: '再開', exact: true }).tap({ force: true });
  await tie.clock.fastForward(1350);
  await tie.waitForSelector('#game[data-mode=battle]');
  assert.match(await tie.locator('#time').innerText(), /0:08/);
  assert.equal(await tie.locator('#signal').isVisible(), true);
  assert.equal(await tie.locator('#signal').innerText(), '延長戦');
  await pointer(tie, 'pointerdown', 32, 1, 'push');
  await tie.clock.fastForward(700);
  await tie.clock.fastForward(2200);
  await tie.waitForSelector('#game[data-mode=result]');
  assert.match(await tie.locator('#status').innerText(), /若葉を手に入れた！.*延長で決着/);
  await tie.close();
  let fail = true,
    release,
    requested;
  let pendingRequest = new Promise((r) => {
    requested = r;
  });
  await page.route('**/standard.bin.gz', async (route) => {
    if (fail) return route.abort();
    requested();
    await new Promise((r) => {
      release = r;
    });
    return route.continue();
  });
  await page.goto(url);
  await page.locator('#start').dispatchEvent('click');
  await page.waitForSelector('#game[data-mode=error]');
  fail = false;
  await page.getByRole('button', { name: '再試行' }).dispatchEvent('click');
  await pendingRequest;
  await page.getByRole('button', { name: 'ホーム' }).dispatchEvent('click');
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('#game').getAttribute('data-mode'), 'home');
  await page.unroute('**/standard.bin.gz');
  await page.locator('#start').dispatchEvent('click');
  await page.waitForSelector('#game[data-mode=intro],#game[data-mode=battle]');
  await page.close();
  if (process.env.MEASURE_MOTION) await inspectMotion(browser, url);
});
