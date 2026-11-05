// Browser check for the SDK page's look, drive and listen sections.
// Run `npm run build` first, then `node verify-sdk-drive.mjs`.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { COLORS } from './dist/index.js';

const root = process.cwd();
const baseUrl = (port) => `http://127.0.0.1:${port}`;
const shots = path.join(root, '.work', 'sdk-shots');
fs.mkdirSync(shots, { recursive: true });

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

function watch(target, label = '') {
  const errors = [];
  target.on('pageerror', (error) => errors.push(`pageerror${label}: ${error.message}`));
  target.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console${label}: ${message.text()}`);
  });
  return errors;
}

const readPage = (page) => page.evaluate(() => ({
  state: window.__sdkPage.blub.state,
  store: window.__sdkPage.store.get(),
  call: document.querySelector('#stage-call').textContent,
  lookCode: document.querySelector('#sdk-look .code')?.textContent ?? '',
  driveCode: [...document.querySelectorAll('#sdk-drive .code')].map((el) => el.textContent),
  listenCode: [...document.querySelectorAll('#sdk-listen .code')].map((el) => el.textContent),
  log: [...document.querySelectorAll('#sdk-listen .event-row')].map((el) => ({
    name: el.querySelector('.event-name')?.textContent ?? '',
    detail: el.querySelector('.event-detail')?.textContent ?? '',
  })),
}));

// Execute one generated snippet in a blank document holding only the mount point.
async function runSnippet(page, source, importUrl) {
  return page.evaluate(async ({ source, importUrl }) => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:340px;height:340px';
    frame.srcdoc = '<!doctype html><html><body><div id="blub" style="width:320px;height:320px"></div></body></html>';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    document.body.append(frame);
    await loaded;
    try {
      const body = source
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('import '))
        .join('\n');
      return await frame.contentWindow.eval(`(async () => {
        const { createBlub, commandSchema } = await import(${JSON.stringify(importUrl)});
        ${body}
        const state = {
          shape: blub.state.shape,
          face: blub.state.face,
          color: blub.state.color,
          finish: blub.state.finish,
          accessories: blub.state.accessories.map((item) => ({ id: item.id, color: item.color })),
          status: blub.state.status,
        };
        const svg = document.querySelectorAll('#blub svg').length;
        blub.destroy();
        return { state, svg };
      })()`);
    } catch (error) {
      return { error: String((error && error.message) || error) };
    } finally {
      frame.remove();
    }
  }, { source, importUrl });
}

const clickControl = (page, selector) => page.locator(selector).click();

try {
  buildStudio();
  if (!fs.existsSync(path.join(root, 'dist', 'index.js'))) {
    throw new Error('dist/index.js is missing; run npm run build first');
  }
  server = await startServer();
  browser = await chromium.launch({ args: ['--disable-gpu'] });

  // ---------- one desktop page for the functional checks ----------
  const context = await browser.newContext({ viewport: { width: 1280, height: 950 } });
  const page = await context.newPage();
  const errors = watch(page);
  await page.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(350);

  if (await page.locator('.sdk-section').count() !== 12) fail('expected twelve sections in the merged page');
  if (await page.locator('#sdk-nav a').count() !== 12) fail('navigation is not built from the registry');
  if (await page.locator('#blub svg').count() !== 1) fail('expected exactly one live blub');
  let data = await readPage(page);
  if (data.call !== "createBlub('#blub')") fail(`the stage does not start at createBlub('#blub'): ${data.call}`);
  ok('one live blub, twelve sections and the createBlub last-call line');

  // ---------- section 6: make it look ----------
  if (data.store.follow !== true) fail('look: follow should start on for a fine pointer');
  if (data.store.radius !== 0) fail('look: the radius should start at anywhere');
  if ((await page.locator('#sdk-look [data-control="follow"] [data-value="on"]').getAttribute('aria-pressed')) !== 'true') {
    fail('look: the follow control does not show On at load');
  }
  if (!data.lookCode.includes("blub.follow('pointer')")) fail('look: the default code has no follow call');
  if ((await page.locator('#sdk-look [data-control="radius"] output').textContent()) !== 'Anywhere') {
    fail('look: the default radius readout is not Anywhere');
  }
  ok('look starts following the pointer with the radius at anywhere');

  // Follow only enters once the pointer is known; move it over the blub so
  // turning follow off has a live target to leave.
  const initialBlub = await page.locator('#blub svg').boundingBox();
  await page.mouse.move(initialBlub.x + initialBlub.width / 2, initialBlub.y + initialBlub.height / 2);
  await page.waitForTimeout(180);

  await page.evaluate(() => {
    window.__lookLeaves = 0;
    window.__lookOffLeave = window.__sdkPage.blub.on('follow:leave', () => { window.__lookLeaves += 1; });
  });
  await clickControl(page, '#sdk-look [data-control="follow"] [data-value="off"]');
  await page.waitForTimeout(80);
  data = await readPage(page);
  if (data.store.follow !== false) fail('look: turning follow off did not reach the store');
  if ((await page.locator('#sdk-look [data-control="follow"] [data-value="off"]').getAttribute('aria-pressed')) !== 'true') {
    fail('look: the follow control does not show Off');
  }
  if (!data.lookCode.includes('blub.follow(null)')) fail('look: follow off did not change the code');
  if (data.call !== 'blub.follow(null)') fail(`look: the last call after follow off is ${data.call}`);
  if ((await page.evaluate(() => window.__lookLeaves)) < 1) fail('look: follow off did not leave the pointer target');
  if (await page.locator('#sdk-look [data-control="radius"]').count() !== 0) {
    fail('look: the radius control stayed visible while follow was off');
  }
  await page.evaluate(() => window.__lookOffLeave());
  ok('follow off reaches the blub, the code and the last call');

  await clickControl(page, '#sdk-look [data-control="follow"] [data-value="on"]');
  await page.waitForTimeout(80);
  data = await readPage(page);
  if (data.store.follow !== true) fail('look: turning follow on did not reach the store');
  if (!data.lookCode.includes("blub.follow('pointer')")) fail('look: follow on did not change the code');
  if (data.call !== "blub.follow('pointer')") fail(`look: the last call after follow on is ${data.call}`);
  ok('follow on reaches the blub, the code and the last call');

  // The radius has to reach the live follow gate: far away is outside, the
  // blub itself is inside.
  await page.mouse.move(10, 10);
  await page.waitForTimeout(120);
  await page.evaluate(() => {
    window.__lookEnters = 0;
    window.__lookOffEnter = window.__sdkPage.blub.on('follow:enter', () => { window.__lookEnters += 1; });
  });
  await page.evaluate(() => {
    const input = document.querySelector('#sdk-look [data-control="radius"] input');
    input.value = '240';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(150);
  data = await readPage(page);
  if (await page.locator('#sdk-look .tok.is-fresh').count() === 0) {
    fail('look: the changed radius token was not tinted');
  }
  if (data.store.radius !== 240) fail('look: the radius did not reach the store');
  if (!data.lookCode.includes("blub.follow('pointer', { radius: 240 })")) {
    fail('look: the radius did not change the code');
  }
  if (data.call !== "blub.follow('pointer', { radius: 240 })") {
    fail(`look: the last call after the radius is ${data.call}`);
  }
  if ((await page.locator('#sdk-look [data-control="radius"] output').textContent()) !== '240px') {
    fail('look: the radius readout is not 240px');
  }
  if ((await page.evaluate(() => window.__lookEnters)) !== 0) {
    fail('look: the far pointer entered a 240px radius');
  }
  const blubBox = await page.locator('#blub svg').boundingBox();
  await page.mouse.move(blubBox.x + blubBox.width / 2, blubBox.y + blubBox.height / 2);
  await page.waitForTimeout(220);
  if ((await page.evaluate(() => window.__lookEnters)) < 1) {
    fail('look: the pointer inside the radius did not enter');
  }
  await page.evaluate(() => window.__lookOffEnter());
  ok('the radius reaches the live follow gate');

  // A click on the blub takes over from follow and holds a look.
  await page.evaluate(() => {
    const blub = window.__sdkPage.blub;
    window.__lookCalls = [];
    window.__originalLookAt = blub.lookAt;
    blub.lookAt = function (...args) {
      window.__lookCalls.push(args);
      return window.__originalLookAt.apply(this, args);
    };
  });
  const clickX = blubBox.x + blubBox.width * 0.3;
  const clickY = blubBox.y + blubBox.height * 0.3;
  await page.mouse.click(clickX, clickY);
  await page.waitForTimeout(100);
  data = await readPage(page);
  if (data.store.follow !== false) fail('look: a stage click did not stop follow');
  if (!data.store.look || typeof data.store.look.x !== 'number') fail('look: a stage click did not hold a look');
  if (!data.lookCode.includes('blub.follow(null)')) fail('look: a stage click did not stop follow in the code');
  if (!data.lookCode.includes('blub.lookAt({')) fail('look: a stage click did not add lookAt to the code');
  if (!data.call.startsWith('blub.lookAt({')) fail(`look: the last call after a stage click is ${data.call}`);
  const lookCalls = await page.evaluate(() => window.__lookCalls);
  if (lookCalls.length < 1) fail('look: a stage click did not call blub.lookAt on the live blub');
  if (lookCalls[0][0].x !== data.store.look.x || lookCalls[0][0].y !== data.store.look.y) {
    fail('look: the live lookAt point and the stored point differ');
  }
  if (await page.locator('#sdk-look [data-control="look-back"]').count() !== 1) {
    fail('look: Look back did not appear while a look was held');
  }
  if (await page.locator('#sdk-look .tok.is-fresh').count() === 0) {
    fail('look: the lookAt token was not tinted');
  }
  await page.evaluate(() => { window.__sdkPage.blub.lookAt = window.__originalLookAt; });
  ok('clicking the blub stops follow, holds a look and updates the code');

  await clickControl(page, '#sdk-look [data-control="look-back"] button');
  await page.waitForTimeout(80);
  data = await readPage(page);
  if (data.store.look !== null) fail('look: Look back did not clear the held look');
  if (!data.lookCode.includes('blub.lookAt(null)')) fail('look: Look back did not change the code');
  if (data.call !== 'blub.lookAt(null)') fail(`look: the last call after Look back is ${data.call}`);
  if (await page.locator('#sdk-look [data-control="look-back"]').count() !== 0) {
    fail('look: Look back stayed visible with no held look');
  }
  ok('Look back calls lookAt(null) and updates the code');

  let snippet = await runSnippet(page, data.lookCode, `${server.base}/dist/index.js`);
  if (snippet.error) fail(`look: the generated snippet threw: ${snippet.error}`);
  else {
    if (snippet.svg !== 1) fail('look: the generated snippet did not mount a blub');
    if (normalize(snippet.state) !== normalize(data.state)) {
      fail('look: the generated snippet does not reproduce the live state');
    }
  }
  ok('the look snippet runs in a blank document and matches the live state');

  // ---------- section 8: drive it from anywhere ----------
  data = await readPage(page);
  if (data.driveCode[0].includes('blub.send(')) {
    fail('drive: the live code shows a send before one was made');
  }
  if (!data.driveCode[1].includes('commandSchema') || !data.driveCode[1].includes('parameters: commandSchema')) {
    fail('drive: the tool definition does not use commandSchema');
  }
  const initialBox = await page.locator('#sdk-drive .json-input').inputValue();
  if (!initialBox.includes('"type": "play"')) fail('drive: the JSON box did not start with an example');

  const beforeLoad = await readPage(page);
  await page.locator('#sdk-drive .json-example').nth(1).click();
  const loadedBox = await page.locator('#sdk-drive .json-input').inputValue();
  if (!loadedBox.includes('"color": "pink"')) fail('drive: the example did not load into the box');
  if ((await readPage(page)).state.color !== beforeLoad.state.color) fail('drive: loading an example sent it');
  ok('the JSON box loads example commands without sending them');

  await clickControl(page, '#sdk-drive .json-send');
  await page.waitForTimeout(120);
  data = await readPage(page);
  if (data.state.face !== 'excited') fail('drive: a set command did not change the face');
  if (data.state.color !== COLORS.pink) fail(`drive: the colour is ${data.state.color}, not ${COLORS.pink}`);
  if (data.store.face !== 'excited' || data.store.color !== 'pink') {
    fail('drive: a set command did not move the store');
  }
  const pressedFace = await page.locator('#sdk-mount [data-control="face"] [aria-pressed="true"]').getAttribute('data-value');
  const pressedColour = await page.locator('#sdk-mount [data-control="color"] [aria-pressed="true"]').getAttribute('data-value');
  if (pressedFace !== 'excited') fail(`drive: the face control shows ${pressedFace}`);
  if (pressedColour !== 'pink') fail(`drive: the colour control shows ${pressedColour}`);
  const mountCode = await page.locator('#sdk-mount .code').first().textContent();
  if (!mountCode.includes("face: 'excited'") || !mountCode.includes("color: 'pink'")) {
    fail('drive: the mount code did not follow the sent set');
  }
  const dressCode = await page.locator('#sdk-dress .code').first().textContent();
  if (!dressCode.includes("face: 'excited'") || !dressCode.includes("color: 'pink'")) {
    fail('drive: the dress code did not follow the sent set');
  }
  if (!data.driveCode[0].includes("blub.send({ type: 'set', color: 'pink', face: 'excited' })")) {
    fail('drive: the live code does not show the sent set');
  }
  if (data.call !== "blub.send({ type: 'set', color: 'pink', face: 'excited' })") {
    fail(`drive: the last call after a set is ${data.call}`);
  }
  if (await page.locator('#sdk-drive .tok.is-fresh').count() === 0) {
    fail('drive: the sent command was not tinted');
  }
  ok('a sent set moves blub.state, sections 1 and 2, all code and the last call');

  const sendCommand = async (command) => {
    await page.evaluate((command) => {
      const box = document.querySelector('#sdk-drive .json-input');
      box.value = JSON.stringify(command);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#sdk-drive .json-send').click();
    }, command);
    await page.waitForTimeout(160);
    return readPage(page);
  };

  data = await sendCommand({ type: 'set', clay: 0.5, eye: 'green', paper: '#eeeeee' });
  if (data.store.clayHighlight !== 0.5 || data.store.clayShadow !== 0.5) fail('drive: clay shorthand did not reach the light state');
  if (data.store.eye !== 'green' || data.store.paper !== '#eeeeee') fail('drive: eye/paper did not reach the light state');
  const lightCode = await page.locator('#sdk-light .code').textContent();
  if (!lightCode.includes('highlight: 0.5') || !lightCode.includes("eye: 'green'") || !lightCode.includes("paper: '#eeeeee'")) {
    fail('drive: a sent set did not update the light code');
  }
  if ((await page.locator('#sdk-light [data-control="eye"] [data-value="green"]').getAttribute('aria-pressed')) !== 'true') {
    fail('drive: the eye control did not follow the sent set');
  }
  if ((await page.locator('#sdk-light [data-control="clay-highlight"] input').inputValue()) !== '0.5') {
    fail('drive: the highlight control did not follow the sent clay');
  }
  if (!(await page.locator('#stage-call').textContent()).startsWith('blub.send(')) fail('drive: the clay send is not the last call');

  data = await sendCommand({ type: 'set', clay: { highlight: 1.6, light: { x: 0.2 } } });
  if (data.store.clayHighlight !== 1.6 || data.store.clayShadow !== 0.5) fail('drive: partial clay did not merge');
  if (data.store.lightX !== 0.2 || data.store.lightY !== -0.4) fail('drive: partial clay moved the wrong light axis');
  if (!(await page.locator('#sdk-light .code').textContent()).includes('highlight: 1.6')) fail('drive: partial clay did not update the code');

  data = await sendCommand({ type: 'follow', target: 'pointer', radius: 300 });
  if (!data.store.follow || data.store.radius !== 300) fail('drive: a sent follow did not reach the look state');
  if ((await page.locator('#sdk-look [data-control="radius"] input').inputValue()) !== '300') {
    fail('drive: the radius control did not follow the sent follow');
  }
  if (!(await page.locator('#sdk-look .code').textContent()).includes("blub.follow('pointer', { radius: 300 })")) {
    fail('drive: the look code did not follow the sent follow');
  }
  if (!(await page.locator('#sdk-yours .code').textContent()).includes("radius: 300")) fail('drive: Your blub did not follow the sent follow');
  ok('a sent clay, eye, paper and follow moves every control, snippet and last call');

  snippet = await runSnippet(page, data.driveCode[0], `${server.base}/dist/index.js`);
  if (snippet.error) fail(`drive: the set snippet threw: ${snippet.error}`);
  else if (normalize(snippet.state) !== normalize(data.state)) {
    fail('drive: the set snippet does not reproduce the live state');
  }
  snippet = await runSnippet(page, data.driveCode[1], `${server.base}/dist/index.js`);
  if (snippet.error) fail(`drive: the tool definition threw: ${snippet.error}`);
  else if (normalize(snippet.state) !== normalize(data.state)) {
    fail('drive: the tool definition does not create the live state');
  }
  ok('the drive snippets run in a blank document and reproduce the live state');

  // A play command must be sent once, not once to send and once to sync.
  await page.evaluate(() => {
    const blub = window.__sdkPage.blub;
    window.__sendCount = 0;
    window.__originalSend = blub.send;
    blub.send = function (...args) {
      window.__sendCount += 1;
      return window.__originalSend.apply(this, args);
    };
    window.__actionEnds = 0;
    window.__offActionEnd = blub.on('action:end', (event) => {
      if (event.action === 'wink') window.__actionEnds += 1;
    });
  });
  await page.locator('#sdk-drive .json-example').nth(0).click();
  await clickControl(page, '#sdk-drive .json-send');
  await page.waitForTimeout(2400);
  const play = await page.evaluate(() => ({
    sends: window.__sendCount,
    ends: window.__actionEnds,
    call: document.querySelector('#stage-call').textContent,
    state: window.__sdkPage.blub.state,
  }));
  if (play.sends !== 1) fail(`drive: a play command caused ${play.sends} sends`);
  if (play.ends !== 1) fail(`drive: the wink ended ${play.ends} times`);
  if (play.call !== "blub.send({ type: 'play', action: 'wink' })") {
    fail(`drive: the last call after a play is ${play.call}`);
  }
  await page.evaluate(() => {
    window.__sdkPage.blub.send = window.__originalSend;
    window.__offActionEnd();
  });
  data = await readPage(page);
  snippet = await runSnippet(page, data.driveCode[0], `${server.base}/dist/index.js`);
  if (snippet.error) fail(`drive: the play snippet threw: ${snippet.error}`);
  ok('a sent action plays once and its snippet runs');

  // Status is a lasting state; send it, check the log, then put it back.
  await page.locator('#sdk-drive .json-example').nth(2).click();
  await clickControl(page, '#sdk-drive .json-send');
  await page.waitForTimeout(100);
  data = await readPage(page);
  if (data.state.status !== 'sleeping') fail('drive: a status command did not reach blub.state');
  if (data.call !== "blub.send({ type: 'status', status: 'sleeping' })") {
    fail(`drive: the last call after a status is ${data.call}`);
  }
  if (!data.log.some((row) => row.name === 'status:change' && row.detail.includes('sleeping'))) {
    fail('listen: the log did not receive the status change');
  }
  snippet = await runSnippet(page, data.driveCode[0], `${server.base}/dist/index.js`);
  if (snippet.error) fail(`drive: the status snippet threw: ${snippet.error}`);
  else if (snippet.state.status !== 'sleeping') fail('drive: the status snippet did not reproduce the status');
  await page.locator('#sdk-drive .json-input').fill('{"type":"status","status":"idle"}');
  await clickControl(page, '#sdk-drive .json-send');
  await page.waitForTimeout(100);
  data = await readPage(page);
  if (data.state.status !== 'idle') fail('drive: the blub did not return to idle');
  ok('a sent status reaches blub.state, the log and the snippet');

  // Bad input explains itself, keeps the last good blub and code, and does not
  // throw to the console.
  const beforeBad = await readPage(page);
  await page.locator('#sdk-drive .json-input').fill('{ nope');
  await clickControl(page, '#sdk-drive .json-send');
  await page.waitForTimeout(80);
  const jsonError = await page.locator('#sdk-drive .json-error').textContent();
  if (!/not valid JSON/i.test(jsonError)) fail(`drive: invalid JSON says ${JSON.stringify(jsonError)}`);
  let afterBad = await readPage(page);
  if (normalize(afterBad.state) !== normalize(beforeBad.state)) fail('drive: invalid JSON changed the blub');
  if (afterBad.driveCode[0] !== beforeBad.driveCode[0]) fail('drive: invalid JSON changed the code');
  if (afterBad.call !== beforeBad.call) fail('drive: invalid JSON changed the last call');

  await page.locator('#sdk-drive .json-input').fill('{"type":"set","shape":"banana"}');
  await clickControl(page, '#sdk-drive .json-send');
  await page.waitForTimeout(80);
  const commandError = await page.locator('#sdk-drive .json-error').textContent();
  if (!/Unknown shape/i.test(commandError)) fail(`drive: a bad command says ${JSON.stringify(commandError)}`);
  afterBad = await readPage(page);
  if (normalize(afterBad.state) !== normalize(beforeBad.state)) fail('drive: a bad command changed the blub');
  if (afterBad.driveCode[0] !== beforeBad.driveCode[0]) fail('drive: a bad command changed the code');
  if (afterBad.call !== beforeBad.call) fail('drive: a bad command changed the last call');
  ok('bad JSON and bad commands explain themselves and keep the last good state');

  // ---------- section 10: listen and clean up ----------
  data = await readPage(page);
  const logNames = new Set(data.log.map((row) => row.name));
  for (const name of ['action:end', 'status:change', 'change', 'follow:enter']) {
    if (!logNames.has(name)) fail(`listen: the log has no ${name} row`);
  }
  const liveRegion = await page.locator('#sdk-listen .event-log').getAttribute('aria-live');
  if (liveRegion !== 'off') fail(`listen: the log announces entries (aria-live=${liveRegion})`);
  if (await page.locator('#sdk-listen .event-log[role="log"]').count() !== 0) {
    fail('listen: the log uses role="log", which announces entries');
  }
  const note = await page.locator('#sdk-listen .listen-note').textContent();
  if (!note.includes('destroy()') || !note.includes('signal')) {
    fail('listen: the cleanup note does not name destroy() and signal');
  }
  const cleanupCode = data.listenCode[1];
  if (!cleanupCode.includes('blub.destroy()') || !cleanupCode.includes('signal: controller.signal')) {
    fail('listen: the cleanup code does not show destroy() and signal');
  }
  if (await page.locator('#blub svg').count() !== 1) fail('listen: the live blub was destroyed');
  ok('the log receives action:end, status:change, change and follow events without announcing them');

  // The log keeps the newest fifty rows.
  await page.evaluate(() => {
    const input = document.querySelector('#sdk-drive .json-input');
    const send = document.querySelector('#sdk-drive .json-send');
    for (let index = 0; index < 60; index += 1) {
      input.value = JSON.stringify({ type: 'set', color: index % 2 === 0 ? 'red' : 'blue' });
      send.click();
    }
  });
  await page.waitForTimeout(150);
  const rows = await page.locator('#sdk-listen .event-row').count();
  if (rows !== 50) fail(`listen: the log kept ${rows} rows instead of 50`);
  const newest = await page.locator('#sdk-listen .event-row').first().innerText();
  if (!newest.includes('change')) fail(`listen: the newest row is ${JSON.stringify(newest)}`);
  ok('the log keeps at most fifty entries, newest first');

  data = await readPage(page);
  snippet = await runSnippet(page, data.listenCode[0], `${server.base}/dist/index.js`);
  if (snippet.error) fail(`listen: the event snippet threw: ${snippet.error}`);
  else if (normalize(snippet.state) !== normalize(data.state)) {
    fail('listen: the event snippet does not reproduce the live state');
  }
  snippet = await runSnippet(page, cleanupCode, `${server.base}/dist/index.js`);
  if (snippet.error) fail(`listen: the cleanup snippet threw: ${snippet.error}`);
  else if (snippet.svg !== 0) fail('listen: the cleanup snippet did not remove the SVG');
  ok('the listen and cleanup snippets run in a blank document');

  // ---------- 390 px: no sideways overflow ----------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);
  for (const id of ['look', 'drive', 'listen']) {
    await page.evaluate((id) => document.getElementById(`sdk-${id}`).scrollIntoView({ block: 'start' }), id);
    await page.waitForTimeout(220);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (overflow > 1) fail(`${id}: ${overflow}px of horizontal overflow at 390px`);
    const spills = await page.evaluate((id) => [...document.querySelectorAll(
      `#sdk-${id} input, #sdk-${id} textarea, #sdk-${id} button, #sdk-${id} .event-row, #sdk-${id} .event-box`,
    )].some((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.right > innerWidth + 1;
    }), id);
    if (spills) fail(`${id}: a control spills past 390px`);
  }
  ok('all three sections fit 390px without horizontal overflow');

  if (errors.length) fail(`browser errors: ${errors.join(' | ')}`);
  await context.close();

  // ---------- touch devices start with follow off ----------
  const touchContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const touchPage = await touchContext.newPage();
  const touchErrors = watch(touchPage, ' (touch)');
  await touchPage.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await touchPage.waitForSelector('#blub svg');
  await touchPage.waitForTimeout(350);
  const touch = await touchPage.evaluate(() => ({
    coarse: matchMedia('(pointer: coarse)').matches,
    follow: window.__sdkPage.store.get().follow,
    on: document.querySelector('#sdk-look [data-control="follow"] [data-value="on"]').getAttribute('aria-pressed'),
    off: document.querySelector('#sdk-look [data-control="follow"] [data-value="off"]').getAttribute('aria-pressed'),
    radius: Boolean(document.querySelector('#sdk-look [data-control="radius"]')),
    code: document.querySelector('#sdk-look .code').textContent,
  }));
  if (!touch.coarse) fail('touch: the context did not report a coarse pointer');
  if (touch.follow !== false) fail('touch: follow should start off');
  if (touch.on !== 'false' || touch.off !== 'true') fail('touch: the follow control does not show Off');
  if (touch.radius) fail('touch: the radius control should be hidden with follow off');
  if (!touch.code.includes('blub.follow(null)')) fail('touch: the default code does not show follow(null)');
  await touchPage.locator('#blub').tap();
  await touchPage.waitForTimeout(100);
  const tapped = await touchPage.evaluate(() => ({
    look: window.__sdkPage.store.get().look,
    call: document.querySelector('#stage-call').textContent,
    code: document.querySelector('#sdk-look .code').textContent,
  }));
  if (!tapped.look) fail('touch: tapping the blub did not hold a look');
  if (!tapped.call.startsWith('blub.lookAt({')) fail(`touch: the last call after a tap is ${tapped.call}`);
  if (!tapped.code.includes('blub.lookAt({')) fail('touch: a tap did not change the code');
  if (touchErrors.length) fail(`touch errors: ${touchErrors.join(' | ')}`);
  await touchContext.close();
  ok('touch devices start with follow off and a tap holds a look');

  // ---------- screenshots: 1280 and 390 in folio and terminal ----------
  async function shoot(theme) {
    const shotContext = await browser.newContext({ viewport: { width: 1280, height: 950 } });
    const shotPage = await shotContext.newPage();
    const shotErrors = watch(shotPage, ` (${theme})`);
    await shotPage.goto(`${server.base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await shotPage.waitForSelector('#blub svg');
    await shotPage.waitForTimeout(300);

    // Put the widgets in use so the shots show the live code and the log.
    await shotPage.locator('#sdk-drive .json-example').nth(1).click();
    await shotPage.locator('#sdk-drive .json-send').click();
    await shotPage.waitForTimeout(100);
    await shotPage.locator('#sdk-drive .json-example').nth(0).click();
    await shotPage.locator('#sdk-drive .json-send').click();
    await shotPage.waitForTimeout(1900);
    await shotPage.locator('#sdk-drive .json-example').nth(2).click();
    await shotPage.locator('#sdk-drive .json-send').click();
    await shotPage.waitForTimeout(100);
    await shotPage.locator('#sdk-drive .json-input').fill(JSON.stringify({ type: 'status', status: 'idle' }, null, 2));
    await shotPage.locator('#sdk-drive .json-send').click();
    await shotPage.waitForTimeout(100);
    // A click takes over from follow and holds a look for the look shot.
    const shotBlub = await shotPage.locator('#blub svg').boundingBox();
    await shotPage.mouse.click(shotBlub.x + shotBlub.width * 0.25, shotBlub.y + shotBlub.height * 0.3);
    await shotPage.waitForTimeout(120);
    // Leave a set in the drive code block and a coloured blub for the shots.
    await shotPage.locator('#sdk-drive .json-example').nth(1).click();
    await shotPage.locator('#sdk-drive .json-send').click();
    await shotPage.waitForTimeout(100);

    for (const id of ['look', 'drive', 'listen']) {
      await shotPage.evaluate((id) => document.getElementById(`sdk-${id}`).scrollIntoView({ block: 'start' }), id);
      await shotPage.waitForTimeout(400);
      await shotPage.screenshot({ path: path.join(shots, `${id}-1280-${theme}.png`) });
    }

    await shotPage.setViewportSize({ width: 390, height: 844 });
    await shotPage.waitForTimeout(350);
    for (const id of ['look', 'drive', 'listen']) {
      await shotPage.evaluate((id) => document.getElementById(`sdk-${id}`).scrollIntoView({ block: 'start' }), id);
      await shotPage.waitForTimeout(400);
      const overflow = await shotPage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (overflow > 1) fail(`${id} (${theme}, 390): ${overflow}px of horizontal overflow`);
      await shotPage.screenshot({ path: path.join(shots, `${id}-390-${theme}.png`) });
    }
    if (shotErrors.length) fail(`screenshot page (${theme}) errors: ${shotErrors.join(' | ')}`);
    await shotContext.close();
  }
  await shoot('folio');
  await shoot('terminal');
  ok('saved look, drive and listen shots at 1280 and 390 in folio and terminal');

  if (failed) {
    console.error(server.log().slice(0, 2000));
    process.exitCode = 1;
  } else {
    console.log('\nsdk drive check passed');
  }
} catch (error) {
  console.error(error);
  if (server) console.error(server.log().slice(0, 2000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await stopServer(server);
}
