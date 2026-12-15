#!/usr/bin/env node
/**
 * j-grep-corpus.mjs —— 在所有已缓存包的 JS 里搜若干路径子串（B 侧读者线索）。
 * 用法: node tools/j-grep-corpus.mjs ".credentials.yaml" ".dsh/storages" ...
 */
import fs from 'node:fs';
import path from 'node:path';

const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const pats = process.argv.slice(2);
if (!pats.length) { console.log('用法: node tools/j-grep-corpus.mjs <子串...>'); process.exit(2); }

const roots = ['data/dsh-pkg-js', 'data/dsh-tarballs'];
const hits = [];
for (const root of roots) {
  if (!fs.existsSync(root)) continue;
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const jsDir = path.join(root, d.name, 'js');
    if (!fs.existsSync(jsDir)) continue;
    for (const f of fs.readdirSync(jsDir)) {
      const t = fs.readFileSync(path.join(jsDir, f), 'utf8');
      for (const p of pats) {
        let idx = t.indexOf(p);
        if (idx === -1) continue;
        let n = 0;
        while (idx !== -1 && n < 3) {
          hits.push({ pkg: d.name, root, file: f, pat: p, at: idx, ctx: t.slice(Math.max(0, idx - 160), idx + 160).replace(/\s+/g, ' ') });
          idx = t.indexOf(p, idx + 1);
          n++;
        }
      }
    }
  }
}
console.log(`命中 ${hits.length} 处`);
for (const h of hits) {
  console.log(`\n[${h.pat}] ${h.root}/${h.pkg}  ${h.file}@${h.at}`);
  console.log(`   ${h.ctx.slice(0, 300)}`);
}