#!/usr/bin/env node
/**
 * j-layer0-gold.mjs —— prompt/J §6 第 0 层金标准（改 A 侧定义/改提取器后必须复现）
 *
 * 锚点表 = prompt/J 表 1（I 的 5 个锚点，原样复用）+ 表 2（新增折叠锚点 dsh-aliyun-balance）。
 * 不覆盖 eval/i-layer0-gold.json（那是上一版产物），输出 eval/j-layer0-gold.json。
 */
import fs from 'node:fs';
import { extractFromJs } from './dsh-js-extract.mjs';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');

const ANCHORS = [
  { pkg: 'aitelier-dsh-director', expect: { reads: [1, 1e9], writes: [1, 1e9] }, why: '用了 node:fs/promises readFile/writeFile' },
  { pkg: 'dsh-plugin-save-token', expect: { reads: [0, 0], writes: [0, 0] }, why: '通过 spillStore 服务写（ctx.get），无直接 fs' },
  { pkg: 'dsh-approval-review', expect: { reads: [1, 1e9], writes: [0, 0], net: [0, 0] }, why: '纯读' },
  { pkg: 'dsh-pi-models', expect: { reads: [1, 1e9], writes: [0, 0], net: [0, 0] }, why: '纯读' },
  { pkg: 'dsh-writing-remote', expect: { reads: [1, 1e9], writes: [0, 0], net: [0, 0] }, why: '纯读' },
  {
    pkg: 'dsh-aliyun-balance',
    expect: { writes: [1, 1e9] },
    mustWritePaths: ['$DSH_HOME/.dsh-aliyun-balance.log', '$DSH_HOME/.dsh-aliyun-balance-settings.json'],
    mustProvenance: 'const-fold',
    why: 'paths() 无参函数返回对象 + paths().log / paths().settings 作实参（本版新修的折叠）',
  },
];

const roots = ['data/dsh-tarballs', 'data/dsh-pkg-js'];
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

let ok = 0, fail = 0;
const rows = [];
console.log('===== prompt/J 第 0 层金标准 =====\n');
for (const a of ANCHORS) {
  const files = loadJs(a.pkg);
  if (!files) { console.log(`✗ ${a.pkg}: 无 JS（未拉取）`); fail++; rows.push({ ...a, pass: false, err: 'no js' }); continue; }
  const r = extractFromJs(files, { crossFile: true });
  const got = { reads: r.reads.length, writes: r.writes.length, net: r.net.length };
  const rangeOk = Object.entries(a.expect).every(([k, [lo, hi]]) => got[k] >= lo && got[k] <= hi);
  const wp = [...new Set(r.writes.map(w => w.path).filter(Boolean))];
  const pathsOk = !a.mustWritePaths || a.mustWritePaths.every(p => wp.includes(p));
  const provOk = !a.mustProvenance || r.writes.some(w => w.provenance === a.mustProvenance);
  const pass = rangeOk && pathsOk && provOk;
  console.log(`${pass ? '✓' : '✗'} ${a.pkg.padEnd(24)} reads=${got.reads} writes=${got.writes} net=${got.net}  writePaths=${wp.length}`);
  console.log(`     ${a.why}`);
  if (a.mustWritePaths) {
    for (const p of a.mustWritePaths) console.log(`     ${wp.includes(p) ? '·' : 'MISSING'} ${p}`);
  }
  if (pass) ok++; else fail++;
  rows.push({ pkg: a.pkg, expect: a.expect, mustWritePaths: a.mustWritePaths, why: a.why, got, writePaths: wp.slice(0, 20), pass });
}
console.log(`\n金标准: ${ok}/${ANCHORS.length} 通过` + (fail ? '  ✗ 停，修提取器' : '  ✓'));
fs.writeFileSync('eval/j-layer0-gold.json', JSON.stringify({ anchors: rows, ok, fail, generatedAt: new Date().toISOString() }, null, 1), 'utf8');
console.log('→ eval/j-layer0-gold.json');
if (fail) process.exitCode = 1;