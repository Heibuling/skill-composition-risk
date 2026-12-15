#!/usr/bin/env node
/**
 * dsh-scan-a.mjs —— 扫描 A 侧候选包的 JS，产出签名表。
 *
 * prompt/I 用法（默认，保持上一版可复现）：
 *   node tools/dsh-scan-a.mjs                      → eval/i-candidates.json + eval/i-signatures.json
 * prompt/J 用法（A 侧新定义 fs-write 且无 network，按抽样表）：
 *   node tools/dsh-scan-a.mjs --cand eval/j-candidates.json --sample eval/j-sample.json \
 *        --out eval/j-signatures.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { extractFromJs } from './dsh-js-extract.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1]; };
const CAND = arg('--cand', 'eval/i-candidates.json');
const SAMPLE = arg('--sample', null);
const OUT = arg('--out', 'eval/i-signatures.json');

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const cand = JSON.parse(fs.readFileSync(CAND, 'utf8'));

// 有 --sample 时按抽样表扫（A 侧全量 2,017 个不拉 tarball），否则扫候选表里的全部 npm 包
let list;
if (SAMPLE) {
  const s = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
  const byNpm = new Map(cand.A.filter(p => p.npm).map(p => [p.npm, p]));
  list = s.A.map(p => byNpm.get(p.npm) || p).filter(p => p.npm);
} else {
  list = cand.A.filter(p => p.npm);
}

const roots = ['data/dsh-pkg-js', 'data/dsh-tarballs'];
function loadJs(pkg) {
  for (const r of roots) {
    const jsDir = path.join(r, norm(pkg), 'js');
    if (!fs.existsSync(jsDir)) continue;
    const files = fs.readdirSync(jsDir).map(f => ({ name: f, text: fs.readFileSync(path.join(jsDir, f), 'utf8') }));
    if (files.length) return files;
  }
  return null;
}

const sigs = [];
let ok = 0, miss = 0;
const t0 = Date.now();

for (const p of list) {
  const files = loadJs(p.npm);
  if (!files) {
    miss++;
    sigs.push({
      name: p.name, npm: p.npm, category: p.category, stars: p.stars, capabilities: p.capabilities,
      jsFiles: 0, error: 'no tarball', reads: [], writes: [], net: [], readPaths: [], writePaths: [],
    });
    continue;
  }
  ok++;
  const r = extractFromJs(files, { crossFile: true });
  sigs.push({
    name: p.name, npm: p.npm, category: p.category, stars: p.stars, capabilities: p.capabilities,
    jsFiles: files.length, error: null,
    reads: r.reads, writes: r.writes, net: r.net,
    readPaths: [...new Set(r.reads.map(x => x.path).filter(Boolean))],
    writePaths: [...new Set(r.writes.map(x => x.path).filter(Boolean))],
    stats: r.stats,
  });
  if (ok % 50 === 0) console.log(`  ...${ok} 个包已扫（${((Date.now() - t0) / 1000).toFixed(0)}s）`);
}

const out = {
  meta: {
    generatedAt: new Date().toISOString(),
    cand: CAND, sample: SAMPLE, aNpm: list.length, withJs: ok, missing: miss,
    elapsedSec: Math.round((Date.now() - t0) / 1000),
  },
  stats: {
    whoExtracted: ok,
    missing: miss,
    withWritePath: sigs.filter(s => s.writePaths.length > 0).length,
    withReadPath: sigs.filter(s => s.readPaths.length > 0).length,
    withNet: sigs.filter(s => s.net.length > 0).length,
    totalWrites: sigs.reduce((a, s) => a + s.writes.length, 0),
    totalReads: sigs.reduce((a, s) => a + s.reads.length, 0),
    pathWrites: sigs.reduce((a, s) => a + s.writes.filter(w => w.path).length, 0),
  },
  signatures: sigs,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');

console.log('===== A 侧 JS 扫描 =====');
console.log(`候选 ${CAND}${SAMPLE ? ` / 抽样 ${SAMPLE}` : ''}`);
console.log(`待扫 npm: ${list.length}  有 JS: ${ok}  缺: ${miss}  用时 ${out.meta.elapsedSec}s`);
console.log(`有写路径的包: ${out.stats.withWritePath} / ${ok}`);
console.log(`写点: ${out.stats.totalWrites}  其中有路径: ${out.stats.pathWrites} = ${(out.stats.pathWrites / Math.max(1, out.stats.totalWrites) * 100).toFixed(1)}%`);
console.log(`有读路径的包: ${out.stats.withReadPath} / ${ok}`);
console.log(`有 net 的包:  ${out.stats.withNet} / ${ok}`);
console.log(`\n--- 有写路径的包（前 40）---`);
for (const s of sigs.filter(x => x.writePaths.length).slice(0, 40)) {
  console.log(`  ${String(s.name).slice(0, 32).padEnd(33)} ${String(s.writePaths.length).padStart(3)} 条: ${s.writePaths.slice(0, 4).join(', ')}`);
}
console.log(`\n→ ${OUT}`);