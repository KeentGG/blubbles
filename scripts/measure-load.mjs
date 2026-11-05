// Load-time probe for the studio pages: request count, bytes, import depth and paint timings,
// with an optional simulated network round trip (RTT ms) like a Tailscale link.
import { chromium } from 'playwright-core';
const base = process.argv[2] || 'http://127.0.0.1:4300';
const rtt = Number(process.argv[3] || 0);
const paths = (process.argv[4] || '/,/sdk,/api').split(',');
const browser = await chromium.launch({ args: ['--disable-gpu'] });
for (const p of paths) {
  for (const run of ['cold', 'warm']) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    if (rtt) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: rtt, downloadThroughput: 2.5e6, uploadThroughput: 1e6 });
    if (run === 'warm') { await page.goto(base + p, { waitUntil: 'load' }); }
    let n = 0, bytes = 0;
    cdp.on('Network.loadingFinished', (e) => { n++; bytes += e.encodedDataLength; });
    const t0 = Date.now();
    await page.goto(base + p, { waitUntil: 'load' });
    const load = Date.now() - t0;
    const art = p === '/' ? '#preview svg' : p === '/sdk' ? '#blub svg' : '#art svg';
    await page.waitForSelector(art);
    const blub = Date.now() - t0;
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime;
      return { fcp: Math.round(fcp || 0) };
    });
    console.log(`${p.padEnd(5)} ${run} rtt=${rtt} reqs=${n} kB=${Math.round(bytes/1024)} fcp=${m.fcp}ms load=${load}ms blub=${blub}ms`);
    await ctx.close();
  }
}
await browser.close();
