#!/usr/bin/env node
/**
 * j-diag.mjs —— 诊断：为什么某类写点还是 param。看 resolve 链在哪断掉。
 */
import fs from 'node:fs';
import { extractFromJs } from '../tools/dsh-js-extract.mjs';
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const pkg = process.argv[2] || 'dsh-aliyun-balance';
for (const root of ['data/dsh-pkg-js', 'data/dsh-tarballs']) {
  const js = root + '/' + norm(pkg) + '/js';
  if (!fs.existsSync(js)) continue;
  const files = fs.readdirSync(js).map(f => ({ name: f, text: fs.readFileSync(js + '/' + f, 'utf8') }));
  const r = extractFromJs(files);
  console.log(pkg, 'total writes', r.writes.length, 'withPath', r.stats.writes.withPath);
  for (const w of r.writes) console.log(`  ${w.file}:${w.line} ${w.provenance} ${w.path || w.raw}  ${w.snippet.slice(0, 100)}`);
  break;
}
