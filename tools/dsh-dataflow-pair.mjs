#!/usr/bin/env node
/**
 * dsh-dataflow-pair.mjs —— prompt/I §5 第 2 层：A 写 × B 读 路径共指
 *
 * B 侧（7,369）不拉全量。做法：
 *   1. 收集 A 侧写路径的 basename（+ 完整归一化路径）
 *   2. 先在已缓存的 138+138 个 tarball 的 JS 里直接找（免费）
 *   3. 若不够，可用分层抽样拉 B 侧 npm 包（--sample N）
 *
 * prompt/I §4:
 *   D3 判定：B 的 JS 里读了路径 P，且 P 与 A 写的路径共指（完整路径相等，或 basename + 目录前缀都相等）
 *   只比 basename 是最弱证据 → 标 weak
 */
import fs from 'node:fs';
import path from 'node:path';
import { extractFromJs } from './dsh-js-extract.mjs';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const sigs = JSON.parse(fs.readFileSync('eval/i-signatures.json', 'utf8')).signatures;
const cand = JSON.parse(fs.readFileSync('eval/i-candidates.json', 'utf8'));
const B = cand.B;

/* ---- A 侧写路径（去噪） ---- */
// prompt/I §4「必须排除」：A 写自己的私有配置 / 临时文件；B 读的是用户传入的文件。
// 实测 63 条里大量 noise：package.json / cordis.patch.yml / LICENSE-*.txt /
// 事件名（turn/start）/ 日志字符串。必须过滤，否则 314 条边全是 package.json。
const COMMON_FILES = new Set([
  'package.json', 'package-lock.json', 'pnpm-workspace.yaml', 'cordis.patch.yml',
  'cordis.yml', 'tsconfig.json', '.gitignore', 'README.md', 'LICENSE',
]);
function isNoisePath(p) {
  if (!p || p.length < 3) return true;
  if (/^node:/.test(p)) return true;                       // node:fs/promises
  if (/^\.\/|^\.\.\//.test(p)) return true;                // 相对模块 import
  if (/^[^\/]*\.(m?js|cjs)$/i.test(p)) return true;        // ./feishu.js 之类
  if (/\s/.test(p)) return true;                           // 空格 → 句子/脚本
  if (/^[$%{)]|kill|\/n\/|null\/dev/.test(p)) return true;
  // 公开约定文件（任何人都写/读，不构成「A 的中转」）
  if (COMMON_FILES.has(p.split('/').pop())) return true;
  if (/^LICENSE|^OFL-|^NOTICE/.test(p.split('/').pop())) return true;
  // 事件名 / 状态机名（turn/start 这类）
  if (/^(turn|approval|tool|agent|assistant|user|goal)\//.test(p)) return true;
  return false;
}

const aWrites = [];
for (const s of sigs) {
  for (const w of (s.writes || [])) {
    if (!w.path) continue;
    if (isNoisePath(w.path)) continue;
    aWrites.push({ pkg: s.name, npm: s.npm, path: w.path, provenance: w.provenance, file: w.file, line: w.line });
  }
}
const uniqW = new Map();
for (const w of aWrites) uniqW.set(`${w.pkg}|${w.path}`, w);
const aWriteList = [...uniqW.values()];

console.log(`A 侧有效写路径: ${aWriteList.length} 条（${new Set(aWriteList.map(x => x.pkg)).size} 个包）`);
for (const w of aWriteList) console.log(`  ${w.pkg.padEnd(28)} ${w.provenance.padEnd(12)} ${w.path}`);

/* ---- 收集 B 侧 JS：已缓存的 tarball + dsh-pkg-js ---- */
const roots = ['data/dsh-tarballs', 'data/dsh-pkg-js'];
const bJss = [];
for (const root of roots) {
  if (!fs.existsSync(root)) continue;
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const jsDir = path.join(root, d.name, 'js');
    if (!fs.existsSync(jsDir)) continue;
    const files = fs.readdirSync(jsDir).map(f => ({ name: f, text: fs.readFileSync(path.join(jsDir, f), 'utf8') }));
    if (files.length) bJss.push({ dir: d.name, files, root });
  }
}
console.log(`B 侧可扫 JS 包: ${bJss.length} 个（缓存）`);

/* ---- 匹配 ---- */
const bNameSet = new Set(B.map(p => norm(p.npm ?? p.name)));
const pairs = [];
let scanned = 0;

for (const b of bJss) {
  // 是 B 侧吗？
  const isB = bNameSet.has(b.dir) || B.some(p => norm(p.npm ?? p.name) === b.dir);
  scanned++;
  const r = extractFromJs(b.files);
  const readPaths = [...new Set(r.reads.map(x => x.path).filter(Boolean))];
  for (const rp of readPaths) {
    for (const aw of aWriteList) {
      if (aw.pkg === b.dir) continue;                       // 同包不算跨插件
      const sameFull = rp === aw.path;
      // basename + 目录前缀都相等 → 精确；只 basename 相等 → weak
      const rBase = rp.split('/').pop();
      const aBase = aw.path.split('/').pop();
      const sameBase = rBase === aBase;
      const rDir = rp.split('/').slice(0, -1).join('/');
      const aDir = aw.path.split('/').slice(0, -1).join('/');
      if (!sameFull && !sameBase && !(rDir && aDir && rDir === aDir)) continue;
      let strength;
      if (sameFull && (aw.path.includes('/') || rp.includes('/'))) strength = 'full';
      else if (sameBase && rDir && aDir && rDir === aDir) strength = 'dir+base';
      else if (sameBase) strength = 'weak';    // 只 basename 相等（含两侧都只是裸文件名）
      else strength = 'dir-only';
      pairs.push({
        a: aw.pkg, aNpm: aw.npm, aPath: aw.path, aProvenance: aw.provenance, aFile: aw.file, aLine: aw.line,
        b: b.dir, bPath: rp, strength,
        bReadFile: rp, bReads: r.reads.filter(x => x.path === rp).slice(0, 3),
        bNet: r.net.slice(0, 3),
        bIsB: isB,
      });
    }
  }
}

const out = {
  meta: {
    generatedAt: new Date().toISOString(),
    aWritePaths: aWriteList.length,
    bScanned: bJss.length,
    bIsB: B.length,
  },
  stats: { pairs: pairs.length, byStrength: {} },
  aWriteList,
  pairs,
};
for (const p of pairs) out.stats.byStrength[p.strength] = (out.stats.byStrength[p.strength] || 0) + 1;

fs.writeFileSync('eval/i-pairs.json', JSON.stringify(out, null, 1), 'utf8');

console.log('\n===== 路径共指 =====');
console.log(`共指对数: ${pairs.length}`);
console.log(`按强度: ${JSON.stringify(out.stats.byStrength)}`);
for (const p of pairs.slice(0, 30)) {
  console.log(`  [${p.strength}] A:${p.a} ${p.aPath}  →  B:${p.b} ${p.bPath}`);
}
console.log('\n→ eval/i-pairs.json');
