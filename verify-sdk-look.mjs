// Browser check for the SDK page sections "Shape the light", "Change it smoothly"
// and "Own the clock". Runs the page on an ephemeral port, drives every control,
// executes each generated snippet in a blank document and saves screenshots.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const root = process.cwd();
const shots = path.join(root, '.work', 'sdk-shots');
fs.mkdirSync(shots, { recursive: true });

const freePort = () =>
  new Promise((resolve) => {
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
  if (result.status !== 0) throw new Error(`studio build failed:\n${result.stdout}\n${result.stderr}`);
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
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return { child, base: `http://127.0.0.1:${port}`, log: () => log };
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

const normalize = (state) =>
  JSON.stringify({
    shape: state.shape,
    face: state.face,
    color: state.color,
    finish: state.finish,
    accessories: state.accessories
      .map((item) => ({ id: item.id, color: item.color }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });

// A hidden fill is not painted; its stale attribute can differ between a page
// blub and a fresh one without changing a pixel.
const paint = (style) => JSON.stringify({
  ...style,
  eye: style.eye.map((item) => (item.display === 'none' ? { display: 'none' } : item)),
});

let browser;
let server;
let failed = false;
const fail = (message) => { failed = true; console.error(`FAIL ${message}`); };
const ok = (message) => console.log(`ok   ${message}`);

try {
  buildStudio();
  server = await startServer();
  browser = await chromium.launch({ args: ['--disable-gpu'] });

  const errors = [];
  const context = await browser.newContext({
    viewport: { width: 1280, height: 950 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  await page.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(400);

  const snapshot = () => page.evaluate(() => {
    const svg = document.querySelector('#blub svg');
    const grad = svg.querySelector('defs radialGradient');
    const groups = [...svg.querySelectorAll(':scope > g')];
    const body = groups[2];
    return {
      store: window.__sdkPage.store.get(),
      state: window.__sdkPage.blub.state,
      time: window.__sdkPage.blub.time,
      call: document.querySelector('#stage-call').textContent,
      light: document.querySelector('#sdk-light .code').textContent,
      smooth: document.querySelector('#sdk-smooth .code').textContent,
      clock: document.querySelector('#sdk-clock .code').textContent,
      style: {
        cx: grad.getAttribute('cx'),
        cy: grad.getAttribute('cy'),
        stops: [...grad.querySelectorAll('stop')].map((stop) => stop.getAttribute('stop-color')),
        paper: body.children[0].getAttribute('fill'),
        eye: [body.children[1], body.children[2]].map((fill) => ({
          fill: fill.getAttribute('fill'),
          display: fill.getAttribute('display'),
        })),
      },
    };
  });

  const setRange = (selector, value) => page.evaluate(({ selector, value }) => {
    const input = document.querySelector(selector);
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, { selector, value });

  const click = (selector) => page.evaluate((selector) => {
    document.querySelector(selector).click();
  }, selector);

  // Runs a generated snippet in a blank document holding only #blub, exactly as
  // a reader would paste it. Returns the resulting state, time and paint style.
  const runSnippet = (source, wait = 0) => page.evaluate(async ({ source, wait, importUrl }) => {
    const frame = document.createElement('iframe');
    // On-screen but invisible: an auto-clock blub only paints while its SVG is
    // in the viewport, and a create-time clay needs one of those frames.
    frame.style.cssText =
      'position:fixed;left:0;top:0;width:320px;height:320px;opacity:0;pointer-events:none;z-index:-1;border:0';
    frame.srcdoc = '<!doctype html><html><body><div id="blub"></div></body></html>';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    document.body.append(frame);
    await loaded;
    const body = source
      .split('\n')
      .filter((line) => !line.startsWith('import '))
      .join('\n');
    try {
      return await frame.contentWindow.eval(`(async () => {
        const { createBlub } = await import(${JSON.stringify(importUrl)});
        ${body}
        if (${Number(wait)}) await new Promise((resolve) => setTimeout(resolve, ${Number(wait)}));
        const svg = document.querySelector('#blub svg');
        const grad = svg.querySelector('defs radialGradient');
        const groups = [...svg.querySelectorAll(':scope > g')];
        const bodyGroup = groups[2];
        const result = {
          state: blub.state,
          time: blub.time,
          style: {
            cx: grad.getAttribute('cx'),
            cy: grad.getAttribute('cy'),
            stops: [...grad.querySelectorAll('stop')].map((stop) => stop.getAttribute('stop-color')),
            paper: bodyGroup.children[0].getAttribute('fill'),
            eye: [bodyGroup.children[1], bodyGroup.children[2]].map((fill) => ({
              fill: fill.getAttribute('fill'),
              display: fill.getAttribute('display'),
            })),
          },
        };
        blub.destroy();
        return result;
      })()`);
    } finally {
      frame.remove();
    }
  }, { source, wait, importUrl: `${server.base}/dist/index.js` });

  // ---------- 3. Shape the light ----------
  let snap = await snapshot();
  if (!snap.light.includes("clay: { highlight: 1, shadow: 1, light: { x: -0.32, y: -0.4 } }")) {
    fail('the light code does not show its clay defaults');
  }
  if (!snap.light.includes("eye: 'auto'") || !snap.light.includes("paper: 'auto'")) {
    fail('the light code does not show eye and paper on auto');
  }
  if (snap.style.cx !== '-50.56' || snap.style.cy !== '-63.2') fail(`the default light centre is ${snap.style.cx},${snap.style.cy}`);
  if (snap.style.paper !== '#ffffff') fail(`the default paper is ${snap.style.paper}`);

  const lightState = (control, value) => page.evaluate(({ control, value }) => {
    const input = document.querySelector(`#sdk-light [data-control="${control}"] input[type="range"]`);
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      store: window.__sdkPage.store.get(),
      call: document.querySelector('#stage-call').textContent,
      code: document.querySelector('#sdk-light .code').textContent,
      tint: document.querySelectorAll('#sdk-light .tok.is-fresh').length,
    };
  }, { control, value });

  const clayCall = (store) =>
    `blub.set({ clay: { highlight: ${store.clayHighlight}, shadow: ${store.clayShadow}, light: { x: ${store.lightX}, y: ${store.lightY} } } })`;

  const beforeHighlight = snap.style.stops[0];
  let light = await lightState('clay-highlight', 1.5);
  if (light.store.clayHighlight !== 1.5) fail('the highlight range did not reach the store');
  if (!light.code.includes('highlight: 1.5')) fail('the highlight range did not update the code');
  if (light.call !== clayCall(light.store)) fail(`the highlight last call is ${light.call}`);
  if (light.tint === 0) fail('the changed clay token was not tinted');
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.style.stops[0] === beforeHighlight) fail('the highlight did not change the live gradient');

  const beforeShadow = snap.style.stops[3];
  light = await lightState('clay-shadow', 0.5);
  if (light.store.clayShadow !== 0.5) fail('the shadow range did not reach the store');
  if (!light.code.includes('shadow: 0.5')) fail('the shadow range did not update the code');
  if (light.call !== clayCall(light.store)) fail(`the shadow last call is ${light.call}`);
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.style.stops[3] === beforeShadow) fail('the shadow did not change the live gradient');

  light = await lightState('light-x', -0.1);
  if (light.store.lightX !== -0.1) fail('the light x range did not reach the store');
  if (!light.code.includes('x: -0.1')) fail('the light x range did not update the code');
  if (light.call !== clayCall(light.store)) fail(`the light x last call is ${light.call}`);
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.style.cx !== '-15.8') fail(`the light x did not move the gradient (cx ${snap.style.cx})`);

  light = await lightState('light-y', 0.2);
  if (light.store.lightY !== 0.2) fail('the light y range did not reach the store');
  if (!light.code.includes('y: 0.2')) fail('the light y range did not update the code');
  if (light.call !== clayCall(light.store)) fail(`the light y last call is ${light.call}`);
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.style.cy !== '31.6') fail(`the light y did not move the gradient (cy ${snap.style.cy})`);
  ok('light ranges change the store, the code, the last call and the live gradient');

  // The generated light code recreates the same paint in a blank document.
  // The auto clock applies create-time clay on its first frame, so give it one.
  let probe = await runSnippet(snap.light, 150);
  if (normalize(probe.state) !== normalize(snap.state)) fail('the light snippet does not reproduce the live state');
  if (paint(probe.style) !== paint(snap.style)) {
    fail(`the light snippet paints ${JSON.stringify(probe.style)} instead of ${JSON.stringify(snap.style)}`);
  }
  ok('the light snippet runs in a blank document and matches the live paint');

  // Paper colours the body underfill and the eye cut-outs.
  const beforePaper = snap.style.paper;
  await click('#sdk-light [data-control="paper"] [data-value="red"]');
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.store.paper !== 'red') fail('the paper swatch did not reach the store');
  if (!snap.light.includes("paper: 'red'")) fail('the paper swatch did not update the code');
  if (snap.call !== "blub.set({ paper: 'red' })") fail(`the paper last call is ${snap.call}`);
  if (snap.style.paper !== '#e8483f' || snap.style.paper === beforePaper) fail(`the paper did not repaint (${snap.style.paper})`);
  await click('#sdk-light [data-control="paper"] [data-value="auto"]');
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.store.paper !== 'auto') fail('the paper Auto button did not reach the store');
  if (!snap.light.includes("paper: 'auto'")) fail('the paper Auto button did not update the code');
  if (snap.call !== "blub.set({ paper: 'auto' })") fail(`the paper auto last call is ${snap.call}`);
  if (snap.style.paper !== '#ffffff') fail(`the paper did not return to auto (${snap.style.paper})`);
  ok('paper colour and auto change the body underfill, the code and the last call');

  // Eye colour is a real live control. Set eye and paper equal, then move only
  // paper: the fill must appear correctly, never black.
  if ((await page.locator('#sdk-light [data-control="eye"]').count()) !== 1) {
    fail('the light section does not offer an eye colour control');
  }
  const setHex = (control, value) => page.evaluate(({ control, value }) => {
    const input = document.querySelector(`#sdk-light [data-control="${control}"] input`);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, { control, value });

  await click('#sdk-light [data-control="eye"] [data-value="red"]');
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.store.eye !== 'red') fail('the red eye swatch did not reach the store');
  if (snap.style.eye[0].fill !== '#e8483f' || snap.style.eye[0].display === 'none') {
    fail('set({ eye: \'red\' }) did not paint a red eye fill');
  }

  await setHex('eye', '#ff0000');
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.store.eye !== '#ff0000') fail('the eye hex did not reach the store');
  if (!snap.light.includes("eye: '#ff0000'")) fail('the eye hex did not update the code');
  if (snap.call !== "blub.set({ eye: '#ff0000' })") fail(`the eye last call is ${snap.call}`);
  if (snap.style.eye[0].fill !== '#ff0000' || snap.style.eye[0].display === 'none') {
    fail('a red eye did not paint the fill red');
  }

  await setHex('paper', '#ff0000');
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.style.eye.some((item) => item.display !== 'none')) fail('equal eye and paper left the fill visible');

  await setHex('paper', '#ffffff');
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.style.eye.some((item) => item.fill !== '#ff0000' || item.display === 'none')) {
    fail(`a paper-only change after equal values painted ${JSON.stringify(snap.style.eye)}`);
  }

  await click('#sdk-light [data-control="eye"] [data-value="auto"]');
  await page.waitForTimeout(500);
  snap = await snapshot();
  if (snap.store.eye !== 'auto') fail('the eye Auto button did not reach the store');
  if (!snap.light.includes("eye: 'auto'")) fail('the eye Auto button did not update the code');
  if (snap.call !== "blub.set({ eye: 'auto' })") fail(`the eye auto last call is ${snap.call}`);
  if (snap.style.eye.some((item) => item.display !== 'none')) fail('eye auto left the fill visible');
  ok('eye colour paints and hides the live fill, including a paper-only change');

  // A bad hex explains itself, keeps the last good blub and code, no console error.
  const beforeBadHex = { store: snap.store.paper, code: snap.light, style: snap.style.paper };
  const hexInput = page.locator('#sdk-light [data-control="paper"] input');
  await hexInput.fill('#12zz45');
  const hexError = page.locator('#sdk-light [data-control="paper"] .field-error');
  if (!(await hexError.isVisible())) fail('an invalid paper hex shows no message');
  if (!/6 hex digits/.test(await hexError.textContent())) fail('the invalid paper hex message does not say what is wrong');
  snap = await snapshot();
  if (snap.store.paper !== beforeBadHex.store) fail('an invalid paper hex changed the blub');
  if (snap.light !== beforeBadHex.code) fail('an invalid paper hex changed the code');
  if (snap.style.paper !== beforeBadHex.style) fail('an invalid paper hex changed the paint');
  await click('#sdk-light [data-control="paper"] [data-value="red"]');
  if (await hexError.isVisible()) fail('the invalid paper hex message did not clear');
  await click('#sdk-light [data-control="paper"] [data-value="auto"]');
  ok('an invalid paper hex explains itself and keeps the last good blub and code');

  // Flat finish: clay keys hide and a note says why.
  await click('#sdk-mount [data-control="finish"] [data-value="flat"]');
  await page.waitForTimeout(300);
  snap = await snapshot();
  if (snap.state.finish !== 'flat') fail('the flat finish did not reach the live blub');
  if ((await page.locator('#sdk-light [data-control="clay-highlight"]').count()) !== 0) {
    fail('the clay controls stayed on the flat finish');
  }
  const flatNote = page.locator('#sdk-light [data-note="flat"]');
  if (!(await flatNote.isVisible())) fail('the flat finish has no note');
  if (!/Clay is off while the finish is flat/.test(await flatNote.textContent())) fail('the flat note does not say why clay is off');
  if ((await page.locator('#sdk-light [data-control="paper"]').count()) !== 1) {
    fail('the paper control disappeared on the flat finish');
  }
  await click('#sdk-mount [data-control="finish"] [data-value="clay"]');
  await page.waitForTimeout(300);
  if ((await page.locator('#sdk-light [data-control="clay-highlight"]').count()) !== 1) {
    fail('the clay controls did not return with the clay finish');
  }
  if (await flatNote.isVisible()) fail('the flat note stayed visible on the clay finish');
  ok('the flat finish hides the clay keys and explains why; clay brings them back');

  // ---------- 4. Change it smoothly ----------
  snap = await snapshot();
  if (!snap.smooth.includes('transition: { duration: 0.4 }')) fail('the smooth code does not show the transition default');
  if (!(await page.locator('#sdk-smooth [data-control="duration"] input').getAttribute('min') === '0')) {
    fail('the duration range does not start at 0');
  }
  if ((await page.locator('#sdk-smooth [data-control="duration"] input').getAttribute('max')) !== '2') {
    fail('the duration range does not reach 2');
  }

  const durationState = (value) => page.evaluate((value) => {
    const input = document.querySelector('#sdk-smooth [data-control="duration"] input');
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      store: window.__sdkPage.store.get(),
      call: document.querySelector('#stage-call').textContent,
      code: document.querySelector('#sdk-smooth .code').textContent,
      readout: document.querySelector('#sdk-smooth [data-control="duration"] output').textContent,
    };
  }, value);

  let smooth = await durationState(0);
  if (smooth.store.duration !== 0) fail('the duration range did not reach the store');
  if (!smooth.code.includes('transition: { duration: 0 }')) fail('the duration range did not update the code');
  if (smooth.readout !== '0.0 s') fail(`the duration readout is ${smooth.readout}`);
  if (smooth.call !== snap.call) fail('changing only the duration made an SDK call');
  ok('the duration range changes the store, the code and the readout');

  // The same colour move at 0 s: instant.
  await click('#sdk-smooth [data-control="change"] [data-value="pink"]');
  await page.waitForTimeout(100);
  snap = await snapshot();
  if (snap.store.color !== 'pink') fail('the smooth colour swatch did not reach the store');
  if (snap.state.color !== '#e152b0') fail(`the live colour is ${snap.state.color}`);
  const zeroCall = "blub.set({ color: 'pink' }, { duration: 0 })";
  if (snap.call !== zeroCall) fail(`the 0 s last call is ${snap.call}`);
  if (!snap.smooth.includes(zeroCall)) fail('the 0 s set call is not in the code');
  if (snap.style.stops[2] !== '#e152b0') fail(`the 0 s change is not instant (${snap.style.stops[2]})`);
  ok('a colour change at 0 s lands instantly, in the blub, the code and the last call');

  // The same move at 2 s: still in flight at 100 ms, settled after it.
  await durationState(2);
  await click('#sdk-smooth [data-control="change"] [data-value="green"]');
  await page.waitForTimeout(100);
  snap = await snapshot();
  if (snap.store.color !== 'green') fail('the 2 s colour swatch did not reach the store');
  if (snap.state.color !== '#3ecf8e') fail(`the live target colour is ${snap.state.color}`);
  const twoCall = "blub.set({ color: 'green' }, { duration: 2 })";
  if (snap.call !== twoCall) fail(`the 2 s last call is ${snap.call}`);
  if (!snap.smooth.includes(twoCall)) fail('the 2 s set call is not in the code');
  if (!snap.smooth.includes("color: 'pink'")) fail('the code does not start the move from the previous colour');
  if (!snap.smooth.includes('transition: { duration: 2 }')) fail('the code does not show the 2 s transition');
  if (snap.style.stops[2] === '#e152b0' || snap.style.stops[2] === '#3ecf8e') {
    fail(`the 2 s change is not in flight at 100 ms (${snap.style.stops[2]})`);
  }
  await page.waitForTimeout(2200);
  snap = await snapshot();
  if (snap.style.stops[2] !== '#3ecf8e') fail(`the 2 s change did not settle (${snap.style.stops[2]})`);
  ok('the same change at 2 s is in flight, then lands; the code shows its start and duration');

  // A colour changed in Mount it also takes the chosen duration and is recorded.
  await click('#sdk-mount [data-control="color"] [data-value="red"]');
  await page.waitForTimeout(100);
  snap = await snapshot();
  const mountCall = "blub.set({ color: 'red' }, { duration: 2 })";
  if (snap.store.color !== 'red') fail('the mount colour change did not reach the store');
  if (snap.call !== mountCall) fail(`the mount colour last call is ${snap.call}`);
  if (!snap.smooth.includes(mountCall)) fail('the smooth code did not record the mount colour change');
  if (!snap.smooth.includes("color: 'green'")) fail('the smooth code did not start from the previous colour');
  ok('a colour change from Mount it uses the duration and appears in the smooth code');

  // The generated smooth code replays the move and matches the live state.
  await durationState(0);
  await click('#sdk-smooth [data-control="change"] [data-value="pink"]');
  await page.waitForTimeout(100);
  snap = await snapshot();
  probe = await runSnippet(snap.smooth);
  if (normalize(probe.state) !== normalize(snap.state)) fail('the smooth snippet does not reproduce the live state');
  if (paint(probe.style) !== paint(snap.style)) {
    fail(`the smooth snippet paints ${JSON.stringify(probe.style)} instead of ${JSON.stringify(snap.style)}`);
  }
  ok('the smooth snippet runs in a blank document and matches the live paint');

  // A bad hex in the colour control behaves like every other hex field.
  const beforeSmoothHex = { store: snap.store.color, code: snap.smooth };
  const smoothHex = page.locator('#sdk-smooth [data-control="change"] input');
  await smoothHex.fill('#12zz45');
  const smoothError = page.locator('#sdk-smooth [data-control="change"] .field-error');
  if (!(await smoothError.isVisible())) fail('an invalid smooth hex shows no message');
  snap = await snapshot();
  if (snap.store.color !== beforeSmoothHex.store) fail('an invalid smooth hex changed the blub');
  if (snap.smooth !== beforeSmoothHex.code) fail('an invalid smooth hex changed the code');
  // A real click moves focus out of the field, which clears the message.
  await page.locator('#sdk-smooth [data-control="change"] [data-value="pink"]').click();
  if (await smoothError.isVisible()) fail('the invalid smooth hex message did not clear');
  ok('an invalid smooth hex explains itself and keeps the last good blub and code');

  // ---------- 9. Own the clock ----------
  await page.locator('#sdk-clock').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  snap = await snapshot();
  if (!snap.clock.includes("clock: 'manual'")) fail('the clock code does not show the manual clock');
  if (!snap.clock.includes('fps: 30')) fail('the clock code does not show fps');
  if (!snap.clock.includes('blub.render(0)') || !snap.clock.includes('blub.tick(1 / 60)')) {
    fail('the clock code does not show render and tick');
  }
  if (!snap.clock.includes('render(t)') && !snap.clock.includes('render(0)')) fail('the clock code has no render call');
  if (!/render\(t\)/.test(await page.locator('#sdk-clock .section-lede').textContent())) {
    fail('the clock copy does not say the page pauses its own blub');
  }
  if ((await page.locator('#sdk-clock [data-control="scrub"] input').getAttribute('min')) !== '0') {
    fail('the scrubber does not start at 0');
  }
  if ((await page.locator('#sdk-clock [data-control="clock"] button').textContent()) !== 'Pause') {
    fail('the clock does not start with a Pause button');
  }

  const clockState = () => page.evaluate(() => {
    const store = window.__sdkPage.store.get();
    return {
      store: { clockTime: store.clockTime, clockPaused: store.clockPaused },
      time: window.__sdkPage.blub.time,
      call: document.querySelector('#stage-call').textContent,
      code: document.querySelector('#sdk-clock .code').textContent,
      toggle: document.querySelector('#sdk-clock [data-control="clock"] button').textContent,
      range: document.querySelector('#sdk-clock [data-control="scrub"] input').value,
      readout: document.querySelector('#sdk-clock [data-control="scrub"] output').textContent,
      body: document.querySelector('#blub svg > g:nth-of-type(3) > path').getAttribute('d'),
    };
  });

  const scrub = (value) => page.evaluate((value) => {
    const input = document.querySelector('#sdk-clock [data-control="scrub"] input');
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);

  await scrub(0.1);
  await page.waitForTimeout(100);
  let clock = await clockState();
  if (clock.store.clockTime !== 0.1 || clock.store.clockPaused !== true) fail('the first scrub did not reach the store');
  if (Math.abs(clock.time - 0.1) > 1e-9) fail(`the first scrub did not reach the blub (${clock.time})`);
  const earlyBody = clock.body;

  await scrub(2.5);
  await page.waitForTimeout(100);
  clock = await clockState();
  if (clock.store.clockTime !== 2.5 || clock.store.clockPaused !== true) fail('the scrub did not reach the store');
  if (Math.abs(clock.time - 2.5) > 1e-9) fail(`the scrub did not reach the blub (${clock.time})`);
  if (clock.call !== 'blub.render(2.5)') fail(`the scrub last call is ${clock.call}`);
  if (!clock.code.includes('blub.render(2.5)')) fail('the scrub did not update the code');
  if (clock.toggle !== 'Resume') fail(`the clock button says ${clock.toggle} while paused`);
  if (clock.range !== '2.5' || clock.readout !== '2.50 s') fail(`the scrubber shows ${clock.range} / ${clock.readout}`);
  if (clock.body === earlyBody) fail('scrubbing did not repaint the blub');
  await page.waitForTimeout(300);
  clock = await clockState();
  if (Math.abs(clock.time - 2.5) > 1e-9) fail('the blub kept running while paused');
  ok('scrubbing pauses the live blub, moves render(t), the code and the last call');

  await click('#sdk-clock [data-control="clock"] button');
  await page.waitForTimeout(300);
  clock = await clockState();
  if (clock.store.clockPaused !== false) fail('Resume did not clear the paused state');
  if (clock.toggle !== 'Pause') fail(`the clock button says ${clock.toggle} after resume`);
  if (clock.call !== 'blub.resume()') fail(`the resume last call is ${clock.call}`);
  const resumedTime = clock.time;
  await page.waitForTimeout(300);
  clock = await clockState();
  if (!(clock.time > resumedTime)) fail('the blub did not advance after resume');

  await click('#sdk-clock [data-control="clock"] button');
  await page.waitForTimeout(200);
  clock = await clockState();
  if (clock.store.clockPaused !== true) fail('Pause did not set the paused state');
  if (clock.toggle !== 'Resume') fail(`the clock button says ${clock.toggle} after pause`);
  if (Math.abs(clock.store.clockTime - Math.round(clock.time * 100) / 100) > 0.011) {
    fail(`pause did not move the scrubber to the live time (${clock.store.clockTime} vs ${clock.time})`);
  }
  const pausedTime = clock.time;
  if (!clock.code.includes(`blub.render(${clock.store.clockTime})`)) {
    fail('Pause did not move the code to the frozen time');
  }
  await page.waitForTimeout(300);
  clock = await clockState();
  if (Math.abs(clock.time - pausedTime) > 1e-9) fail('the blub moved after Pause');
  ok('Pause freezes the blub at its current time and Resume picks up from there');

  // Scrolling on resumes automatically.
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(600);
  clock = await clockState();
  if (clock.store.clockPaused !== false) fail('leaving the clock section left the blub paused');
  if (clock.toggle !== 'Pause') fail('the clock button stayed on Resume after leaving the section');
  const leftTime = clock.time;
  await page.waitForTimeout(300);
  clock = await clockState();
  if (!(clock.time > leftTime)) fail('the blub did not run after leaving the clock section');
  ok('leaving the clock section resumes the blub so it never scrolls on frozen');

  // The reader's manual-clock snippet runs and matches the live state.
  await page.locator('#sdk-clock').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await scrub(2.5);
  await page.waitForTimeout(100);
  snap = await snapshot();
  probe = await runSnippet(snap.clock);
  if (normalize(probe.state) !== normalize(snap.state)) fail('the clock snippet does not reproduce the live state');
  if (Math.abs(probe.time - (2.5 + 1 / 60)) > 1e-6) fail(`the clock snippet ends at ${probe.time}`);
  if (paint(probe.style) !== paint(snap.style)) {
    fail(`the clock snippet paints ${JSON.stringify(probe.style)} instead of ${JSON.stringify(snap.style)}`);
  }
  ok('the clock snippet runs with clock manual and render/tick in a blank document');

  // ---------- desktop layout: light controls in two columns ----------
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.base}/sdk#sdk-light`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(400);
  const layout = await page.evaluate(() => {
    const section = document.querySelector('#sdk-light');
    const snippet = section.querySelector('.snippets');
    const top = section.getBoundingClientRect().top;
    const snippetTop = snippet.getBoundingClientRect().top;
    const box = (id) => document.querySelector(`#sdk-light [data-control="${id}"]`).getBoundingClientRect();
    return {
      offset: snippetTop - top,
      highlight: box('clay-highlight').top,
      shadow: box('clay-shadow').top,
      lightX: box('light-x').top,
      lightY: box('light-y').top,
      paper: box('paper').top,
      eye: box('eye').top,
      paperLeft: box('paper').left,
      eyeLeft: box('eye').left,
    };
  });
  if (layout.offset > 620) fail(`the light snippet starts ${Math.round(layout.offset)} px below the section`);
  if (layout.highlight !== layout.shadow) fail('Highlight and Shadow are not on one row');
  if (layout.lightX !== layout.lightY) fail('Light x and Light y are not on one row');
  if (layout.paper !== layout.eye || layout.paperLeft === layout.eyeLeft) fail('Paper and Eye colour are not side by side');
  ok('light controls sit two per row and the snippet starts high on 1280x800');

  // ---------- no sideways overflow at 390 ----------
  await page.setViewportSize({ width: 390, height: 844 });
  for (const id of ['light', 'smooth', 'clock']) {
    await page.locator(`#sdk-${id}`).scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (overflow > 1) fail(`#sdk-${id} overflows at 390 px by ${overflow}px`);
    const spills = await page.evaluate((id) => [...document.querySelectorAll(`#sdk-${id} input, #sdk-${id} button, #sdk-${id} .swatch, #sdk-${id} .range-val`)]
      .some((item) => item.getBoundingClientRect().right > innerWidth + 1), id);
    if (spills) fail(`a control in #sdk-${id} spills out at 390 px`);
  }
  ok('no horizontal overflow at 390 px in the three sections');

  if (errors.length) fail(`console or page errors: ${errors.join(' | ')}`);
  ok('no console errors or page errors');

  // ---------- screenshots: 1280 and 390, folio and terminal ----------
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto(`${server.base}/sdk`, { waitUntil: 'load' });
  await page.waitForSelector('#blub svg');
  await page.waitForTimeout(300);

  const frameSection = async (id) => {
    await page.evaluate((id) => {
      const el = document.getElementById(`sdk-${id}`);
      const top = el.getBoundingClientRect().top + scrollY;
      scrollTo(0, Math.max(0, top - (innerWidth <= 960 ? 112 : 12)));
    }, id);
    await page.waitForTimeout(250);
  };
  const prepare = async (id) => {
    if (id === 'light') {
      await page.evaluate(() => {
        const input = document.querySelector('#sdk-light [data-control="clay-highlight"] input');
        input.value = '1.4';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click('#sdk-light [data-control="paper"] [data-value="red"]');
      await page.waitForTimeout(500);
    } else if (id === 'smooth') {
      await page.evaluate(() => {
        const input = document.querySelector('#sdk-smooth [data-control="duration"] input');
        input.value = '2';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click('#sdk-smooth [data-control="change"] [data-value="pink"]');
      await page.waitForTimeout(2200);
    } else {
      // A time after the colour move so the paused frame shows the current paint.
      // On the second pass the clock is already there; move it so the stage line
      // shows the render call, not just the pause.
      const current = await page.evaluate(() => window.__sdkPage.store.get().clockTime);
      await scrub(current === 6 ? 6.5 : 6);
      await page.waitForTimeout(200);
    }
  };

  for (const theme of ['folio', 'terminal']) {
    await page.goto(`${server.base}/sdk?theme=${theme}`, { waitUntil: 'load' });
    await page.waitForSelector('#blub svg');
    await page.waitForTimeout(300);
    for (const id of ['light', 'smooth', 'clock']) {
      await prepare(id);
      await frameSection(id);
      await page.screenshot({ path: path.join(shots, `${id}-1280-${theme}.png`) });
    }
    await page.setViewportSize({ width: 390, height: 1400 });
    await page.waitForTimeout(300);
    for (const id of ['light', 'smooth', 'clock']) {
      await prepare(id);
      await frameSection(id);
      await page.screenshot({ path: path.join(shots, `${id}-390-${theme}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 1100 });
  }
  for (const theme of ['folio', 'terminal']) {
    for (const id of ['light', 'smooth', 'clock']) {
      for (const width of [1280, 390]) {
        const file = path.join(shots, `${id}-${width}-${theme}.png`);
        if (!fs.existsSync(file) || fs.statSync(file).size < 1000) fail(`missing screenshot ${file}`);
      }
    }
  }
  ok('saved 1280 and 390 screenshots for all three sections in folio and terminal');

  if (errors.length) fail(`console or page errors after screenshots: ${errors.join(' | ')}`);
} catch (error) {
  fail(error.stack || error.message);
} finally {
  await browser?.close();
  await stopServer(server);
}

if (failed) {
  console.error('FAILED');
  process.exit(1);
}
console.log('PASS');
