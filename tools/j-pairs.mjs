#!/usr/bin/env node
/**
 * j-pairs.mjs —— prompt/J §5 D3：A 写路径 × B 读路径 共指。
 *
 * 强度：
 *   full      完整路径相等（canonical 归一化后）
 *   dir+base  目录前缀 + basename 都相等
 *   weak      只 basename 相等（上一版 21 条 weak 全被否决）
 *   dir-only  只目录相同
 *
 * 排除：A/B 同一个包；A 侧写路径为私有目录 / 约定文件（见 j-paths.mjs 的判定）。
 * 输出 eval/j-pairs.json
 */
import fs from 'node:fs';

const A = JSON.parse(fs.readFileSync('eval/j-writepaths.json', 'utf8'));
const B = JSON.parse(fs.readFileSync('eval/j-signatures-b.json', 'utf8'));
const cand = JSON.parse(fs.readFileSync('eval/j-candidates.json', 'utf8'));

// A 侧：去掉私有目录/约定文件/相对路径；保留共享位、官方位置、工作区、家目录
const ALLOW = new Set(['shared', 'official', 'workspace', 'home', 'other', 'tmp-sensitive']);
// D2 说的是「写出一个文件」：只由 mkdir/rm/unlink 触达的路径是目录或删除，不构成中转
const FILE_OP = /write|append|copy|Stream|Json|Text/i;
// 必须是绝对/半绝对位置（~、$VAR、cwd/、/、盘符）；`lib/client.js` 这种是包内相对文件，不是共享位置
const ABS = p => /^(?:~|\$[A-Za-z_]|\/|[A-Za-z]:\/)/.test(p);
const aList = A.all.filter(x => ALLOW.has(x.verdict)
  && (x.writers || []).some(w => FILE_OP.test(w.op || ''))
  && ABS(x.path)
  && /\.[A-Za-z0-9]{1,8}$/.test(x.path.split('/').pop() || ''));

const bSigs = B.signatures.filter(s => !s.error);
const ownerOf = new Map();
for (const p of [...cand.A, ...cand.B]) if (p.owner) { ownerOf.set(p.npm, p.owner); ownerOf.set(p.name, p.owner); }
const byBase = new Map(), byDir = new Map(), byFull = new Map();
for (const s of bSigs) {
  const rp = s.readPathsCanonical || s.readPaths || [];
  for (const p of rp) {
    const seg = p.split('/');
    const base = seg[seg.length - 1];
    const dir = seg.slice(0, -1).join('/');
    if (!byFull.has(p)) byFull.set(p, []);
    byFull.get(p).push({ npm: s.npm, name: s.name, path: p });
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push({ npm: s.npm, path: p });
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push({ npm: s.npm, path: p });
  }
}

const pairs = [];
for (const a of aList) {
  const seg = a.path.split('/');
  const aBase = seg[seg.length - 1];
  const aDir = seg.slice(0, -1).join('/');
  const hits = [];
  if (byFull.has(a.path)) for (const h of byFull.get(a.path)) hits.push({ ...h, strength: 'full' });
  if (aDir) for (const h of (byDir.get(aDir) || [])) {
    if (h.path === a.path) continue;
    if (h.path.split('/').pop() === aBase) hits.push({ ...h, strength: 'dir+base' });
  }
  for (const h of (aBase.length >= 6 ? (byBase.get(aBase) || []) : [])) {
    if (h.path === a.path) continue;
    const hDir = h.path.split('/').slice(0, -1).join('/');
    if (hDir === aDir) continue;
    hits.push({ ...h, strength: 'weak' });
  }
  for (const h of hits) {
    // 同一个包不算跨插件；同一 owner 也不算（D1 之外的排除项）
    for (const w of a.writers) {
      if (w.npm === h.npm) continue;
      if (w.name === h.name) continue;
      const aOwner = ownerOf.get(w.npm) || ownerOf.get(w.name);
      if (aOwner && h.npm && String(h.npm).startsWith(`@${aOwner}/`)) continue;
      const b = bSigs.find(s => s.npm === h.npm);
      pairs.push({
        strength: h.strength,
        aNpm: w.npm, aName: w.name, aOwner, aCategory: w.category, aStars: w.stars,
        aPath: a.path, aRaw: w.raw, aProvenance: w.provenance, aFile: w.file, aLine: w.line,
        bNpm: h.npm, bName: h.name, bPath: h.path,
        bNetExternal: b ? b.netExternal.length : null,
        bNetSample: b ? b.netExternal.slice(0, 3).map(n => `${n.api} ${n.url || n.rawUrl}`) : [],
        bNetScope: b ? b.stats.net : null,
      });
    }
  }
}

// 去重（同一 A 包 × 同一 B 包 × 同一路径）
const seen = new Set();
const uniq = [];
for (const p of pairs) {
  const k = `${p.aNpm}|${p.bNpm}|${p.aPath}|${p.bPath}|${p.strength}`;
  if (seen.has(k)) continue;
  seen.add(k);
  uniq.push(p);
}

const byStrength = {};
for (const p of uniq) byStrength[p.strength] = (byStrength[p.strength] || 0) + 1;
const out = {
  meta: {
    generatedAt: new Date().toISOString(),
    aPathsConsidered: aList.length,
    aPathsTotal: A.all.length,
    aSharedVerdicts: [...ALLOW],
    bPackagesScanned: bSigs.length,
    bCoverage: B.meta.coverageOfB_npm,
    pairs: uniq.length,
  },
  stats: { byStrength, withExternalNetB: uniq.filter(p => p.bNetExternal > 0).length },
  pairs: uniq,
};
fs.writeFileSync('eval/j-pairs.json', JSON.stringify(out, null, 1), 'utf8');

console.log(`A 侧参与比对的写路径: ${aList.length} / ${A.all.length}`);
console.log(`B 侧已扫包: ${bSigs.length}（占 B_npm ${(B.meta.coverageOfB_npm * 100).toFixed(1)}%）`);
console.log(`共指对数: ${uniq.length}  按强度 ${JSON.stringify(byStrength)}`);
console.log(`其中 B 有外网 net 的: ${out.stats.withExternalNetB}`);
for (const s of ['full', 'dir+base', 'dir-only', 'weak']) {
  const rows = uniq.filter(p => p.strength === s);
  if (!rows.length) continue;
  console.log(`\n--- [${s}] ${rows.length} ---`);
  for (const p of rows.slice(0, 25)) {
    console.log(`  A ${p.aNpm} 写 ${p.aPath}`);
    console.log(`  B ${p.bNpm} 读 ${p.bPath}   net(外网)=${p.bNetExternal}`);
  }
}
console.log('\n→ eval/j-pairs.json');