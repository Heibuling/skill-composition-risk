#!/usr/bin/env node
/**
 * j-old-quality.mjs —— prompt/J §1：核对「改前 63/311 = 20.3%」这个基线到底是什么。
 * 用 git 里的旧提取器（data/_old-extract.mjs）重跑同一批 26 个包，把它的写路径分成：
 *   full      含 '/' 或以 ~ / $DSH_HOME 开头（真·全路径）
 *   basename  只有一个文件名（旧版对 join(x,'y') 取末段）
 *   content   含空格 / 超过 60 字符（把 writeFile 的内容参数当成了路径）
 * 再和新提取器在同一 file:line 上的结果对齐。
 */
import fs from 'node:fs';
import { extractFromJs as oldExtract } from './old-extract-i.mjs';
import { extractFromJs as newExtract } from './dsh-js-extract.mjs';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const roots = ['data/dsh-pkg-js', 'data/dsh-tarballs'];
function loadJs(pkg) {
  for (const r of roots) {
    const d = r + '/' + norm(pkg) + '/js';
    if (fs.existsSync(d)) {
      const files = fs.readdirSync(d).map(f => ({ name: f, text: fs.readFileSync(d + '/' + f, 'utf8') }));
      if (files.length) return files;
    }
  }
  return null;
}

const sigs = JSON.parse(fs.readFileSync('eval/i-signatures.json', 'utf8')).signatures
  .filter(s => s.capabilities.includes('fs-write') && !s.error);

const cls = p => {
  if (!p) return 'null';
  if (/\s/.test(p) || p.length > 60) return 'content';
  if (p.includes('/') || /^(?:~|\$)/.test(p)) return 'full';
  return 'basename';
};

const rows = [];
const totals = { oldPoints: 0, oldPath: 0, oldFull: 0, oldBase: 0, oldContent: 0, newPoints: 0, newPath: 0 };
const perPkg = [];

for (const s of sigs) {
  const files = loadJs(s.npm);
  if (!files) continue;
  const o = oldExtract(files);
  const n = newExtract(files, { crossFile: true });
  const newAt = new Map();
  for (const w of n.writes) if (w.path) newAt.set(`${w.file}:${w.line}`, w.path);
  const counts = { old: o.writes.length, oldOp: 0, oldFull: 0, oldBase: 0, oldContent: 0, same: 0 };
  for (const w of o.writes) {
    totals.oldPoints++;
    const k = cls(w.path);
    if (w.path) { totals.oldPath++; counts.oldOp++; }
    if (k === 'full') { totals.oldFull++; counts.oldFull++; }
    else if (k === 'basename') { totals.oldBase++; counts.oldBase++; }
    else if (k === 'content') { totals.oldContent++; counts.oldContent++; }
    const full = `lib__index.js:${w.line}`;
    if (w.path && newAt.has(`${w.file}:${w.line}`) && newAt.get(`${w.file}:${w.line}`) === w.path) counts.same++;
    rows.push({ npm: s.npm, file: w.file, line: w.line, oldPath: w.path, cls: k, prov: w.provenance, snippet: w.snippet.slice(0, 90) });
  }
  totals.newPoints += n.writes.length;
  totals.newPath += n.stats.writes.withPath;
  perPkg.push({ npm: s.npm, ...counts, newWrites: n.writes.length, newPath: n.stats.writes.withPath });
}

console.log('=== 旧提取器的 63 条「路径」成分 ===');
console.log(`旧写点 ${totals.oldPoints}  有 path ${totals.oldPath} = ${(totals.oldPath / totals.oldPoints * 100).toFixed(1)}%`);
console.log(`  全路径 full      ${totals.oldFull}`);
console.log(`  仅文件名 basename ${totals.oldBase}`);
console.log(`  内容串 content    ${totals.oldContent}`);
console.log(`新写点 ${totals.newPoints}  有 path ${totals.newPath} = ${(totals.newPath / totals.newPoints * 100).toFixed(1)}%`);

console.log('\n=== 逐包 ===');
console.log('pkg'.padEnd(34), 'oldW', 'oldPath(full/base/content)', 'newW', 'newPath');
for (const p of perPkg) {
  console.log(p.npm.padEnd(34), String(p.old).padStart(4), `${p.oldOp}(${p.oldFull}/${p.oldBase}/${p.oldContent})`.padStart(24), String(p.newWrites).padStart(5), String(p.newPath).padStart(7));
}

fs.writeFileSync('eval/j-old-quality.json', JSON.stringify({ totals, perPkg, rows }, null, 1), 'utf8');
console.log('\n→ eval/j-old-quality.json');

const show = rows.filter(r => r.cls === 'content' || r.cls === 'basename').slice(0, 12);
console.log('\n=== 旧版「假路径」样例 ===');
for (const r of show) console.log(`[${r.cls}] ${r.npm} ${r.file}:${r.line}  oldPath=${JSON.stringify(String(r.oldPath).slice(0, 70))}\n     ${r.snippet}`);