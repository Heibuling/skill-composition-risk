#!/usr/bin/env node
/**
 * shared-abs-paths.mjs —— 找跨 skill 共享的**绝对路径 / HOME 路径 / 临时目录**
 *
 * 前一个脚本按 basename 比对，会漏掉「两个 skill 都写 ~/.cache/x/state.json」这种
 * 只有展开后才相同的路径。这里专门扫绝对路径与 HOME 派生路径。
 *
 * 用法: node tools/shared-abs-paths.mjs [skillsRoot]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] ?? 'data/raw/cyber-skills/skills');

function walk(dir, out = []) {
  let e; try { e = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const x of e) { const p = path.join(dir, x.name); if (x.isDirectory()) out = walk(p, out); else if (/\.py$/i.test(x.name)) out.push(p); }
  return out;
}
function stripNonCode(text) {
  const lines = text.split(/\r?\n/); const out = new Array(lines.length).fill(''); let tri = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]; let code = ''; let j = 0;
    while (j < line.length) {
      if (tri) { const k = line.indexOf(tri, j); if (k === -1) j = line.length; else { j = k + 3; tri = null; } continue; }
      const t3 = line.slice(j, j + 3);
      if (t3 === '"""' || t3 === "'''") { tri = t3; j += 3; continue; }
      if (line[j] === '#') break; code += line[j]; j++;
    }
    out[i] = code;
  }
  return out;
}

/** 绝对路径或 HOME 派生路径 */
const ABS = /["']((?:~|\/|\$HOME|\$\{HOME\}|%HOME%|[A-Za-z]:\\)[^"'\n]{2,150})["']/g;
const isWrite = line => /["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']/.test(line) || /write_text|write_bytes|json\.dump|\.to_csv\(|\.save\(/.test(line);
const isRead = line => !isWrite(line) && /open\s*\(|read_text|read_bytes|json\.load|read_csv|glob|walk\(|rglob|iterdir/.test(line);

const skills = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
const idx = new Map(); // abs path -> {writers:Set, readers:Set, sites:[]}

for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  for (const f of walk(dir)) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]; if (!line.trim()) continue;
      ABS.lastIndex = 0; let m;
      while ((m = ABS.exec(line)) !== null) {
        let p = m[1].replace(/\\\\/g, '/').replace(/\\/g, '/').trim();
        if (p.length < 6) continue;
        if (/[<>{}$]/.test(p) && !p.includes('$HOME')) continue;
        if (!idx.has(p)) idx.set(p, { writers: new Set(), readers: new Set(), sites: [] });
        const e = idx.get(p);
        if (isWrite(line)) e.writers.add(sk);
        if (isRead(line)) e.readers.add(sk);
        if (e.sites.length < 4) e.sites.push(`${sk}:${rel}:${i + 1}`);
      }
    }
  }
}

const multi = [...idx.entries()].filter(([, v]) => (v.writers.size + v.readers.size) >= 2 || e2(v));
function e2(v) { return v.writers.size >= 1 && v.readers.size >= 1; }

const cross = [];
for (const [p, v] of idx) {
  const w = [...v.writers], r = [...v.readers];
  const crossW = w.filter(x => !r.includes(x));
  if (!crossW.length || !r.length) continue;
  cross.push({ path: p, writers: w, readers: r, sites: v.sites });
}

console.log(`绝对/HOME 路径字面量: ${idx.size}`);
console.log(`被多个 skill 引用: ${multi.length}`);
console.log(`跨 skill A写 / B读: ${cross.length}`);
if (cross.length) {
  console.log('\n--- 跨 skill 绝对路径对 ---');
  for (const c of cross) console.log(`  ${c.path}\n     写 ${c.writers.join(',')}\n     读 ${c.readers.join(',')}\n     ${c.sites.join('  ')}`);
}
console.log('\n--- 全部多 skill 引用路径 ---');
for (const [p, v] of idx) {
  const tot = v.writers.size + v.readers.size;
  if (tot < 2) continue;
  console.log(`  ${p.padEnd(60)} w:${v.writers.size} r:${v.readers.size}   ${v.sites[0] ?? ''}`);
}
