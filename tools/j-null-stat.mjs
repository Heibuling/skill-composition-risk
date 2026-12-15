#!/usr/bin/env node
/**
 * j-null-stat.mjs —— A 侧抽样里 path=null 写点的成分统计（给报告用）
 * 输入 eval/j-signatures.json（已含 provenance），不需要重跑提取器。
 */
import fs from 'node:fs';

const sig = JSON.parse(fs.readFileSync('eval/j-signatures.json', 'utf8'));
const withJs = sig.signatures.filter(s => !s.error);

const prov = {};
const shapes = {};
const shape = raw => {
  let s = String(raw || '').trim();
  s = s.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, 'S');
  s = s.replace(/\b[A-Za-z_$][\w$]*\b/g, 'id');
  return s.slice(0, 70);
};
let total = 0, nulls = 0;
const byPkgNull = [];
for (const s of withJs) {
  let n = 0;
  for (const w of s.writes) {
    total++;
    prov[w.provenance] = (prov[w.provenance] || 0) + 1;
    if (!w.path) {
      nulls++; n++;
      const k = shape(w.raw);
      shapes[k] = (shapes[k] || 0) + 1;
    }
  }
  byPkgNull.push({ npm: s.npm, writes: s.writes.length, nulls: n, paths: s.writePaths.length });
}

const pkgsWithPath = withJs.filter(s => s.writePaths.length > 0).length;
console.log(`A 抽样: ${sig.meta.aNpm} 个 npm，有 JS ${withJs.length}，拿不到 ${sig.meta.missing}`);
console.log(`有 ≥1 写路径的包: ${pkgsWithPath} / ${withJs.length} = ${(pkgsWithPath / withJs.length * 100).toFixed(1)}%`);
console.log(`写点 ${total}，有路径 ${total - nulls}，null ${nulls}`);
console.log(`provenance: ${JSON.stringify(prov)}`);
console.log('\n--- null 写点形态 top 25 ---');
for (const [k, v] of Object.entries(shapes).sort((a, b) => b[1] - a[1]).slice(0, 25)) {
  console.log(`${String(v).padStart(4)}  ${k}`);
}
const top = byPkgNull.sort((a, b) => b.nulls - a.nulls).slice(0, 12);
console.log('\n--- null 最多的包 ---');
for (const p of top) console.log(`${String(p.nulls).padStart(4)} / ${String(p.writes).padStart(4)}  ${p.npm}  (paths ${p.paths})`);

fs.writeFileSync('eval/j-null-stat.json', JSON.stringify({
  meta: sig.meta,
  packagesTotal: sig.meta.aNpm,
  packagesWithJs: withJs.length,
  packagesWithWritePath: pkgsWithPath,
  packageRate: pkgsWithPath / withJs.length,
  writePoints: total, nullPoints: nulls, pathPoints: total - nulls,
  pointRate: (total - nulls) / total,
  byProvenance: prov,
  nullShapes: Object.entries(shapes).sort((a, b) => b[1] - a[1]).slice(0, 40),
}, null, 1), 'utf8');
console.log('\n→ eval/j-null-stat.json');