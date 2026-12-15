#!/usr/bin/env node
/**
 * j-fetch.mjs —— prompt/J §6 第 1/2 层：按 eval/j-sample.json 并发拉取 npm tarball 到 data/dsh-pkg-js/
 *
 * 用法: node tools/j-fetch.mjs --side A|B [--concurrency 12] [--retry 2] [--limit 0]
 * 不覆盖已有缓存（fetchPkg 自己判断 meta.json）。
 */
import fs from 'node:fs';
import { fetchPkg } from './dsh-fetch-pkg.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1]; };
const side = arg('--side', 'A');
const CONC = Number(arg('--concurrency', '12'));
const RETRY = Number(arg('--retry', '2'));
const LIMIT = Number(arg('--limit', '0'));
const sample = JSON.parse(fs.readFileSync('eval/j-sample.json', 'utf8'));
let list = sample[side].filter(p => p.npm).map(p => p.npm);
if (LIMIT > 0) list = list.slice(0, LIMIT);

let ok = 0, fail = 0, cached = 0;
const fails = [];
let cursor = 0;
const t0 = Date.now();

async function one(pkg) {
  let last = null;
  for (let attempt = 0; attempt <= RETRY; attempt++) {
    try {
      const r = await fetchPkg(pkg);
      if (!r.error) return r;
      last = r;
      if (/registry 404/.test(r.error)) break;   // 404 不重试
    } catch (e) { last = { pkg, error: String(e.message).slice(0, 100) }; }
    await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
  }
  return last || { pkg, error: 'unknown' };
}

async function worker() {
  while (cursor < list.length) {
    const pkg = list[cursor++];
    const r = await one(pkg);
    if (r.error) { fail++; fails.push({ pkg, error: r.error }); }
    else { ok++; if (r.cached) cached++; }
    const done = ok + fail;
    if (done % 25 === 0 || done === list.length) {
      const el = (Date.now() - t0) / 1000;
      console.log(`[${side}] ${done}/${list.length} ${el.toFixed(0)}s ok=${ok} (cached ${cached}) fail=${fail}`);
    }
  }
}

await Promise.all(Array.from({ length: CONC }, worker));
const out = { side, total: list.length, ok, cached, fail, fails: fails.slice(0, 100), elapsedSec: Math.round((Date.now() - t0) / 1000), generatedAt: new Date().toISOString() };
fs.writeFileSync(`eval/j-fetch-${side}.json`, JSON.stringify(out, null, 1), 'utf8');
console.log(`完成 ${side}: total=${list.length} ok=${ok} (cached ${cached}) fail=${fail}  用时 ${out.elapsedSec}s`);