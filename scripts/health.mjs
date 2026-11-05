#!/usr/bin/env node
// Container health check: the API answers 200 and reports itself healthy.
const port = process.env.PORT || 8080;
const url = process.env.HEALTH_URL || `http://127.0.0.1:${port}/api/health`;
const timeout = setTimeout(() => {
  console.error(`health: ${url} did not answer in 5 s`);
  process.exit(1);
}, 5000);

try {
  const res = await fetch(url);
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok !== true) throw new Error(`HTTP ${res.status}`);
  console.log('health: ok');
  process.exit(0);
} catch (err) {
  console.error(`health: ${err.message}`);
  process.exit(1);
} finally {
  clearTimeout(timeout);
}
