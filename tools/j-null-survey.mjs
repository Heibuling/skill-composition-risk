#!/usr/bin/env node
/**
 * j-null-survey.mjs —— prompt/J §1 原因二：A 侧抽样里 path=null 的写点形态分布。
 * 把 raw 表达式归一化（字符串→S, 标识符→id）后聚类，看还差哪类折叠。
 *
 * 用法: node tools/j-null-survey.mjs [--n 40]
 */
import fs from 'node:fs';
import { extractFromJs } from './dsh-js-extract.mjs';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const roots = ['data/dsh-pkg-js', 'data/dsh-tarballs'];
function loadJs(pkg) {
  for (const r of roots) {
    const jsDir = r + '/' + norm(pkg) + '/js';
    if (fs.existsSync(jsDir)) {
      const files = fs.readdirSync(jsDir).map(f => ({ name: f, text: fs.readFileSync(jsDir + '/' + f, 'utf8') }));
      if (files.length) return files;
    }
  }
  return null;
}

const sample = JSON.parse(fs.readFileSync('eval/j-sample.json', 'utf8'));
let withJs = 0, miss = 0;
const rows = [];
const perPkg = [];
for (const p of sample.A) {
  const files = loadJs(p.npm);
  if (!files) { miss++; continue; }
  withJs++;
  const r = extractFromJs(files, { crossFile: true });
  const wp = r.stats.writes.withPath;
  const uniq = new Set(r.writes.map(w => w.path).filter(Boolean));
  perPkg.push({ npm: p.npm, writes: r.writes.length, withPath: wp, uniqPaths: uniq.size, readPath: r.stats.reads.withPath });
  for (const w of r.writes) if (!w.path) rows.push({ npm: p.npm, ...w });
}

const shape = raw => {
  let s = String(raw).trim();
  s = s.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, 'S');
  s = s.replace(/\b[A-Za-z_$][\w$]*\b/g, 'id');
  return s.slice(0, 90);
};
const byShape = {};
for (const r of rows) {
  const k = shape(r.raw);
  byShape[k] = byShape[k] || { n: 0, prov: {}, ex: r };
  byShape[k].n++;
  byShape[k].prov[r.provenance] = (byShape[k].prov[r.provenance] || 0) + 1;
}
const top = Object.entries(byShape).sort((a, b) => b[1].n - a[1].n);
const N = Number(process.argv[2]) || 40;

console.log(`A 抽样包: ${sample.A.length}  有 JS: ${withJs}  无 JS: ${miss}`);
console.log(`写点: ${rows.length + perPkg.reduce((a, p) => a + p.withPath, 0)}  其中 path=null: ${rows.length}`);
console.log(`有 ≥1 写路径的包: ${perPkg.filter(p => p.withPath).length} / ${withJs}`);
console.log(`有 ≥1 写点但全 null 的包: ${perPkg.filter(p => p.writes && !p.withPath).length}`);
console.log(`\n--- null 写点形态 top ${N} ---`);
for (const [k, v] of top.slice(0, N)) {
  console.log(`${String(v.n).padStart(4)}  ${k}   ${JSON.stringify(v.prov)}`);
  console.log(`      e.g. ${v.ex.npm} ${v.ex.file}:${v.ex.line}`);
}

const per = process.argv.includes('--per');
if (per) {
  console.log('\n--- 各包 ---');
  for (const p of perPkg.sort((a, b) => b.writes - a.writes)) {
    console.log(`${String(p.writes).padStart(4)}w ${String(p.withPath).padStart(3)}p ${String(p.uniqPaths).padStart(3)}u  ${p.npm}`);
  }
}