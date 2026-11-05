#!/usr/bin/env node
// Bundles the studio pages for fast loads: one hashed, minified entry per page plus
// shared chunks, so the browser makes 2 round trips instead of walking 13 levels of
// raw ES modules. The server reads manifest.json and falls back to raw files without it.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.work', 'studio-build');
const ASSETS = path.join(OUT, 'assets');
fs.rmSync(OUT, { recursive: true, force: true });

// The sources import the server's URLs (/dist/..., /catalog.mjs); map them to files.
const urls = {
  name: 'studio-urls',
  setup(b) {
    b.onResolve({ filter: /^\/dist\// }, (a) => ({ path: path.join(ROOT, a.path) }));
    b.onResolve({ filter: /^\/catalog\.mjs$/ }, () => ({ path: path.join(ROOT, 'catalog.mjs') }));
    b.onResolve({ filter: /^\/fonts\// }, (a) => ({ path: a.path, external: true }));
  },
};

const common = {
  bundle: true, minify: true, metafile: true, write: true, outdir: ASSETS,
  entryNames: '[name]-[hash]', chunkNames: '[name]-[hash]', plugins: [urls],
  logLevel: 'warning', legalComments: 'none',
};
const t0 = Date.now();
const js = await build({
  ...common,
  entryPoints: ['app.js', 'shell.js', 'page.js', 'sdk.js'].map((f) => path.join(ROOT, 'studio', f)),
  format: 'esm', splitting: true, target: 'es2022',
});
const css = await build({
  ...common,
  entryPoints: ['shell.css', 'style.css', 'sdk.css'].map((f) => path.join(ROOT, 'studio', f)),
});

const outputs = { ...js.metafile.outputs, ...css.metafile.outputs };
const url = (out) => `/assets/${path.basename(out)}`;
const manifest = {};
const staticImports = (out, seen = new Set()) => {
  for (const i of outputs[out]?.imports ?? []) {
    if (i.kind !== 'import-statement' || seen.has(i.path)) continue;
    seen.add(i.path);
    staticImports(i.path, seen);
  }
  return seen;
};
for (const [out, meta] of Object.entries(outputs)) {
  if (!meta.entryPoint) continue;
  manifest[path.basename(meta.entryPoint)] = {
    file: url(out),
    imports: [...staticImports(out)].map(url),
  };
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));

let raw = 0;
let br = 0;
for (const name of fs.readdirSync(ASSETS)) {
  const file = path.join(ASSETS, name);
  const buf = fs.readFileSync(file);
  const b = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
  fs.writeFileSync(`${file}.br`, b);
  fs.writeFileSync(`${file}.gz`, zlib.gzipSync(buf, { level: 9 }));
  raw += buf.length;
  br += b.length;
}
console.log(`studio build: ${Object.keys(outputs).length} files, ${(raw / 1024).toFixed(0)} kB raw, ${(br / 1024).toFixed(0)} kB brotli, ${Date.now() - t0} ms`);
