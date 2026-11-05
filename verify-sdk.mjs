// Browser check for the SDK page: registry, one blub, live code, last call, nav.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const root = process.cwd();
const baseUrl = (port) => `http://127.0.0.1:${port}`;
const shots = path.join(root, '.work', 'sdk-shots');
fs.mkdirSync(shots, { recursive: true });

const registryPath = path.join(root, 'studio', 'sdk', 'sections', 'index.js');
const probePath = path.join(root, 'studio', 'sdk', 'sections', '__probe.js');
const originalRegistry = fs.readFileSync(registryPath, 'utf8');
const sectionCount = (text) => {
  const match = text.match(/export const SECTIONS = \[([\s\S]*?)\];/);
  return match ? match[1].split(',').map((name) => name.trim()).filter(Boolean).length : 0;
};
const baseSectionCount = sectionCount(originalRegistry);
let probePrepared = false;

const freePort = () => new Promise((resolve) => {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1', () => {
    const port = probe.address().port;
    probe.close(() => resolve(port === 4300 ? freePort() : port));
  });
});

function buildStudio() {
  const result = spawnSync(process.execPath, ['scripts/build-studio.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`studio build failed:\n${result.stdout}\n${result.stderr}`);
  }
}

const PROBE_SOURCE = `import { composeSnippet } from '../codegen.js';

// Throwaway section: one file plus one registry line, nothing else.
export const probe = {
  id: 'probe',
  short: 'Probe',
  title: 'Throwaway section',
  lede: 'Only present in the test.',
  defaults: { probeClay: 1, probeFlat: false },
  create: (state) => ({ clay: state.probeClay }),
  apply: (state) => ({
    method: 'set',
    args: [{ clay: state.probeClay, finish: state.probeFlat ? 'flat' : 'clay' }],
  }),
  controls: () => [
    {
      id: 'probe-clay',
      type: 'range',
      legend: 'Clay',
      min: 0,
      max: 2,
      step: 0.1,
      format: (value) => value.toFixed(1),
      value: (state) => state.probeClay,
      patch: (value) => ({ probeClay: value }),
    },
    {
      id: 'probe-flat',
      type: 'toggle',
      legend: 'Flat',
      label: 'Flat',
      value: (state) => state.probeFlat,
      patch: (value) => ({ probeFlat: value }),
    },
    {
      id: 'probe-play',
      type: 'action',
      legend: 'Play',
      options: [
        { value: 'wink', label: 'Wink' },
        { value: 'celebrate', label: 'Celebrate' },
      ],
      run: (action, { call }) => {
        const result = call({ method: 'play', args: [action] });
        window.__probePlay = result;
        return result;
      },
    },
  ],
  snippet: (state, context) =>
    composeSnippet({
      ...context,
      calls: [{ method: 'set', args: [{ finish: state.probeFlat ? 'flat' : 'clay' }], keys: ['probeFlat'] }],
    }),
};
`;
function prepareProbe() {
  const registry = /export const SECTIONS = \[([\s\S]*?)\];/;
  if (!registry.test(originalRegistry)) throw new Error('cannot find the section registry array');
  fs.writeFileSync(probePath, PROBE_SOURCE);
  fs.writeFileSync(
    registryPath,
    originalRegistry.replace(registry, (all, body) => `export const SECTIONS = [${body.trimEnd()}, (await import('./__probe.js')).probe];`),
  );
  probePrepared = true;
}

function restoreProbe() {
  if (!probePrepared) return;
  fs.writeFileSync(registryPath, originalRegistry);
  fs.rmSync(probePath, { force: true });
  probePrepared = false;
}

async function startServer() {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode != null) throw new Error(`server exited early:\n${log}`);
    try {
      const response = await fetch(`${baseUrl(port)}/api/health`);
      if (response.ok) return { child, port, base: baseUrl(port), log: () => log };
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill();
  throw new Error(`server did not start:\n${log}`);
}

async function stopServer(server) {
  if (!server) return;
  const exited = new Promise((resolve) => server.child.once('exit', resolve));
  server.child.kill();
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
}

let browser;
let server;
let failed = false;
const fail = (message) => { failed = true; console.error(`FAIL ${message}`); };
const ok = (message) => console.log(`ok   ${message}`);

const normalize = (state) => JSON.stringify({
  shape: state.shape,
  face: state.face,
  color: state.color,
  finish: state.finish,
  accessories: state.accessories
    .map((item) => ({ id: item.id, color: item.color }))
    .sort((a, b) => a.id.localeCompare(b.id)),
});

try {
  // ---------- a throwaway section: one file plus one registry line ----------
  prepareProbe();
  buildStudio();
  server = await startServer();
  browser = await chromium.launch({ args: ['--disable-gpu'] });

  const probeErrors = [];
  const probeContext = await browser.newContext({
    viewport: { width: 1280, height: 950 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const probePage = await probeContext.newPage();
  probePage.on('pageerror', (error) => probeErrors.push(`pageerror: ${error.message}`));
  probePage.on('console', (message) => {
    if (message.type() === 'error') probeErrors.push(`console: ${message.text()}`);
  });
  await probePage.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await probePage.waitForSelector('#blub svg');

  if (await probePage.locator('.sdk-section').count() !== baseSectionCount + 1) fail('the throwaway section did not render');
  if (await probePage.locator('#sdk-nav a').count() !== baseSectionCount + 1) fail('the throwaway section did not join the navigation');
  if (!(await probePage.locator('#sdk-probe .code').textContent()).includes('clay: 1')) {
    fail('the throwaway section did not generate its own code');
  }

  // Range: every input event drives state, code and the last call.
  const range = probePage.locator('#sdk-probe [data-control="probe-clay"] input[type="range"]');
  if ((await range.getAttribute('min')) !== '0' || (await range.getAttribute('max')) !== '2') {
    fail('the range control did not keep its min/max');
  }
  const rangeValue = () => probePage.locator('#sdk-probe [data-control="probe-clay"] output').textContent();
  const drag = (value) => probePage.evaluate((value) => {
    const input = document.querySelector('#sdk-probe [data-control="probe-clay"] input[type="range"]');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      store: window.__sdkPage.store.get().probeClay,
      call: document.querySelector('#stage-call').textContent,
      code: document.querySelector('#sdk-probe .code').textContent,
      readout: document.querySelector('#sdk-probe [data-control="probe-clay"] output').textContent,
    };
  }, value);
  let rangeState = await drag('0.4');
  if (rangeState.store !== 0.4) fail('the first range input did not reach the store');
  if (!rangeState.code.includes('clay: 0.4')) fail('the first range input did not update the code');
  if (rangeState.readout !== '0.4') fail(`the range readout is ${rangeState.readout}`);
  rangeState = await drag('1.2');
  if (rangeState.store !== 1.2) fail('the second range input did not reach the store');
  if (!rangeState.code.includes('clay: 1.2')) fail('the second range input did not update the code');
  if (!rangeState.call.includes('clay: 1.2')) fail('the second range input did not update the last call');

  await range.focus();
  const beforeArrow = Number(await range.inputValue());
  await probePage.keyboard.press('ArrowRight');
  const afterArrow = Number(await range.inputValue());
  const arrowStore = await probePage.evaluate(() => window.__sdkPage.store.get().probeClay);
  if (!(afterArrow > beforeArrow)) fail('ArrowRight did not move the range');
  if (Math.abs(arrowStore - afterArrow) > 1e-9) fail('the keyboard range move did not reach the store');

  // Toggle: a real boolean and aria-pressed.
  const toggle = probePage.locator('#sdk-probe [data-control="probe-flat"] button');
  if ((await toggle.getAttribute('aria-pressed')) !== 'false') fail('the toggle did not start off');
  await toggle.click();
  if (!(await probePage.evaluate(() => window.__sdkPage.store.get().probeFlat))) fail('the toggle did not set the store');
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') fail('the toggle did not report aria-pressed');
  if (!(await probePage.locator('#sdk-probe .code').textContent()).includes("finish: 'flat'")) {
    fail('the toggle did not update the code');
  }
  if (!(await probePage.locator('#stage-call').textContent()).includes("finish: 'flat'")) {
    fail('the toggle did not update the last call');
  }
  await toggle.click();
  if (await probePage.evaluate(() => window.__sdkPage.store.get().probeFlat)) fail('the toggle did not go back off');
  if ((await toggle.getAttribute('aria-pressed')) !== 'false') fail('the toggle stayed pressed');

  // Action: a real play, the SDK result and no held pressed state.
  const action = await probePage.evaluate(async () => {
    const button = document.querySelector('#sdk-probe [data-control="probe-play"] [data-value="wink"]');
    button.click();
    const promise = window.__probePlay;
    const call = document.querySelector('#stage-call').textContent;
    const pressed = [...document.querySelectorAll('#sdk-probe [data-control="probe-play"] button')]
      .some((item) => item.hasAttribute('aria-pressed'));
    const result = await promise;
    return { call, pressed, isPromise: typeof promise?.then === 'function', result };
  });
  if (!action.isPromise) fail('the action did not return the play promise');
  if (action.result?.status !== 'completed') fail(`the action resolved with ${JSON.stringify(action.result)}`);
  if (action.call !== "blub.play('wink')") fail(`the action last call is ${action.call}`);
  if (action.pressed) fail('an action button held a pressed state');

  // The new controls add no sideways overflow at 390 px.
  await probePage.setViewportSize({ width: 390, height: 844 });
  await probePage.waitForTimeout(300);
  const probeOverflow = await probePage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (probeOverflow > 1) fail(`new controls overflow at 390 px: ${probeOverflow}px`);
  const spills = await probePage.evaluate(() => [...document.querySelectorAll('#sdk-probe input[type="range"], #sdk-probe .seg-btn')]
    .some((item) => item.getBoundingClientRect().right > innerWidth + 1));
  if (spills) fail('a new probe control spills out at 390 px');
  if (probeErrors.length) fail(`throwaway section errors: ${probeErrors.join(' | ')}`);
  ok('a throwaway section works with one new file and one registry line');

  await probeContext.close();
  await stopServer(server);
  server = null;
  restoreProbe();
  buildStudio();

  // ---------- the shipped page ----------
  server = await startServer();
  const errors = [];
  const context = await browser.newContext({
    viewport: { width: 1280, height: 950 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  const watch = (target, label = '') => {
    target.on('pageerror', (error) => errors.push(`pageerror${label}: ${error.message}`));
    target.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console${label}: ${message.text()}`);
    });
  };
  watch(page);
  await page.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(250);

  const state = () => page.evaluate(() => window.__sdkPage.blub.state);
  const code = (id) => page.locator(`#sdk-${id} .code`).textContent();
  const snippetCode = (id, label) => page.evaluate(({ id, label }) => {
    const snippet = [...document.querySelectorAll(`#sdk-${id} .snippet`)].find(
      (item) => item.querySelector('.snippet-head span')?.textContent === label,
    );
    return snippet?.querySelector('.code')?.textContent ?? '';
  }, { id, label });
  const click = (selector) => page.evaluate((selector) => {
    document.querySelector(selector).click();
    return {
      call: document.querySelector('#stage-call').textContent,
      state: window.__sdkPage.blub.state,
      code: document.querySelector('#sdk-mount .code').textContent,
    };
  }, selector);
  const probeState = (snippet) => page.evaluate(async (source) => {
    const { createBlub } = await import('/dist/index.js');
    const id = `sdk-probe-${Math.random().toString(36).slice(2)}`;
    const host = document.createElement('div');
    host.id = id;
    document.body.append(host);
    try {
      const body = source
        .split('\n')
        .filter((line) => !line.startsWith('import '))
        .join('\n')
        .replace("'#blub'", `'#${id}'`);
      const run = new Function('createBlub', `${body}\nreturn blub;`);
      const probe = run(createBlub);
      const snapshot = probe.state;
      probe.destroy();
      return {
        shape: snapshot.shape,
        face: snapshot.face,
        color: snapshot.color,
        finish: snapshot.finish,
        accessories: snapshot.accessories.map((item) => ({ id: item.id, color: item.color })),
      };
    } finally {
      host.remove();
    }
  }, snippet);

  const body = await page.locator('body').innerText();
  if (/Interactive playground coming next/i.test(body)) fail('the old "coming next" tag is still on the page');
  if (await page.locator('#blub svg').count() !== 1) fail('expected exactly one live blub');
  if (await page.locator('.sdk-section').count() !== baseSectionCount) fail('section count does not match the registry');
  if (await page.locator('#sdk-nav a').count() !== baseSectionCount) fail('navigation is not built from the registry');
  if ((await page.locator('#sdk-nav a[aria-current="location"]').getAttribute('data-nav')) !== 'hero') {
    fail('the current section is not marked in the navigation');
  }
  if ((await page.locator('#stage-call').textContent()) !== "createBlub('#blub')") {
    fail('the stage does not start at createBlub(\'#blub\')');
  }
  const heroText = await page.locator('#sdk-hero').innerText();
  if (!/follows the cursor/i.test(heroText)) fail('the hero no longer says the blub follows the cursor');
  if (!(await page.locator('#sdk-hero .snippet').nth(1).innerText()).includes('<div id="blub"></div>')) {
    fail('the hero has no HTML snippet');
  }
  if ((await page.locator('#sdk-nav a[data-nav="dress"]').getAttribute('href')) !== '#sdk-dress') {
    fail('navigation links are not real section links');
  }
  ok('one live blub, registry navigation, last-call line and hero copy');

  // Your blub: note hidden until a Studio-unfriendly change, payoff order,
  // and the page's one primary Copy.
  if (await page.locator('#sdk-yours .yours-note').isVisible()) fail('the Studio note shows on an untouched page');
  const yoursOrder = await page.evaluate(() => {
    const section = document.querySelector('#sdk-yours');
    const summary = section.querySelector('[data-summary]');
    const snippets = section.querySelector('.snippets');
    const closing = section.querySelector('.yours-studio');
    const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return {
      summaryBeforeSnippet: follows(summary, snippets),
      snippetBeforeClosing: follows(snippets, closing),
      link: Boolean(closing.querySelector('a[href]')),
      start: Boolean(closing.querySelector('[data-action="start-over"]')),
    };
  });
  if (!yoursOrder.summaryBeforeSnippet) fail('the Your blub summary is not before the snippet');
  if (!yoursOrder.snippetBeforeClosing) fail('the Your blub closing row is not after the snippet');
  if (!yoursOrder.link || !yoursOrder.start) fail('the Your blub closing row is missing a link or Start over');
  const copyLook = await page.evaluate(() => {
    const yours = getComputedStyle(document.querySelector('#sdk-yours .copy'));
    const other = getComputedStyle(document.querySelector('#sdk-mount .copy'));
    return { yours: yours.backgroundColor, other: other.backgroundColor };
  });
  if (copyLook.yours === copyLook.other) fail('the Your blub Copy is not the primary button');
  if (!(await page.locator('#sdk-act .code').textContent()).includes("await blub.play('wink');")) {
    fail('Make it act does not show a default play call');
  }
  ok('Your blub has the payoff order and primary Copy; the act code starts with a play call');

  const noJsContext = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 950 } });
  const noJsPage = await noJsContext.newPage();
  await noJsPage.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  const noJsText = await noJsPage.locator('.sdk-noscript').innerText();
  if (!noJsText.includes('npm install blubbles') || !noJsText.includes("createBlub('#blub')")) {
    fail('the noscript block does not carry the install command and first snippet');
  }
  await noJsContext.close();
  ok('without JavaScript the page still shows the install command and first snippet');

  // The hero's HTML and JavaScript run in a document holding nothing else.
  const heroHTML = await snippetCode('hero', 'HTML');
  const heroJS = await snippetCode('hero', 'JavaScript');
  const blank = await page.evaluate(async ({ html, js, importUrl }) => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:320px';
    frame.srcdoc = `<!doctype html><html><body>${html}</body></html>`;
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    document.body.append(frame);
    await loaded;
    const source = js.split('\n').filter((line) => !line.startsWith('import ')).join('\n');
    const result = await frame.contentWindow.eval(`(async () => {
      const { createBlub } = await import(${JSON.stringify(importUrl)});
      ${source}
      return {
        children: document.body.children.length,
        svg: document.querySelectorAll('#blub svg').length,
        state: blub.state,
      };
    })()`);
    frame.remove();
    return result;
  }, { html: heroHTML, js: heroJS, importUrl: `${server.base}/dist/index.js` });
  if (blank.children !== 1 || blank.svg !== 1) fail('the hero snippet does not mount a blub in a blank document');
  if (!blank.state || blank.state.shape !== 'circle' || blank.state.face !== 'happy') {
    fail('the hero snippet did not produce a default blub in a blank document');
  }
  ok('hero HTML + JavaScript run in a blank document and mount a blub');

  // Generated code for the default state runs and matches the live blub.
  let live = await state();
  for (const [id, expected] of [['mount', live], ['dress', live]]) {
    if (normalize(await probeState(await code(id))) !== normalize(expected)) {
      fail(`${id} code for the default state does not reproduce the live blub`);
    }
  }
  ok('default mount and dress snippets run against createBlub and match the live state');

  // Controls change state and code in one tick, and the stage records the call.
  const shape = await click('#sdk-mount [data-control="shape"] [data-value="cloud"]');
  if (shape.state.shape !== 'cloud') fail('shape did not reach blub.state');
  if (!shape.code.includes("shape: 'cloud'")) fail('shape did not update the mount code');
  if (shape.call !== "blub.set({ shape: 'cloud' })") fail(`last call after shape is ${shape.call}`);
  if (await page.locator('#sdk-mount .tok.is-fresh').count() === 0) fail('the changed shape token was not tinted');

  const face = await click('#sdk-mount [data-control="face"] [data-value="attentive"]');
  if (face.state.face !== 'attentive') fail('face did not reach blub.state');
  if (!face.code.includes("face: 'attentive'")) fail('face did not update the mount code');

  const colour = await click('#sdk-mount [data-control="color"] [data-value="red"]');
  if (colour.state.color === shape.state.color) fail('colour did not reach blub.state');
  if (!colour.code.includes("color: 'red'")) fail('colour did not update the mount code');
  if (colour.call !== "blub.set({ color: 'red' }, { duration: 0.4 })") fail(`last call after colour is ${colour.call}`);

  const finish = await click('#sdk-mount [data-control="finish"] [data-value="flat"]');
  if (finish.state.finish !== 'flat') fail('finish did not reach blub.state');
  if (!finish.code.includes("finish: 'flat'")) fail('finish did not update the mount code');
  if (!finish.call.startsWith('blub.set({')) fail('the stage did not record the finish call');
  ok('shape, face, colour and finish change state, code and the last call in one tick');

  const afterMount = normalize(finish.state);
  if (normalize(await probeState(finish.code)) !== afterMount) fail('mount code for the changed state is not true');
  if (normalize(await probeState(await code('dress'))) !== afterMount) fail('dress code does not carry section 1 state');
  ok('both snippets for the changed state reproduce the live blub');
  if ((await state()).shape !== 'cloud') fail('the shape did not persist while reading on');

  // Accessories: one per slot, each with its own colour, and the recorded call.
  const hat = await click('#sdk-dress [data-control="head"] [data-value="hat"]');
  if (!hat.state.accessories.some((item) => item.id === 'hat')) fail('the hat did not reach blub.state');
  if (!(await code('dress')).includes("'hat'")) fail('the hat did not update the dress code');
  if (hat.call !== "blub.set({ accessories: ['hat'] })") fail(`last call after the hat is ${hat.call}`);

  const hatColour = await click('#sdk-dress [data-control="hat-color"] [data-value="red"]');
  if (!hatColour.state.accessories.find((item) => item.id === 'hat')?.color) fail('the hat colour did not reach blub.state');
  const tie = await click('#sdk-dress [data-control="neck"] [data-value="tie"]');
  if (!tie.state.accessories.some((item) => item.id === 'tie')) fail('the tie did not reach blub.state');
  if (tie.call !== "blub.set({ accessories: [{ id: 'hat', color: 'red' }, 'tie'] })") {
    fail(`last call after the tie is ${tie.call}`);
  }
  const bowtie = await click('#sdk-dress [data-control="neck"] [data-value="bowtie"]');
  if (bowtie.state.accessories.some((item) => item.id === 'tie')) fail('tie and bow tie are both worn in one slot');
  if (!bowtie.state.accessories.some((item) => item.id === 'bowtie')) fail('the bow tie did not replace the tie');
  ok('accessories change state, code and the last call, keeping one item per slot');

  const dressed = await state();
  if (normalize(await probeState(await code('mount'))) !== normalize(dressed)) fail('mount code with accessories is not true');
  if (normalize(await probeState(await code('dress'))) !== normalize(dressed)) fail('dress code with accessories is not true');
  ok('generated code for a dressed blub reproduces the live state');

  // Copy puts the shown code on the clipboard.
  const shown = await code('mount');
  await page.locator('#sdk-mount [data-copy]').click();
  if ((await page.evaluate(() => navigator.clipboard.readText())) !== shown) {
    fail('Copy did not write the shown code to the clipboard');
  }
  ok('Copy writes the shown mount code to the clipboard');

  // Invalid hex: a message, no state or code change, no console error.
  const beforeInvalid = { state: normalize(await state()), code: await code('mount') };
  const hex = page.locator('#sdk-mount [data-control="color"] input');
  await hex.fill('#12zz45');
  const message = page.locator('#sdk-mount [data-control="color"] .field-error');
  if (!(await message.isVisible())) fail('an invalid hex shows no message');
  if (!/6 hex digits/.test(await message.textContent())) fail('the invalid-hex message does not say what is wrong');
  if (normalize(await state()) !== beforeInvalid.state) fail('an invalid hex changed the blub');
  if ((await code('mount')) !== beforeInvalid.code) fail('an invalid hex changed the code');
  await click('#sdk-mount [data-control="color"] [data-value="blue"]');
  if (await message.isVisible()) fail('the invalid-hex message did not clear');
  ok('an invalid hex explains itself and keeps the last good blub and code');

  // Deep links at both widths: the heading clears the dock.
  await page.goto(`${server.base}/sdk#sdk-dress`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(400);
  let heading = await page.locator('#sdk-dress h2').boundingBox();
  if (!heading || heading.y < 0 || heading.y + heading.height > 950) fail('the dress heading is not fully visible at 1280 px');
  if ((await page.evaluate(() => scrollY)) === 0) fail('the deep link did not scroll at 1280 px');
  if ((await page.locator('#sdk-nav a[aria-current="location"]').getAttribute('data-nav')) !== 'dress') {
    fail('the deep-linked section is not marked current');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server.base}/sdk#sdk-dress`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(400);
  const dockBox = await page.locator('.sdk-stage').boundingBox();
  heading = await page.locator('#sdk-dress h2').boundingBox();
  if (!heading || heading.y < dockBox.y + dockBox.height - 1 || heading.y + heading.height > 844) {
    fail('the dress heading is hidden under the dock at 390 px');
  }
  if (!(await page.locator('#dock-section').isVisible())) fail('the dock label is missing at 390 px');
  ok('/sdk#sdk-dress lands with its heading fully visible at 1280 px and 390 px');

  // Keyboard jump list at 390 px.
  await page.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.locator('#dock-section').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  if (!(await page.locator('#sdk-jump').evaluate((el) => el.matches(':popover-open')))) fail('Enter does not open the jump list');
  if ((await page.evaluate(() => document.activeElement?.closest('[data-nav]')?.dataset.nav)) !== 'hero') {
    fail('the jump list does not focus its first link');
  }
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  if ((await page.evaluate(() => document.activeElement?.closest('[data-nav]')?.dataset.nav)) !== 'dress') {
    fail('Tab does not reach the dress link in the jump list');
  }
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  if ((await page.evaluate(() => location.hash)) !== '#sdk-dress') fail('the jump list link did not navigate');
  if (await page.locator('#sdk-jump').evaluate((el) => el.matches(':popover-open'))) fail('the jump list stayed open after choosing');
  const jumpHeading = await page.locator('#sdk-dress h2').boundingBox();
  if (!jumpHeading || jumpHeading.y < dockBox.y + dockBox.height - 1) fail('the keyboard jump landed under the dock');
  ok('the phone jump list opens, tabs and navigates by keyboard');

  // The twelve real sections must fit the stage column on 1280x720 in every theme.
  if (baseSectionCount !== 12) fail(`expected 12 registered sections, found ${baseSectionCount}`);
  for (const theme of ['folio', 'terminal', 'sorbet']) {
    const navPage = await context.newPage();
    watch(navPage, ` (${theme})`);
    await navPage.setViewportSize({ width: 1280, height: 720 });
    await navPage.goto(`${server.base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await navPage.waitForSelector('#blub svg');
    await navPage.evaluate(() => scrollTo(0, 0));
    await navPage.waitForTimeout(250);
    const fit = await navPage.evaluate(() => {
      const list = document.querySelector('#sdk-nav .nav-list');
      const inner = document.querySelector('.stage-inner').getBoundingClientRect();
      const nav = document.querySelector('#sdk-nav').getBoundingClientRect();
      const blub = document.querySelector('#blub').getBoundingClientRect();
      return {
        count: list.children.length,
        innerTop: inner.top,
        innerBottom: inner.bottom,
        navBottom: nav.bottom,
        blubTop: blub.top,
        blubBottom: blub.bottom,
        height: innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        width: innerWidth,
      };
    });
    if (fit.count !== 12) fail(`${theme}: the nav did not hold 12 items`);
    if (fit.innerTop < -1 || fit.innerBottom > fit.height + 1) fail(`${theme}: the stage and 12-link nav do not fit 720 px`);
    if (fit.navBottom > fit.height + 1) fail(`${theme}: the 12-link nav runs past 720 px`);
    if (fit.blubTop < 0 || fit.blubBottom > fit.height) fail(`${theme}: the blub is not visible beside the nav`);
    if (fit.scrollWidth > fit.width + 1) fail(`${theme}: the page overflows horizontally`);
    await navPage.close();
  }
  ok('12 navigation links fit the stage column at 1280x720 in all three themes');

  // ---------- the stage panel follows the theme, and its text stays readable ----------
  const srgbToLinear = (channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const relativeLuminance = ([r, g, b]) =>
    0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  const contrastRatio = (foreground, background) => {
    const first = relativeLuminance(foreground);
    const second = relativeLuminance(background);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  };
  const oklabLightness = ([r, g, b]) => {
    const lr = srgbToLinear(r);
    const lg = srgbToLinear(g);
    const lb = srgbToLinear(b);
    const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
    const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
    const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
    return 0.2104542553 * Math.cbrt(l) + 0.793617785 * Math.cbrt(m) - 0.0040720468 * Math.cbrt(s);
  };
  // Resolve whatever getComputedStyle returns (oklch included) to sRGB through canvas.
  const resolveCssColours = (target, values) => target.evaluate((values) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return values.map((value) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#010203';
      ctx.fillStyle = value;
      if (ctx.fillStyle === '#010203') return null;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a];
    });
  }, values);
  const stageTargets = [
    { selector: '.stage-label', name: 'stage label' },
    { selector: '#stage-call', name: 'stage call' },
    { selector: '#sdk-nav .nav-list a', name: 'nav link' },
    { selector: '#sdk-nav .nav-no', name: 'nav number' },
    { selector: '#sdk-nav .nav-list a[aria-current="location"]', name: 'current nav item' },
  ];
  for (const theme of ['folio', 'terminal', 'sorbet']) {
    const stagePage = await context.newPage();
    watch(stagePage, ` (stage ${theme})`);
    await stagePage.setViewportSize({ width: 1280, height: 950 });
    await stagePage.goto(`${server.base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await stagePage.waitForSelector('#blub svg');
    await stagePage.evaluate(() => scrollTo(0, 0));
    await stagePage.waitForTimeout(300);
    const targets = await stagePage.evaluate((specs) => {
      const panel = document.querySelector('.stage-inner');
      if (!panel) throw new Error('no .stage-inner');
      const box = panel.getBoundingClientRect();
      return specs.flatMap(({ selector, name }) => [...document.querySelectorAll(selector)].map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          name,
          color: getComputedStyle(element).color,
          rect: { left: rect.left - box.left, top: rect.top - box.top, width: rect.width, height: rect.height },
        };
      }));
    }, stageTargets);
    await stagePage.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'stage-text-off';
      style.textContent = '.stage-inner * { color: transparent !important; } .stage-inner .live-dot { visibility: hidden !important; }';
      document.head.append(style);
    });
    await stagePage.waitForTimeout(80);
    const stagePng = await stagePage.locator('.stage-inner').screenshot();
    await stagePage.evaluate(() => document.getElementById('stage-text-off')?.remove());
    const measured = await stagePage.evaluate(async ({ dataUrl, targets }) => {
      const panel = document.querySelector('.stage-inner');
      const box = panel.getBoundingClientRect();
      const image = await new Promise((resolve, reject) => {
        const picture = new Image();
        picture.onload = () => resolve(picture);
        picture.onerror = reject;
        picture.src = dataUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const pixel = (x, y) => {
        const data = ctx.getImageData(
          Math.min(canvas.width - 1, Math.max(0, Math.round(x))),
          Math.min(canvas.height - 1, Math.max(0, Math.round(y))),
          1,
          1,
        ).data;
        return [data[0], data[1], data[2]];
      };
      const median = (samples) => {
        const channel = (index) => samples.map((sample) => sample[index]).sort((a, b) => a - b);
        const middle = Math.floor(samples.length / 2);
        return [channel(0)[middle], channel(1)[middle], channel(2)[middle]];
      };
      const scaleX = canvas.width / box.width;
      const scaleY = canvas.height / box.height;
      const sampleBackground = (rect) => {
        const insetX = Math.min(6, rect.width * 0.25);
        const insetY = Math.min(3, rect.height * 0.25);
        const samples = [];
        for (let column = 0; column < 5; column++) {
          for (let row = 0; row < 3; row++) {
            samples.push(pixel(
              (rect.left + insetX + ((rect.width - insetX * 2) * column) / 4) * scaleX,
              (rect.top + insetY + ((rect.height - insetY * 2) * row) / 2) * scaleY,
            ));
          }
        }
        return median(samples);
      };
      const panelSamples = [];
      for (let column = 1; column <= 11; column++) {
        for (let row = 1; row <= 21; row++) {
          const fx = column / 12;
          const fy = row / 22;
          if (document.elementFromPoint(box.left + fx * box.width, box.top + fy * box.height) === panel) {
            panelSamples.push(pixel(fx * canvas.width, fy * canvas.height));
          }
        }
      }
      // The padding is always bare panel, whatever sits inside it.
      for (const [fx, fy] of [[0.02, 0.5], [0.98, 0.5], [0.5, 0.02], [0.5, 0.98]]) {
        panelSamples.push(pixel(fx * canvas.width, fy * canvas.height));
      }
      return {
        items: targets.map((target) => ({ ...target, background: sampleBackground(target.rect) })),
        panelSamples,
      };
    }, { dataUrl: `data:image/png;base64,${stagePng.toString('base64')}`, targets });

    if (measured.panelSamples.length === 0) fail(`${theme}: could not sample the stage panel background`);
    const panelLightness = Math.max(...measured.panelSamples.map(oklabLightness));
    if (theme === 'terminal' && panelLightness >= 0.35) {
      fail(`terminal: the stage panel is not dark (lightness ${(panelLightness * 100).toFixed(1)}%)`);
    }
    const resolved = await resolveCssColours(stagePage, measured.items.map((item) => item.color));
    measured.items.forEach((item, index) => {
      const colour = resolved[index];
      if (!colour) {
        fail(`${theme}: could not resolve the colour of the ${item.name}`);
        return;
      }
      const ratio = contrastRatio(colour, item.background);
      if (ratio < 4.5) fail(`${theme}: the ${item.name} has ${ratio.toFixed(2)}:1 against the stage panel`);
    });

    const firstLink = stagePage.locator('#sdk-nav .nav-list a').first();
    await firstLink.hover();
    await stagePage.waitForTimeout(200);
    const hovered = await stagePage.evaluate(() => {
      const link = document.querySelector('#sdk-nav .nav-list a');
      const style = getComputedStyle(link);
      return { color: style.color, background: style.backgroundColor };
    });
    const [hoverColour, hoverBackground] = await resolveCssColours(stagePage, [hovered.color, hovered.background]);
    if (!hoverColour || !hoverBackground) {
      fail(`${theme}: could not resolve the nav hover colours`);
    } else {
      const ratio = contrastRatio(hoverColour, hoverBackground);
      if (ratio < 4.5) fail(`${theme}: the nav hover has ${ratio.toFixed(2)}:1`);
    }
    await stagePage.close();
  }
  ok('the stage panel is dark in terminal and every panel text state clears 4.5:1 in all three themes');

  // 390 px: no overflow, compact dock, blub and control visible together.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (overflow > 1) fail(`horizontal overflow at 390 px: ${overflow}px`);
  await page.locator('#sdk-dress [data-control="lip"] [data-value="mustache"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  const stageBox = await page.locator('.sdk-stage').boundingBox();
  const controlBox = await page.locator('#sdk-dress [data-control="lip"]').boundingBox();
  if (stageBox.height > 160) fail(`the stage is ${stageBox.height}px tall at 390 px, not a compact strip`);
  if (stageBox.y > 1) fail(`the stage did not dock at the top at 390 px (y=${stageBox.y})`);
  if (!(controlBox.y >= stageBox.y + stageBox.height - 1 && controlBox.y + controlBox.height <= 844)) {
    fail('the blub and the active control are not visible together at 390 px');
  }
  if (await page.locator('#blub svg').count() !== 1) fail('the blub was duplicated at 390 px');
  ok('390 px: no overflow, compact dock, blub and active control stay together');

  // The phone dock and jump list read on their own strips in every theme.
  for (const theme of ['folio', 'terminal', 'sorbet']) {
    const phonePage = await context.newPage();
    watch(phonePage, ` (phone ${theme})`);
    await phonePage.setViewportSize({ width: 390, height: 844 });
    await phonePage.goto(`${server.base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await phonePage.waitForSelector('#blub svg');
    await phonePage.waitForTimeout(250);
    const dock = await phonePage.evaluate(() => {
      const button = document.querySelector('#dock-section');
      const stage = document.querySelector('.sdk-stage');
      return {
        visible: button.offsetWidth > 0,
        color: getComputedStyle(button).color,
        background: getComputedStyle(stage).backgroundColor,
      };
    });
    if (!dock.visible) fail(`${theme}: the phone dock is not visible`);
    const [dockColour, dockBackground] = await resolveCssColours(phonePage, [dock.color, dock.background]);
    if (!dockColour || !dockBackground) {
      fail(`${theme}: could not resolve the phone dock colours`);
    } else if (contrastRatio(dockColour, dockBackground) < 4.5) {
      fail(`${theme}: the phone dock text has ${contrastRatio(dockColour, dockBackground).toFixed(2)}:1`);
    }
    await phonePage.locator('#dock-section').focus();
    await phonePage.keyboard.press('Enter');
    await phonePage.waitForTimeout(150);
    const jump = await phonePage.evaluate(() => {
      const list = document.querySelector('#sdk-jump');
      const links = [...list.querySelectorAll('.nav-list a')];
      const current = list.querySelector('.nav-list a[aria-current="location"]');
      const style = (element) => ({
        color: getComputedStyle(element).color,
        background: getComputedStyle(element).backgroundColor,
      });
      return {
        open: list.matches(':popover-open'),
        list: getComputedStyle(list).backgroundColor,
        link: style(links[1] ?? links[0]),
        current: current ? style(current) : null,
      };
    });
    if (!jump.open) fail(`${theme}: the phone jump list did not open`);
    const [listBackground, linkColour, currentColour, currentBackground] = await resolveCssColours(phonePage, [
      jump.list,
      jump.link.color,
      jump.current?.color ?? jump.link.color,
      jump.current?.background ?? jump.list,
    ]);
    if (!listBackground || !linkColour) {
      fail(`${theme}: could not resolve the phone jump list colours`);
    } else if (contrastRatio(linkColour, listBackground) < 4.5) {
      fail(`${theme}: a phone jump list link has ${contrastRatio(linkColour, listBackground).toFixed(2)}:1`);
    }
    if (!currentColour || !currentBackground) {
      fail(`${theme}: could not resolve the current phone jump list item`);
    } else if (contrastRatio(currentColour, currentBackground) < 4.5) {
      fail(`${theme}: the current phone jump list item has ${contrastRatio(currentColour, currentBackground).toFixed(2)}:1`);
    }
    await phonePage.close();
  }
  ok('the phone dock and jump list text clears 4.5:1 in all three themes');

  // ---------- walkthrough: every section, then Your blub ----------
  const walkPage = await context.newPage();
  watch(walkPage, ' (walkthrough)');
  await walkPage.setViewportSize({ width: 1280, height: 950 });
  await walkPage.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await walkPage.waitForSelector('#blub svg');
  await walkPage.waitForTimeout(300);
  const walkClick = (selector) => walkPage.evaluate((selector) => {
    document.querySelector(selector).click();
  }, selector);
  const walkRange = (selector, value) => walkPage.evaluate(({ selector, value }) => {
    const input = document.querySelector(selector);
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, { selector, value });
  const walkState = () => walkPage.evaluate(() => window.__sdkPage.blub.state);
  const walkStore = () => walkPage.evaluate(() => window.__sdkPage.store.get());
  const walkCode = (id, label = 'JavaScript') => walkPage.evaluate(({ id, label }) => {
    const snippet = [...document.querySelectorAll(`#sdk-${id} .snippet`)].find(
      (item) => item.querySelector('.snippet-head span')?.textContent === label,
    );
    return snippet?.querySelector('.code')?.textContent ?? '';
  }, { id, label });
  const runWalkSnippet = (source) => walkPage.evaluate(async ({ source, importUrl }) => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:320px';
    frame.srcdoc = '<!doctype html><html><body><div id="blub"></div></body></html>';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    document.body.append(frame);
    await loaded;
    const body = source.split('\n').filter((line) => !line.startsWith('import ')).join('\n');
    try {
      return await frame.contentWindow.eval(`(async () => {
        const { createBlub } = await import(${JSON.stringify(importUrl)});
        ${body}
        return blub.state;
      })()`);
    } finally {
      frame.remove();
    }
  }, { source, importUrl: `${server.base}/dist/index.js` });

  // A colour change is one blub.set, not two from Mount and Smooth.
  const colourCalls = await walkPage.evaluate(() => {
    const blub = window.__sdkPage.blub;
    window.__walkSets = [];
    const original = blub.set;
    blub.set = function (...args) {
      window.__walkSets.push(args);
      return original.apply(this, args);
    };
    document.querySelector('#sdk-mount [data-control="color"] [data-value="red"]').click();
    return { calls: window.__walkSets, duration: window.__sdkPage.store.get().duration };
  });
  if (colourCalls.calls.length !== 1) fail(`a colour change made ${colourCalls.calls.length} blub.set calls`);
  if (colourCalls.calls[0]?.[1]?.duration !== colourCalls.duration) {
    fail('the colour change did not use the chosen duration');
  }

  // 1 Mount it
  await walkClick('#sdk-mount [data-control="shape"] [data-value="cloud"]');
  await walkClick('#sdk-mount [data-control="face"] [data-value="attentive"]');
  // 2 Dress it
  await walkClick('#sdk-dress [data-control="head"] [data-value="hat"]');
  await walkClick('#sdk-dress [data-control="neck"] [data-value="tie"]');
  // 3 Shape the light
  await walkRange('#sdk-light [data-control="clay-highlight"] input[type="range"]', 1.4);
  if (!(await walkPage.locator('#sdk-yours .yours-note').isVisible())) {
    fail('the Studio note did not appear after changing clay');
  }
  await walkClick('#sdk-light [data-control="eye"] [data-value="red"]');
  await walkClick('#sdk-light [data-control="paper"] [data-value="cream"]');
  // 4 Change it smoothly
  await walkRange('#sdk-smooth [data-control="duration"] input[type="range"]', 0.8);
  await walkClick('#sdk-smooth [data-control="change"] [data-value="pink"]');
  // 5 Make it act
  await walkClick('#sdk-act [data-control="status"] [data-value="thinking"]');
  await walkClick('#sdk-act [data-control="actions"] [data-value="wink"]');
  await walkPage.waitForFunction(() => window.__sdkPage.blub.state.action === null, null, { timeout: 10000 });
  // 6 Make it look
  await walkClick('#sdk-look [data-control="follow"] [data-value="off"]');
  await walkClick('#sdk-look [data-control="follow"] [data-value="on"]');
  await walkRange('#sdk-look [data-control="radius"] input[type="range"]', 240);
  // 7 Script a moment
  await walkClick('#sdk-moments [data-control="presets"] [data-value="success"]');
  await walkPage.waitForFunction(
    () => document.querySelector('#sdk-moments .moment-status')?.textContent.startsWith('Done'),
    null,
    { timeout: 12000 },
  );
  await walkPage.evaluate(() => {
    const editor = document.querySelector('#sdk-moments .chain-input');
    editor.value = '[{"face":"angry"},{"wait":0.2}]';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // 8 Drive it from anywhere
  await walkPage.evaluate(() => {
    const box = document.querySelector('#sdk-command-json');
    box.value = JSON.stringify({ type: 'set', face: 'shy' });
    box.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#sdk-drive .json-send').click();
  });
  await walkPage.waitForTimeout(250);
  // 9 Own the clock
  await walkClick('#sdk-clock [data-control="clock"] button');
  if (!(await walkStore()).clockPaused) fail('the clock did not pause');
  await walkClick('#sdk-clock [data-control="clock"] button');
  if ((await walkStore()).clockPaused) fail('the clock did not resume');
  // 10 Listen and clean up saw the walk
  if (await walkPage.locator('#sdk-listen .event-row').count() === 0) {
    fail('the listen section saw none of the walkthrough');
  }

  if (!(await walkCode('mount')).includes("shape: 'cloud'")) fail('the walkthrough did not change Mount it');
  if (!(await walkCode('dress')).includes("'hat'")) fail('the walkthrough did not change Dress it');
  const lightWalk = await walkCode('light');
  if (!lightWalk.includes('highlight: 1.4') || !lightWalk.includes("eye: 'red'") || !lightWalk.includes("paper: 'cream'")) {
    fail('the walkthrough did not change Shape the light');
  }
  const smoothWalk = await walkCode('smooth');
  if (!smoothWalk.includes('duration: 0.8') || !smoothWalk.includes("color: 'pink'")) {
    fail('the walkthrough did not change Change it smoothly');
  }
  if (!(await walkCode('act')).includes("status: 'thinking'")) fail('the walkthrough did not change Make it act');
  if (!(await walkCode('look')).includes('radius: 240')) fail('the walkthrough did not change Make it look');
  if (!(await walkCode('drive')).includes("face: 'shy'")) fail('the walkthrough did not change Drive it from anywhere');
  if (!(await walkCode('clock')).includes('render') && !(await walkCode('clock')).includes('clock')) {
    fail('the walkthrough did not change Own the clock');
  }
  ok('the walkthrough changes every section in order');

  // Your blub: the accumulated setup, with no one-shot calls.
  const walkYours = await walkCode('yours');
  for (const method of ['play', 'lookAt', 'moment', 'run', 'send', 'pause', 'render', 'tick', 'resume', 'stop', 'on', 'define']) {
    if (new RegExp(`blub\\.${method}\\(`).test(walkYours)) fail(`Your blub contains the one-shot call blub.${method}()`);
  }
  for (const fragment of ["shape: 'cloud'", "face: 'shy'", "color: 'pink'", "eye: 'red'", "paper: 'cream'", "status: 'thinking'", 'highlight: 1.4', 'duration: 0.8', "blub.follow('pointer', { radius: 240 })"]) {
    if (!walkYours.includes(fragment)) fail(`Your blub is missing ${fragment}`);
  }
  const walkLive = await walkState();
  if (normalize(await runWalkSnippet(walkYours)) !== normalize(walkLive)) {
    fail('the Your blub snippet does not reproduce the live state');
  }
  const summaryText = await walkPage.locator('#sdk-yours [data-summary]').textContent();
  if (!/Cloud body/.test(summaryText) || !/Shy face/.test(summaryText) || !/hat \+ tie/.test(summaryText)) {
    fail(`the Your blub summary is ${summaryText}`);
  }
  ok('the Your blub snippet reproduces the live state and holds no one-shot calls');

  // Studio link, live query, Start over.
  const studioHref = await walkPage.locator('#sdk-yours a.btn').getAttribute('href');
  const studioUrl = new URL(studioHref, server.base);
  for (const [key, value] of [
    ['shape', 'cloud'], ['face', 'shy'], ['color', 'pink'], ['wear', 'hat,tie'],
  ]) {
    if (studioUrl.searchParams.get(key) !== value) fail(`Open in Studio has ${key}=${studioUrl.searchParams.get(key)}`);
  }
  const walkQuery = new URLSearchParams(await walkPage.evaluate(() => location.search));
  for (const [key, value] of [
    ['shape', 'cloud'], ['face', 'shy'], ['color', 'pink'], ['wear', 'hat,tie'],
  ]) {
    if (walkQuery.get(key) !== value) fail(`the page query has ${key}=${walkQuery.get(key)}`);
  }
  // Start over also stops a live action and restores custom editors.
  await walkClick('#sdk-act [data-control="actions"] [data-value="wink"]');
  await walkClick('#sdk-yours [data-action="start-over"]');
  await walkPage.waitForTimeout(600);
  if ((await walkState()).action !== null) fail('Start over left an action running');
  const resetStore = await walkStore();
  for (const [key, value] of [
    ['shape', 'circle'], ['face', 'happy'], ['color', 'blue'], ['finish', 'clay'],
    ['status', 'idle'], ['eye', 'auto'], ['paper', 'auto'], ['duration', 0.4], ['radius', 0],
    ['clockPaused', false],
  ]) {
    if (resetStore[key] !== value) fail(`Start over left ${key}=${JSON.stringify(resetStore[key])}`);
  }
  if (resetStore.accessories.length !== 0) fail('Start over left accessories');
  if (!resetStore.follow) fail('Start over turned follow off');
  if (resetStore.smoothFrom !== null || resetStore.smoothTo !== null) fail('Start over left a colour move');
  if (resetStore.lastAction !== null) fail('Start over left a last action');
  if ((await walkPage.locator('#sdk-yours [data-summary]').textContent()) !== 'Nothing changed yet.') {
    fail('Start over did not return the empty summary');
  }
  if (await walkPage.locator('#sdk-yours .yours-note').isVisible()) fail('Start over left the Studio note visible');
  if ((await walkPage.evaluate(() => location.search)) !== '') fail('Start over left a query string');
  const resetChain = await walkPage.locator('#sdk-moments .chain-input').inputValue();
  if (!resetChain.includes('"surprised"')) fail('Start over left the moment chain edited');
  const resetDrive = await walkPage.locator('#sdk-drive .json-input').inputValue();
  if (!resetDrive.includes('"type": "play"')) fail('Start over left the command box edited');
  if (await walkPage.locator('#sdk-listen .event-row').count() !== 0) fail('Start over left the event log full');
  if ((await walkPage.locator('#sdk-moments .moment-status').textContent()) !== 'Idle') fail('Start over left the moment status');
  ok('Open in Studio, the live query and Start over agree with the page');

  // A Studio-style query loads, keeps its hash, and an invalid one falls back.
  await walkPage.setViewportSize({ width: 390, height: 844 });
  await walkPage.goto(`${server.base}/sdk?shape=cloud&face=shy&color=red&finish=flat&wear=hat,tie&tones=hat:00ff00#sdk-dress`, { waitUntil: 'load' });
  await walkPage.waitForSelector('#blub svg');
  await walkPage.waitForTimeout(500);
  const loadedStore = await walkStore();
  if (loadedStore.shape !== 'cloud' || loadedStore.face !== 'shy' || loadedStore.color !== 'red' || loadedStore.finish !== 'flat') {
    fail('the Studio query did not load its blub');
  }
  if (loadedStore.accessories.map((item) => item.id).join(',') !== 'hat,tie') fail('the Studio query lost its wear list');
  if (!loadedStore.accessories.find((item) => item.id === 'hat')?.color) fail('the Studio query lost the hat colour');
  if ((await walkPage.evaluate(() => location.hash)) !== '#sdk-dress') fail('the query load lost the hash');
  if ((await walkPage.evaluate(() => new URLSearchParams(location.search).get('tones'))) !== 'hat:00ff00') {
    fail('the query did not keep the accessory colour');
  }
  const queryDock = await walkPage.locator('.sdk-stage').boundingBox();
  const queryHeading = await walkPage.locator('#sdk-dress h2').boundingBox();
  if (!queryHeading || queryHeading.y < queryDock.y + queryDock.height - 1) fail('the query deep link landed under the dock');
  await walkClick('#sdk-mount [data-control="shape"] [data-value="pebble"]');
  await walkPage.waitForTimeout(150);
  if ((await walkPage.evaluate(() => location.hash)) !== '#sdk-dress') fail('a query update dropped the hash');
  if ((await walkPage.evaluate(() => new URLSearchParams(location.search).get('shape'))) !== 'pebble') {
    fail('a query update did not keep the new shape');
  }
  await walkPage.goto(`${server.base}/sdk?shape=nope&face=nope&color=nope&finish=nope&wear=nope&tones=nope:zz`, { waitUntil: 'load' });
  await walkPage.waitForSelector('#blub svg');
  await walkPage.waitForTimeout(300);
  if (await walkPage.locator('#blub svg').count() !== 1) fail('an invalid query left no blub');
  ok('a Studio-style query loads, keeps the hash, and an invalid query falls back');

  // A paused clock keeps running when the reader jumps away and changes something.
  await walkPage.setViewportSize({ width: 1280, height: 950 });
  await walkPage.goto(`${server.base}/sdk#sdk-clock`, { waitUntil: 'load' });
  await walkPage.waitForSelector('#blub svg');
  await walkPage.waitForTimeout(400);
  await walkClick('#sdk-clock [data-control="clock"] button');
  if (!(await walkStore()).clockPaused) fail('the clock did not pause from the nav');
  await walkPage.locator('#sdk-nav a[data-nav="mount"]').click();
  await walkPage.waitForTimeout(300);
  if ((await walkStore()).clockPaused) fail('the clock stayed paused after jumping away');
  const beforeTime = await walkPage.evaluate(() => window.__sdkPage.blub.time);
  await walkClick('#sdk-mount [data-control="shape"] [data-value="cloud"]');
  await walkPage.waitForTimeout(300);
  if (!(await walkPage.evaluate(() => window.__sdkPage.blub.time > 0))) fail('the blub time did not move');
  if ((await walkPage.evaluate(() => window.__sdkPage.blub.time)) <= beforeTime) fail('the blub stayed frozen after changing another section');
  ok('jumping away from a paused clock resumes the blub');

  // No horizontal overflow anywhere at 390 px.
  await walkPage.setViewportSize({ width: 390, height: 844 });
  await walkPage.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await walkPage.waitForSelector('#blub svg');
  for (const id of ['hero', 'mount', 'dress', 'light', 'smooth', 'act', 'look', 'moments', 'drive', 'clock', 'listen', 'yours']) {
    await walkPage.locator(`#sdk-${id}`).scrollIntoViewIfNeeded();
    await walkPage.waitForTimeout(80);
    const spill = await walkPage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (spill > 1) fail(`${id} overflows at 390 px by ${spill}px`);
  }
  ok('every section fits 390 px without horizontal overflow');

  // Full-page screenshots at both widths in all three themes.
  for (const theme of ['folio', 'terminal', 'sorbet']) {
    const fullPage = await context.newPage();
    watch(fullPage, ` (full ${theme})`);
    await fullPage.setViewportSize({ width: 1280, height: 950 });
    await fullPage.goto(`${server.base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await fullPage.waitForSelector('#blub svg');
    await fullPage.waitForTimeout(300);
    await fullPage.screenshot({ path: path.join(shots, `page-${theme}-1280.png`), fullPage: true });
    await fullPage.setViewportSize({ width: 390, height: 844 });
    await fullPage.waitForTimeout(300);
    await fullPage.screenshot({ path: path.join(shots, `page-${theme}-390.png`), fullPage: true });
    await fullPage.close();
  }
  ok('saved full-page screenshots in all three themes at 1280 and 390');

  // ---------- screenshots ----------
  const topPage = await context.newPage();
  watch(topPage, ' (shots)');
  await topPage.setViewportSize({ width: 1280, height: 950 });
  await topPage.goto(`${server.base}/sdk?theme=folio`, { waitUntil: 'load' });
  await topPage.waitForSelector('#blub svg');
  await topPage.evaluate(() => scrollTo(0, 0));
  await topPage.waitForTimeout(300);
  await topPage.screenshot({ path: path.join(shots, 'top-1280.png') });

  await topPage.setViewportSize({ width: 1280, height: 800 });
  await topPage.locator('#sdk-dress [data-control="head"] [data-value="hat"]').click();
  await topPage.locator('#sdk-dress [data-control="neck"] [data-value="tie"]').click();
  await topPage.evaluate(() => document.getElementById('sdk-dress').scrollIntoView({ block: 'start' }));
  await topPage.waitForTimeout(350);
  await topPage.screenshot({ path: path.join(shots, 'dress-1280.png') });

  await topPage.setViewportSize({ width: 390, height: 844 });
  await topPage.waitForTimeout(250);
  await topPage.evaluate(() => document.getElementById('sdk-dress').scrollIntoView({ block: 'start' }));
  await topPage.waitForTimeout(350);
  await topPage.screenshot({ path: path.join(shots, 'dress-390.png') });
  await topPage.close();
  ok('saved top-1280, dress-1280 and dress-390 screenshots');

  for (const theme of ['folio', 'terminal', 'sorbet']) {
    const shotPage = await context.newPage();
    watch(shotPage, ` (${theme})`);
    await shotPage.setViewportSize({ width: 1280, height: 950 });
    await shotPage.goto(`${server.base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await shotPage.waitForSelector('#blub svg');
    await shotPage.locator('#sdk-mount [data-control="shape"] [data-value="cloud"]').click();
    await shotPage.locator('#sdk-mount [data-control="face"] [data-value="attentive"]').click();
    await shotPage.locator('#sdk-mount [data-control="color"] [data-value="red"]').click();
    await shotPage.locator('#sdk-dress [data-control="head"] [data-value="hat"]').click();
    await shotPage.locator('#sdk-dress [data-control="neck"] [data-value="tie"]').click();
    await shotPage.evaluate(() => document.getElementById('sdk-mount').scrollIntoView({ block: 'start' }));
    await shotPage.waitForTimeout(300);
    await shotPage.screenshot({ path: path.join(shots, `${theme}-1280.png`) });

    await shotPage.setViewportSize({ width: 390, height: 844 });
    await shotPage.waitForTimeout(250);
    await shotPage.evaluate(() => document.getElementById('sdk-dress').scrollIntoView({ block: 'start' }));
    await shotPage.waitForTimeout(350);
    await shotPage.screenshot({ path: path.join(shots, `${theme}-390.png`) });
    if (await shotPage.evaluate(() => document.documentElement.scrollWidth > innerWidth)) {
      fail(`${theme} overflows horizontally at 390 px`);
    }
    await shotPage.close();
  }
  ok('saved the six theme screenshots');

  // The stage panel itself, all themes, plus the phone dock and a black body on terminal.
  for (const theme of ['folio', 'terminal', 'sorbet']) {
    const stagePage = await context.newPage();
    watch(stagePage, ` (stage shot ${theme})`);
    await stagePage.setViewportSize({ width: 1280, height: 950 });
    await stagePage.goto(`${server.base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await stagePage.waitForSelector('#blub svg');
    await stagePage.waitForTimeout(300);
    await stagePage.locator('.stage-inner').screenshot({ path: path.join(shots, `stage-${theme}-1280.png`) });
    if (theme === 'terminal') {
      await stagePage.locator('#sdk-mount [data-control="color"] [data-value="ink"]').click();
      await stagePage.locator('#sdk-mount [data-control="finish"] [data-value="flat"]').click();
      await stagePage.waitForTimeout(650);
      await stagePage.locator('.stage-inner').screenshot({ path: path.join(shots, 'stage-terminal-black-1280.png') });
      await stagePage.setViewportSize({ width: 390, height: 844 });
      await stagePage.waitForTimeout(350);
      await stagePage.locator('.sdk-stage').screenshot({ path: path.join(shots, 'stage-terminal-390.png') });
    }
    await stagePage.close();
  }
  ok('saved the stage panel screenshots');

  // ---------- /api still works on page.js ----------
  const apiPage = await context.newPage();
  const apiErrors = [];
  apiPage.on('pageerror', (error) => apiErrors.push(error.message));
  await apiPage.goto(`${server.base}/api`, { waitUntil: 'load' });
  await apiPage.waitForSelector('#art svg');
  if (await apiPage.locator('#art svg').count() !== 1) fail('/api lost its blub');
  if (apiErrors.length) fail(`/api errors: ${apiErrors.join(' | ')}`);
  await apiPage.close();
  ok('/api still renders and page.js still mounts its blub');

  if (errors.length) fail(`browser errors: ${errors.join(' | ')}`);
  if (failed) {
    console.error(server.log().slice(0, 2000));
    process.exitCode = 1;
  } else {
    console.log('\nsdk check passed');
  }
} catch (error) {
  console.error(error);
  if (server) console.error(server.log().slice(0, 2000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await stopServer(server);
  if (probePrepared) {
    try {
      restoreProbe();
      buildStudio();
    } catch (error) {
      console.error('could not restore the throwaway section:', error);
      process.exitCode = 1;
    }
  }
}
