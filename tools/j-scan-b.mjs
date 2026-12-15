#!/usr/bin/env node
/**
 * j-scan-b.mjs —— prompt/J §6 第 2 层：扫 B 侧抽样包的 JS，取 readPaths / net / reads 证据。
 * 输入 eval/j-sample.json 的 B 列表；输出 eval/j-signatures-b.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { extractFromJs } from './dsh-js-extract.mjs';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const sample = JSON.parse(fs.readFileSync('eval/j-sample.json', 'utf8'));
const cand = JSON.parse(fs.readFileSync('eval/j-candidates.json', 'utf8'));

const inB = new Set(cand.B.map(p => p.npm).filter(Boolean));
const inB2 = new Set(cand.B2.map(p => p.npm).filter(Boolean));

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

// 免费增量：缓存里所有属于 B 的包都扫（不只抽样表里的 500 个）
const byNorm = new Map();
for (const p of [...cand.B, ...cand.B2]) if (p.npm) byNorm.set(norm(p.npm), p);
const sampleSet = new Set(sample.B.map(p => p.npm).filter(Boolean));
const extra = [];
for (const r of roots) {
  if (!fs.existsSync(r)) continue;
  for (const d of fs.readdirSync(r, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const p = byNorm.get(d.name);
    if (p && !sampleSet.has(p.npm)) extra.push({ npm: p.npm, name: p.name, category: p.category, stars: p.stars, extra: true });
  }
}
const targets = [...sample.B.filter(p => p.npm), ...extra];
console.log(`B 抽样 ${sample.B.length} + 缓存增量 ${extra.length} = ${targets.length} 个包要扫`);

for (const p of targets) {
  if (!p.npm) continue;
  const files = loadJs(p.npm);
  if (!files) {
    miss++;
    sigs.push({ npm: p.npm, name: p.name, category: p.category, stars: p.stars, error: 'no tarball', reads: [], readPaths: [], net: [] });
    continue;
  }
  ok++;
  let r;
  try {
    r = extractFromJs(files, { crossFile: true });
  } catch (e) {
    r = { reads: [], writes: [], net: [], stats: { reads: {}, writes: {}, net: {} } };
    fs.appendFileSync('data/_j-scan-b.log', `ERR ${p.npm} ${e.message}\n`);
  }
  sigs.push({
    npm: p.npm, name: p.name, category: p.category, stars: p.stars, error: null,
    isB: inB.has(p.npm), isB2: inB2.has(p.npm),
    jsFiles: files.length,
    reads: r.reads, readPaths: [...new Set(r.reads.map(x => x.path).filter(Boolean))],
    // 归一化后用于配对（$DSH_HOME 与 ~/.dsh 等价）
    readPathsCanonical: [...new Set(r.reads.map(x => x.canonical).filter(Boolean))],
    net: r.net, netExternal: r.net.filter(n => n.scope === 'external'),
    stats: r.stats,
  });
  if (ok % 50 === 0) {
    const line = `  ...${ok}/${targets.length} 个 B 包已扫（${((Date.now() - t0) / 1000).toFixed(0)}s）\n`;
    fs.appendFileSync('data/_j-scan-b.log', line);
    console.log(line.trim());
  }
}

const out = {
  meta: {
    generatedAt: new Date().toISOString(),
    requested: targets.length,
    fromSample: sample.B.length,
    fromCache: extra.length,
    withJs: ok, missing: miss,
    coverageOfB_npm: ok / cand.B.filter(p => p.npm).length,
    coverageOfB: ok / cand.B.length,
    bNpmTotal: cand.B.filter(p => p.npm).length,
    bTotal: cand.B.length,
    elapsedSec: Math.round((Date.now() - t0) / 1000),
  },
  stats: {
    withReadPath: sigs.filter(s => s.readPaths.length > 0).length,
    withExternalNet: sigs.filter(s => s.netExternal && s.netExternal.length).length,
  },
  signatures: sigs,
};
fs.writeFileSync('eval/j-signatures-b.json', JSON.stringify(out, null, 1), 'utf8');
const m = out.meta;
console.log(`B 侧: 请求 ${m.requested}  有 JS ${m.withJs}  缺 ${m.missing}  用时 ${m.elapsedSec}s`);
console.log(`抽样占比: ${m.requested}/${m.bNpmTotal} = ${(m.coverageOfB_npm * 100).toFixed(1)}% of B_npm,` +
  ` ${(m.coverageOfB * 100).toFixed(1)}% of B(${m.bTotal})`);
console.log(`有读路径的包: ${out.stats.withReadPath} / ${m.withJs}`);
console.log(`有外网 net 的包: ${out.stats.withExternalNet} / ${m.withJs}`);
console.log('→ eval/j-signatures-b.json');