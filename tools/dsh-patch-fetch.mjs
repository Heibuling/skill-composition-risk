#!/usr/bin/env node
/**
 * dsh-patch-fetch.mjs —— 按 npm/github 取 cordis.patch.yml（并发 + 缓存 + 失败统计）
 *
 * prompt/F §3.3 的三种获取方式：
 *   A. jsDelivr CDN  — https://cdn.jsdelivr.net/npm/<pkg>@<ver>/cordis.patch.yml
 *   B. npm tarball   — registry.npmjs.org（第 3 层取证用）
 *   C. GitHub raw    — 本机 Node 报 UNABLE_TO_VERIFY_LEAF_SIGNATURE，改用 git clone / Invoke-WebRequest
 *
 * §5 第 1 层硬要求：必须报 请求数 / 成功数 / 404 数 / 解析失败数 四个分母。
 *
 * 用法:
 *   node tools/dsh-patch-fetch.mjs [--limit N] [--concurrency 10] [--via npm|github|both]
 *                                  [--retry 2] [--out eval/patch-corpus.json]
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const has = n => argv.includes(n);

const LIMIT = Number(arg('--limit', '0'));
const CONC = Number(arg('--concurrency', '10'));
const RETRY = Number(arg('--retry', '2'));
const VIA = arg('--via', 'npm');
const OUT = arg('--out', 'eval/patch-corpus.json');
const CACHE_DIR = 'data/dsh-patches';

const idx = JSON.parse(fs.readFileSync('eval/plugin-index.json', 'utf8'));
let targets = idx.plugins.filter(p => {
  if (VIA === 'npm') return p.fetchVia === 'npm';
  if (VIA === 'github') return p.fetchVia === 'github';
  return p.fetchVia === 'npm' || p.fetchVia === 'github';
});
if (LIMIT) targets = targets.slice(0, LIMIT);

console.log(`目标 ${targets.length} 个（via=${VIA}，并发 ${CONC}，重试 ${RETRY}）`);

fs.mkdirSync(CACHE_DIR, { recursive: true });

/* 缓存文件名：包名里的 / 和 @ 要转义 */
const cacheName = pkg => pkg.replace(/[@/\\:*?"<>|]/g, '_') + '.yml';

const stats = {
  requested: 0, ok: 0, http404: 0, httpOther: 0, networkError: 0, cached: 0,
  otherStatuses: {},
};
const results = [];
const t0 = Date.now();

async function fetchOne(p, attempt = 0) {
  const cf = path.join(CACHE_DIR, cacheName(p.npm || p.name || 'unknown'));
  if (fs.existsSync(cf)) {
    const text = fs.readFileSync(cf, 'utf8');
    return { ok: true, text, cached: true };
  }
  const url = `https://cdn.jsdelivr.net/npm/${p.npm}@latest/cordis.patch.yml`;
  try {
    const res = await fetch(url, { headers: { 'user-agent': 'dsh-override-scan/1.0' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 404) return { ok: false, status: 404, url };
    if (!res.ok) {
      if (attempt < RETRY) { await sleep(500 * (attempt + 1)); return fetchOne(p, attempt + 1); }
      return { ok: false, status: res.status, url };
    }
    const text = await res.text();
    if (!text || text.length < 3) return { ok: false, status: 'empty', url };
    fs.writeFileSync(cf, text, 'utf8');
    return { ok: true, text, cached: false, url };
  } catch (e) {
    if (attempt < RETRY) { await sleep(500 * (attempt + 1)); return fetchOne(p, attempt + 1); }
    return { ok: false, status: 'neterr', error: String(e.message).slice(0, 100), url };
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

let cursor = 0;
let done = 0;
async function worker() {
  while (cursor < targets.length) {
    const i = cursor++;
    const p = targets[i];
    stats.requested++;
    const r = await fetchOne(p);
    if (r.ok) {
      stats.ok++;
      if (r.cached) stats.cached++;
      results.push({
        pkg: p.npm || p.name,
        name: p.name,
        owner: p.owner,
        stars: p.stars,
        capabilities: p.capabilities,
        hasCapabilities: p.hasCapabilities,
        capabilityRedLines: p.capabilityRedLines,
        file: r.cached ? path.join(CACHE_DIR, cacheName(p.npm || p.name)) : path.join(CACHE_DIR, cacheName(p.npm || p.name)),
        via: 'jsdelivr',
        text: r.text,
      });
    } else if (r.status === 404) stats.http404++;
    else if (r.status === 'neterr') stats.networkError++;
    else { stats.httpOther++; stats.otherStatuses[r.status] = (stats.otherStatuses[r.status] || 0) + 1; }
    done++;
    if (done % 200 === 0) {
      const el = (Date.now() - t0) / 1000;
      const rate = done / el;
      process.stderr.write(`[${done}/${targets.length}] ${el.toFixed(0)}s ok=${stats.ok} 404=${stats.http404} err=${stats.networkError} 预计剩余 ${((targets.length - done) / rate / 60).toFixed(1)}min\n`);
    }
  }
}

await Promise.all(Array.from({ length: Math.min(CONC, targets.length) }, worker));

const elapsed = (Date.now() - t0) / 1000;
const out = {
  meta: {
    generatedAt: new Date().toISOString(),
    via: VIA, concurrency: CONC, retry: RETRY,
    elapsedSec: Math.round(elapsed),
  },
  stats: {
    ...stats,
    // §5 要求的四个分母
    requested: stats.requested,
    ok: stats.ok,
    http404: stats.http404,
    // 解析失败在第 2 层算，这里先留位
    parseFailed: null,
    successRate: stats.requested ? +(stats.ok / stats.requested).toFixed(4) : 0,
  },
  patches: results,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');

console.log('\n===== patch 获取统计（§5 第 1 层四分母）=====');
console.log(`请求数:      ${stats.requested}`);
console.log(`成功数:      ${stats.ok}  (${(stats.ok / stats.requested * 100).toFixed(1)}%)`);
console.log(`  其中缓存:  ${stats.cached}`);
console.log(`404:         ${stats.http404}`);
console.log(`其他 HTTP:   ${stats.httpOther}  ${JSON.stringify(stats.otherStatuses)}`);
console.log(`网络错误:    ${stats.networkError}`);
console.log(`用时:        ${elapsed.toFixed(0)}s`);
console.log(`\n→ ${OUT}（${(fs.statSync(OUT).size / 1048576).toFixed(1)} MB）`);
