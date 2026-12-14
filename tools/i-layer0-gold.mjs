#!/usr/bin/env node
/**
 * i-layer0-gold.mjs —— prompt/I §5 第 0 层金标准
 *
 * 锚点（提示词指定的 2 个 + 自选 3 个）：
 *   aitelier-dsh-director : 用了 readFile/writeFile → 应 ≥1 读 ≥1 写
 *   dsh-plugin-save-token : 通过 spillStore 服务（非直接 fs）→ 直接 fs 读/写应为 0
 *   dsh-approval-review   : 纯读（读 package.json 等）→ 读 >0, 写=0, net=0
 *   dsh-pi-models         : 纯读
 *   dsh-writing-remote    : 纯读
 */
import fs from 'node:fs';
import { extractFromJs } from './dsh-js-extract.mjs';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');

const ANCHORS = [
  { pkg: 'aitelier-dsh-director', expect: { reads: [1, 1e9], writes: [1, 1e9] }, why: '用了 node:fs/promises readFile/writeFile' },
  { pkg: 'dsh-plugin-save-token', expect: { reads: [0, 0], writes: [0, 0] }, why: '通过 spillStore 服务写（ctx.get），无直接 fs' },
  { pkg: 'dsh-approval-review', expect: { reads: [1, 1e9], writes: [0, 0], net: [0, 0] }, why: '纯读（读 package.json）' },
  { pkg: 'dsh-pi-models', expect: { reads: [1, 1e9], writes: [0, 0], net: [0, 0] }, why: '纯读' },
  { pkg: 'dsh-writing-remote', expect: { reads: [1, 1e9], writes: [0, 0], net: [0, 0] }, why: '纯读' },
];

const roots = ['data/dsh-tarballs', 'data/dsh-pkg-js'];
function loadJs(pkg) {
  for (const r of roots) {
    const jsDir = r + '/' + norm(pkg) + '/js';
    if (fs.existsSync(jsDir)) {
      return fs.readdirSync(jsDir).map(f => ({ name: f, text: fs.readFileSync(jsDir + '/' + f, 'utf8') }));
    }
  }
  return null;
}

let ok = 0, fail = 0;
console.log('===== prompt/I 第 0 层金标准 =====\n');
for (const a of ANCHORS) {
  const files = loadJs(a.pkg);
  if (!files) { console.log(`✗ ${a.pkg}: 无 JS（未拉取）`); fail++; continue; }
  const r = extractFromJs(files);
  const got = { reads: r.reads.length, writes: r.writes.length, net: r.net.length };
  const pass = Object.entries(a.expect).every(([k, [lo, hi]]) => got[k] >= lo && got[k] <= hi);
  console.log(`${pass ? '✓' : '✗'} ${a.pkg.padEnd(24)} reads=${got.reads} writes=${got.writes} net=${got.net}`);
  console.log(`     ${a.why}`);
  if (pass) ok++; else fail++;
}
console.log(`\n金标准: ${ok}/${ANCHORS.length} 通过` + (fail ? '  ✗ 停，修提取器' : '  ✓'));
fs.writeFileSync('eval/i-layer0-gold.json', JSON.stringify({ anchors: ANCHORS, ok, fail, generatedAt: new Date().toISOString() }, null, 1), 'utf8');
