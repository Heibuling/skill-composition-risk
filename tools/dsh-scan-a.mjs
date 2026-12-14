#!/usr/bin/env node
/**
 * dsh-scan-a.mjs —— prompt/I §5 第 1 层：A 侧 38 个 npm 包 JS 扫描 → i-signatures.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { extractFromJs } from './dsh-js-extract.mjs';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const cand = JSON.parse(fs.readFileSync('eval/i-candidates.json', 'utf8'));
const A = cand.A;

const roots = ['data/dsh-pkg-js', 'data/dsh-tarballs'];

function loadJs(pkg) {
  for (const r of roots) {
    const dir = path.join(r, norm(pkg));
    const jsDir = path.join(dir, 'js');
    if (!fs.existsSync(jsDir)) continue;
    const files = fs.readdirSync(jsDir).map(f => ({ name: f, text: fs.readFileSync(path.join(jsDir, f), 'utf8') }));
    if (files.length) return files;
  }
  return null;
}

const sigs = [];
let ok = 0, miss = 0;

for (const p of A.filter(x => x.npm)) {
  const files = loadJs(p.npm);
  if (!files) {
    miss++;
    sigs.push({ name: p.name, npm: p.npm, category: p.category, stars: p.stars, capabilities: p.capabilities, jsFiles: 0, error: 'no tarball', reads: [], writes: [], net: [], readPaths: [], writePaths: [] });
    continue;
  }
  ok++;
  const r = extractFromJs(files);
  sigs.push({
    name: p.name, npm: p.npm, category: p.category, stars: p.stars, capabilities: p.capabilities,
    jsFiles: files.length, error: null,
    reads: r.reads, writes: r.writes, net: r.net,
    readPaths: [...new Set(r.reads.map(x => x.path).filter(Boolean))],
    writePaths: [...new Set(r.writes.map(x => x.path).filter(Boolean))],
  });
}

const out = {
  meta: { generatedAt: new Date().toISOString(), aNpm: A.filter(x => x.npm).length, withJs: ok, missing: miss },
  stats: {
    whoExtracted: ok,
    missing: miss,
    withWritePath: sigs.filter(s => s.writePaths.length > 0).length,
    withReadPath: sigs.filter(s => s.readPaths.length > 0).length,
    withNet: sigs.filter(s => s.net.length > 0).length,
    totalWrites: sigs.reduce((a, s) => a + s.writes.length, 0),
    totalReads: sigs.reduce((a, s) => a + s.reads.length, 0),
  },
  signatures: sigs,
};
fs.writeFileSync('eval/i-signatures.json', JSON.stringify(out, null, 1), 'utf8');

console.log('===== A 侧 JS 扫描（prompt/I §5 第 1 层）=====');
console.log(`A 侧 npm: ${A.filter(x => x.npm).length}  有 JS: ${ok}  缺: ${miss}`);
console.log('');
console.log(`有写路径的包: ${out.stats.withWritePath} / ${ok}`);
console.log(`有读路径的包: ${out.stats.withReadPath} / ${ok}`);
console.log(`有 net 的包:  ${out.stats.withNet} / ${ok}`);
console.log(`总写点: ${out.stats.totalWrites}  总读点: ${out.stats.totalReads}`);
console.log('');
console.log('--- 有写路径的包 ---');
for (const s of sigs.filter(x => x.writePaths.length)) {
  console.log(`  ${String(s.name).slice(0, 34).padEnd(35)} ${s.writePaths.length} 个写路径: ${s.writePaths.slice(0, 4).join(', ')}`);
}
console.log('\n→ eval/i-signatures.json');
