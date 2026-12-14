#!/usr/bin/env node
/**
 * dsh-fetch-b.mjs —— 批量拉 B 侧样本（并发 8）
 */
import fs from 'node:fs';
import { fetchPkg } from './dsh-fetch-pkg.mjs';

const list = JSON.parse(fs.readFileSync('data/b-fetch-list.json', 'utf8'));
let ok = 0, fail = 0, cached = 0;
const fails = [];
let cursor = 0;
const t0 = Date.now();

async function worker() {
  while (cursor < list.length) {
    const pkg = list[cursor++];
    const r = await fetchPkg(pkg);
    if (r.error) { fail++; fails.push({ pkg, error: r.error }); }
    else { ok++; if (r.cached) cached++; }
    if ((ok + fail) % 100 === 0) {
      const el = (Date.now() - t0) / 1000;
      console.log(`[${ok + fail}/${list.length}] ${el.toFixed(0)}s ok=${ok} fail=${fail}`);
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
console.log(`\n完成: ok=${ok} (cached ${cached}) fail=${fail}`);
fs.writeFileSync('data/b-fetch-stats.json', JSON.stringify({ ok, fail, cached, fails: fails.slice(0, 30) }, null, 1), 'utf8');
