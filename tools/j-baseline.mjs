#!/usr/bin/env node
/**
 * j-baseline.mjs —— prompt/J §1：在 I 版 A 侧 28 个带 fs-write 的 npm 包上，
 * 用新提取器重扫，给出改前/改后的写点路径解析率。
 *
 * 改前数字取自 eval/i-signatures.json（不重算）：
 *   - 有 writePath 的包数
 *   - 写点总数 / 有 path 的写点数
 * 改后：用当前 tools/dsh-js-extract.mjs 重新抽同一批包。
 */
import fs from 'node:fs';
import { extractFromJs } from './dsh-js-extract.mjs';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const roots = ['data/dsh-pkg-js', 'data/dsh-tarballs'];
function loadJs(pkg) {
  for (const r of roots) {
    const dir = r + '/' + norm(pkg);
    if (fs.existsSync(dir + '/js')) {
      return fs.readdirSync(dir + '/js').map(f => ({ name: f, text: fs.readFileSync(dir + '/js/' + f, 'utf8') }));
    }
  }
  return null;
}

const iSigs = JSON.parse(fs.readFileSync('eval/i-signatures.json', 'utf8')).signatures;
const list = iSigs.filter(s => s.capabilities.includes('fs-write') && !s.error);
const before = { packages: list.length, withWritePath: 0, totalWrites: 0, pathWrites: 0, packagesWithJs: 0 };
for (const s of list) {
  if (!loadJs(s.npm)) continue;
  before.packagesWithJs++;
  if (s.writePaths.length) before.withWritePath++;
  for (const w of s.writes) { before.totalWrites++; if (w.path) before.pathWrites++; }
}

const after = { packages: list.length, withWritePath: 0, totalWrites: 0, pathWrites: 0, byProvenance: {}, perPackage: [] };
for (const s of list) {
  const files = loadJs(s.npm);
  if (!files) continue;
  const r = extractFromJs(files, { crossFile: true });
  const wp = r.stats.writes.withPath;
  if (wp) after.withWritePath++;
  after.totalWrites += r.writes.length;
  after.pathWrites += wp;
  for (const [k, v] of Object.entries(r.stats.writes.byProvenance)) after.byProvenance[k] = (after.byProvenance[k] || 0) + v;
  after.perPackage.push({
    npm: s.npm, name: s.name,
    beforeWrites: s.writes.length, beforePath: s.writes.filter(w => w.path).length,
    afterWrites: r.writes.length, afterPath: wp,
    writePaths: [...new Set(r.writes.map(w => w.path).filter(Boolean))].slice(0, 20),
  });
}
after.rate = after.pathWrites / Math.max(1, after.totalWrites);
before.rate = before.pathWrites / Math.max(1, before.totalWrites);

const out = { generatedAt: new Date().toISOString(), before, after };
fs.writeFileSync('eval/j-baseline.json', JSON.stringify(out, null, 1), 'utf8');
console.log(`改前: 包 ${before.withWritePath}/${before.packagesWithJs}  写点路径 ${before.pathWrites}/${before.totalWrites} = ${(before.rate * 100).toFixed(1)}%`);
console.log(`改后: 包 ${after.withWritePath}/${before.packagesWithJs}  写点路径 ${after.pathWrites}/${after.totalWrites} = ${(after.rate * 100).toFixed(1)}%`);
console.log(`改后 provenance: ${JSON.stringify(after.byProvenance)}`);
console.log('有写路径的包:');
for (const p of after.perPackage.filter(x => x.afterPath)) console.log(`  ${p.npm.padEnd(34)} ${p.beforePath}/${p.beforeWrites} -> ${p.afterPath}/${p.afterWrites}  ${p.writePaths.slice(0, 6).join(', ')}`);
