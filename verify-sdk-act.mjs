// Browser check for sections 5 (Make it act) and 7 (Script a moment).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const freePort = () => new Promise((resolve) => {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1', () => {
    const port = probe.address().port;
    probe.close(() => resolve(port === 4300 ? freePort() : port));
  });
});

const root = process.cwd();
const shots = path.join(root, '.work', 'sdk-shots');
fs.mkdirSync(shots, { recursive: true });
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (chunk) => { serverLog += chunk; });
server.stderr.on('data', (chunk) => { serverLog += chunk; });

let browser;
let failed = false;
const fail = (message) => { failed = true; console.error(`FAIL ${message}`); };
const ok = (message) => console.log(`ok   ${message}`);

const normalize = (state) => JSON.stringify({
  shape: state.shape,
  face: state.face,
  color: state.color,
  finish: state.finish,
  status: state.status,
  accessories: state.accessories
    .map((item) => ({ id: item.id, color: item.color }))
    .sort((a, b) => a.id.localeCompare(b.id)),
});

try {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 950 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  await page.goto(`${base}/sdk`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(250);

  const state = () => page.evaluate(() => window.__sdkPage.blub.state);
  const store = () => page.evaluate(() => window.__sdkPage.store.get());
  const call = () => page.locator('#stage-call').textContent();
  const code = (id, label = 'JavaScript') => page.evaluate(({ id, label }) => {
    const snippet = [...document.querySelectorAll(`#sdk-${id} .snippet`)].find(
      (item) => item.querySelector('.snippet-head span')?.textContent === label,
    );
    return snippet?.querySelector('.code')?.textContent ?? '';
  }, { id, label });
  const click = (selector) => page.evaluate((selector) => {
    document.querySelector(selector).click();
    return {
      state: window.__sdkPage.blub.state,
      store: window.__sdkPage.store.get(),
      call: document.querySelector('#stage-call').textContent,
    };
  }, selector);
  const agreement = () => page.evaluate(() => {
    const current = window.__sdkPage.store.get();
    const live = window.__sdkPage.blub.state;
    return {
      shape: current.shape === live.shape,
      face: current.face === live.face,
      finish: current.finish === live.finish,
      status: current.status === live.status,
      accessories: JSON.stringify(current.accessories.map((item) => item.id))
        === JSON.stringify(live.accessories.map((item) => item.id)),
    };
  });
  const runSnippet = (snippet) => page.evaluate(async ({ snippet, importUrl }) => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:320px';
    frame.srcdoc = '<!doctype html><html><body><div id="blub"></div></body></html>';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    document.body.append(frame);
    await loaded;
    const source = snippet.split('\n').filter((line) => !line.startsWith('import ')).join('\n');
    const result = await frame.contentWindow.eval(`(async () => {
      const { createBlub } = await import(${JSON.stringify(importUrl)});
      ${source}
      return blub.state;
    })()`);
    frame.remove();
    return result;
  }, { snippet, importUrl: `${base}/dist/index.js` });
  const waitIdle = () => page.waitForFunction(
    () => window.__sdkPage.blub.state.action === null,
    null,
    { timeout: 10000 },
  );
  const waitMoment = (word) => page.waitForFunction(
    (word) => document.querySelector('#sdk-moments .moment-status')?.textContent.startsWith(word),
    word,
    { timeout: 10000 },
  );

  if (await page.locator('#sdk-act').count() !== 1) fail('Make it act is missing');
  if (await page.locator('#sdk-moments').count() !== 1) fail('Script a moment is missing');
  if (!(await page.locator('#sdk-act .code').textContent()).includes("status: 'idle'")) {
    fail('Make it act does not show its status setting');
  }
  if (await page.locator('#sdk-moments .snippet').count() !== 3) fail('Script a moment needs preset, chain and define blocks');
  const momentLayout = await page.evaluate(() => {
    const section = document.querySelector('#sdk-moments');
    const fieldsets = [...section.querySelectorAll('fieldset')];
    const panel = section.querySelector('.moment-panel');
    const editor = section.querySelector('.chain-input');
    const actions = section.querySelector('.moment-actions');
    const status = section.querySelector('.moment-status');
    const children = [...panel.children];
    return {
      fieldsetCount: fieldsets.length,
      legend: fieldsets[0]?.querySelector('legend')?.textContent,
      presetBeforePanel: fieldsets[0]?.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING,
      editorBeforeActions: editor.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING,
      actionsBeforeStatus: actions.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING,
      chain: editor.value,
      fits: editor.scrollHeight <= editor.clientHeight,
      children: children.length,
    };
  });
  if (momentLayout.fieldsetCount !== 1 || momentLayout.legend !== 'Built-in moments') fail('the moments controls are not one presets group');
  if (!momentLayout.presetBeforePanel) fail('the presets are not before the chain editor');
  if (!momentLayout.editorBeforeActions || !momentLayout.actionsBeforeStatus) fail('the moments panel is not editor, actions, status');
  if (!momentLayout.chain.includes('{ "face": "surprised" },')) fail('the default chain is not one beat per line');
  if (momentLayout.chain.split('\n').length !== 5) fail('the default chain does not show all three beats');
  if (!momentLayout.fits) fail('the default chain needs scrolling');
  ok('both sections render with their code blocks');

  // ---------- Make it act ----------
  const statuses = ['thinking', 'listening', 'sleeping', 'alert', 'idle'];
  for (const status of statuses) {
    const result = await click(`#sdk-act [data-control="status"] [data-value="${status}"]`);
    if (result.state.status !== status) fail(`status ${status} did not reach blub.state`);
    if (result.call !== `blub.status('${status}')`) fail(`status ${status} call is ${result.call}`);
    const snippet = await page.locator('#sdk-act .code').textContent();
    if (!snippet.includes(`status: '${status}'`)) fail(`status ${status} did not update the code`);
  }
  ok('every status changes blub.state, the last call and the code');

  await click('#sdk-act [data-control="status"] [data-value="idle"]');
  const interruptOn = await click('#sdk-act [data-control="interrupt"] button');
  if ((await page.locator('#sdk-act [data-control="interrupt"] button').getAttribute('aria-pressed')) !== 'true') {
    fail('the interrupt toggle did not turn on');
  }
  if (!interruptOn.store.interrupt) fail('interrupt did not reach the store');

  const actions = ['wink', 'notify', 'exclaim', 'hatch', 'crystallize', 'celebrate', 'orbit', 'swirl', 'burst', 'comet'];
  for (const action of actions) {
    const result = await click(`#sdk-act [data-control="actions"] [data-value="${action}"]`);
    if (result.state.action !== action) fail(`action ${action} is not playing`);
    if (result.call !== `blub.play('${action}', { interrupt: true })`) {
      fail(`action ${action} call is ${result.call}`);
    }
    const snippet = await page.locator('#sdk-act .code').textContent();
    if (!snippet.includes(`blub.play('${action}', { interrupt: true })`)) {
      fail(`action ${action} did not update the code`);
    }
  }
  await click('#sdk-act [data-control="interrupt"] button');
  if ((await page.locator('#sdk-act [data-control="interrupt"] button').getAttribute('aria-pressed')) !== 'false') {
    fail('the interrupt toggle did not turn off');
  }
  ok('every action plays through call and updates the code, with interrupt on');

  // Queue three actions, watch it drain, then cut in.
  await click('#sdk-act [data-control="status"] [data-value="idle"]');
  await waitIdle();
  const queued = await page.evaluate(() => {
    const button = (action) => document.querySelector(`#sdk-act [data-control="actions"] [data-value="${action}"]`);
    button('wink').click();
    button('celebrate').click();
    button('orbit').click();
    return {
      action: window.__sdkPage.blub.state.action,
      now: document.querySelector('#sdk-act [data-now]').textContent,
      next: document.querySelector('#sdk-act [data-next]').textContent,
      call: document.querySelector('#stage-call').textContent,
    };
  });
  if (queued.action !== 'wink') fail(`the first queued action is ${queued.action}`);
  if (!queued.next.includes('celebrate') || !queued.next.includes('orbit')) {
    fail(`the queue does not show the waiting actions: ${queued.next}`);
  }
  if (queued.call !== "blub.play('orbit')") fail(`the queued last call is ${queued.call}`);
  await page.waitForFunction(
    () => window.__sdkPage.blub.state.action === 'celebrate',
    null,
    { timeout: 10000 },
  );
  const nextText = await page.locator('#sdk-act [data-next]').textContent();
  if (!nextText.includes('orbit') || nextText.includes('celebrate')) fail(`the queue did not advance: ${nextText}`);
  await click('#sdk-act [data-control="interrupt"] button');
  const cut = await click('#sdk-act [data-control="actions"] [data-value="burst"]');
  if (cut.state.action !== 'burst') fail('interrupt did not cut in');
  if (!(await page.locator('#sdk-act [data-next]').textContent()).includes('none')) fail('interrupt left waiting actions');
  ok('three actions queue, the queue advances, and interrupt cuts in');

  // Status is lasting; an action settles back to it.
  await click('#sdk-act [data-control="interrupt"] button');
  await click('#sdk-act [data-control="status"] [data-value="thinking"]');
  await waitIdle();
  await click('#sdk-act [data-control="actions"] [data-value="wink"]');
  await waitIdle();
  const settled = await state();
  if (settled.status !== 'thinking') fail('the status did not last after the action');
  if (settled.action !== null) fail('the action did not settle');
  ok('a status lasts and a played action settles back to it');

  const actState = await state();
  const actSnippet = await code('act');
  const actProbe = normalize(await runSnippet(actSnippet));
  if (actProbe !== normalize(actState)) fail('the act snippet does not reproduce the live state');
  ok('the act snippet runs in a blank document and reproduces the live state');

  // ---------- Script a moment ----------
  const presets = ['newNotification', 'success', 'error', 'greeting', 'thinkingDone'];
  for (const preset of presets) {
    const result = await click(`#sdk-moments [data-control="presets"] [data-value="${preset}"]`);
    const expected = preset === 'greeting'
      ? "blub.run('greeting', {}, { restore: true })"
      : `blub.run('${preset}')`;
    if (result.call !== expected) fail(`preset ${preset} call is ${result.call}`);
    const snippet = await code('moments', 'Preset');
    if (!snippet.includes(expected)) fail(`preset ${preset} did not update the preset code`);
    if (!(await page.locator('#sdk-moments .moment-status').textContent()).startsWith('Running:')) {
      fail(`preset ${preset} did not start a moment`);
    }
    await click('#sdk-moments [data-action="stop"]');
    if ((await call()) !== 'blub.stop()') fail(`stopping after ${preset} is ${await call()}`);
    await waitMoment('Stopped');
    if (await page.evaluate(() => window.__sdkPage.blub.state.action !== null)) fail(`preset ${preset} did not stop`);
  }
  ok('every built-in preset starts through run and stop is reachable');

  // greeting does not restore by default; the page asks it to, so the blub agrees.
  await click('#sdk-moments [data-control="presets"] [data-value="greeting"]');
  await waitMoment('Done');
  if (!(await agreement()).face) fail('greeting left the blub different from the store');
  const presetSnippet = await code('moments', 'Preset');
  if (normalize(await state()) !== normalize(await runSnippet(presetSnippet))) {
    fail('the preset snippet does not match the live state after restoring');
  }
  ok('greeting restores, and the preset snippet matches the live state');

  // Edit and run the chain. It restores, so store and blub agree.
  const chainJson = JSON.stringify([{ face: 'sad' }, { wait: 0.2 }, { play: 'wink' }], null, 2);
  await page.evaluate((chain) => {
    const editor = document.querySelector('#sdk-moments .chain-input');
    editor.value = chain;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }, chainJson);
  const editedChain = await code('moments', 'Chain');
  if (!editedChain.includes(".face('sad')") || !editedChain.includes('.wait(0.2)') || !editedChain.includes(".play('wink')")) {
    fail('editing the chain did not update the chain code');
  }
  if (!(await page.locator('#sdk-moments .field-error').isHidden())) fail('a valid chain shows an error');
  const beforeChain = await agreement();
  const chainRun = await click('#sdk-moments [data-action="run-chain"]');
  if (chainRun.call !== "blub.moment().face('sad').wait(0.2).play('wink').run({ restore: 'all' })") fail(`the chain call is ${chainRun.call}`);
  if (!(await page.locator('#sdk-moments .moment-status').textContent()).startsWith('Running:')) {
    fail('the chain did not start');
  }
  await waitMoment('Done');
  if (normalize(await state()) !== normalize(await runSnippet(editedChain))) {
    fail('the chain snippet does not match the live state after restoring');
  }
  if (!beforeChain.face || !(await agreement()).face) fail('the chain left the blub different from the store');
  ok('the edited moment() chain runs, restores and keeps the page in agreement');

  // Define names the same chain and runs it.
  const defineRun = await click('#sdk-moments [data-action="define-run"]');
  if (defineRun.call !== "blub.run('hello')") fail(`the define run call is ${defineRun.call}`);
  await waitMoment('Done');
  const defineCode = await code('moments', 'Define');
  if (!defineCode.includes("blub.define('hello'") || !defineCode.includes("blub.run('hello')")) {
    fail('the define code block does not name and run the chain');
  }
  if (normalize(await state()) !== normalize(await runSnippet(defineCode))) {
    fail('the define snippet does not match the live state after restoring');
  }
  if (!(await agreement()).face) fail('the defined moment left the blub different from the store');
  ok('define names the chain and blub.run resolves with the page in agreement');

  // Stop while a preset runs.
  await click('#sdk-moments [data-control="presets"] [data-value="thinkingDone"]');
  await page.waitForTimeout(150);
  const stopped = await click('#sdk-moments [data-action="stop"]');
  if (stopped.call !== 'blub.stop()') fail(`the stop call is ${stopped.call}`);
  await waitMoment('Stopped');
  if ((await state()).action !== null) fail('stop left an action running');
  if (!(await agreement()).face) fail('stop left the blub different from the store');
  ok('stop is reachable while a moment runs and restores the blub');

  // Bad chain input is explained, keeps the last good code and does not run.
  const goodChainCode = await code('moments', 'Chain');
  const lastCall = await call();
  await page.evaluate(() => {
    const editor = document.querySelector('#sdk-moments .chain-input');
    editor.value = '[{"nope":1}]';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const chainError = page.locator('#sdk-moments .field-error');
  if (!(await chainError.isVisible())) fail('bad chain JSON shows no message');
  if (!/unknown "nope"/.test(await chainError.textContent())) fail('the bad chain message does not say what is wrong');
  if ((await code('moments', 'Chain')) !== goodChainCode) fail('bad chain input changed the code');
  await click('#sdk-moments [data-action="run-chain"]');
  if ((await call()) !== lastCall) fail('bad chain input still ran a moment');
  await page.evaluate(() => {
    const editor = document.querySelector('#sdk-moments .chain-input');
    editor.value = '[{"face":"sad"},{"wait":0.2},{"play":"wink"}]';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });
  if (await chainError.isVisible()) fail('the chain error did not clear');
  ok('bad chain input is explained and keeps the last good blub and code');

  // ---------- phone ----------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.goto(`${base}/sdk?theme=folio`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.locator('#sdk-act').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  if ((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) > 1) {
    fail('the act section overflows at 390 px');
  }
  await page.locator('#sdk-moments').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  if ((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) > 1) {
    fail('the moments section overflows at 390 px');
  }
  ok('both sections fit 390 px with no horizontal overflow');

  if (errors.length) fail(`browser errors: ${errors.join(' | ')}`);

  // ---------- screenshots ----------
  for (const theme of ['folio', 'terminal']) {
    const shotPage = await context.newPage();
    shotPage.on('pageerror', (error) => errors.push(`pageerror (${theme}): ${error.message}`));
    shotPage.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console (${theme}): ${message.text()}`);
    });
    await shotPage.setViewportSize({ width: 1280, height: 950 });
    await shotPage.goto(`${base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await shotPage.waitForSelector('#blub svg');
    await shotPage.locator('#sdk-act [data-control="status"] [data-value="thinking"]').click();
    await shotPage.evaluate(() => {
      const button = (action) => document.querySelector(`#sdk-act [data-control="actions"] [data-value="${action}"]`);
      button('wink').click();
      button('celebrate').click();
      button('orbit').click();
    });
    await shotPage.evaluate(() => document.getElementById('sdk-act').scrollIntoView({ block: 'start' }));
    await shotPage.waitForTimeout(250);
    await shotPage.screenshot({ path: path.join(shots, `act-${theme}-1280.png`) });

    await shotPage.locator('#sdk-moments').scrollIntoViewIfNeeded();
    await shotPage.waitForTimeout(150);
    await shotPage.locator('#sdk-moments [data-action="run-chain"]').click();
    await shotPage.waitForTimeout(200);
    await shotPage.screenshot({ path: path.join(shots, `moments-${theme}-1280.png`) });

    await shotPage.setViewportSize({ width: 390, height: 844 });
    await shotPage.waitForTimeout(250);
    await shotPage.evaluate(() => {
      document.querySelector('#sdk-moments [data-action="stop"]').click();
      document.querySelector('#sdk-act [data-control="status"] [data-value="idle"]').click();
      document.querySelector('#sdk-act [data-control="status"] [data-value="thinking"]').click();
      const button = (action) => document.querySelector(`#sdk-act [data-control="actions"] [data-value="${action}"]`);
      button('wink').click();
      button('celebrate').click();
      button('orbit').click();
      document.getElementById('sdk-act').scrollIntoView({ block: 'start' });
    });
    await shotPage.waitForTimeout(250);
    await shotPage.screenshot({ path: path.join(shots, `act-${theme}-390.png`) });

    await shotPage.evaluate(() => document.getElementById('sdk-moments').scrollIntoView({ block: 'start' }));
    await shotPage.waitForTimeout(250);
    await shotPage.screenshot({ path: path.join(shots, `moments-${theme}-390.png`) });
    if (await shotPage.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) {
      fail(`${theme} overflows at 390 px`);
    }
    await shotPage.close();
  }
  ok('saved act and moments screenshots at 1280 and 390 in folio and terminal');

  if (errors.length) fail(`browser errors: ${errors.join(' | ')}`);
  if (failed) {
    console.error(serverLog.slice(0, 2000));
    process.exitCode = 1;
  } else {
    console.log('\nsections 5 and 7 check passed');
  }
} catch (error) {
  console.error(error);
  console.error(serverLog.slice(0, 2000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  const exited = new Promise((resolve) => server.once('exit', resolve));
  server.kill();
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
}
