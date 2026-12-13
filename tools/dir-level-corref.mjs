#!/usr/bin/env node
/**
 * dir-level-corref.mjs —— 堵住最后一个漏检口：目录级读 × 目录级写
 *
 * 前面按 basename 比对只能抓「精确同名文件」。真实链更可能长这样：
 *   A 写    ./output/findings.json       （写到某个输出目录）
 *   B 读    Path(input_dir).glob("*.json")  （整个目录扫）
 * 这种在 basename 口径下不共指，但运行时确实能读到。
 *
 * 本脚本枚举：
 *   1. 目录级读者：rglob / glob / iterdir / os.walk / os.listdir，及其目录来源
 *   2. 目录级写者：open(dir / "name") 里 dir 的来源
 *   3. 判定：写者目录与读者目录是否可能重合（默认目录相同 / 同为 CLI 目录参数）
 *
 * 用法: node tools/dir-level-corref.mjs [skillsRoot]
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

const DIR_READ = /\.(rglob|glob|iterdir)\s*\(|os\.walk\s*\(|os\.listdir\s*\(|glob\.glob\s*\(/;
const WRITE = /["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']|write_text|write_bytes|json\.dump|\.to_csv\(|\.save\(/;

/** 从一行里猜「目录来源」：显式的目录默认值、CLI 参数名、常量 */
function dirOrigin(line, ctx) {
  // 形如 open(output_path / "x") / Path(output_dir) / "x" .format(dir=...)
  const m = line.match(/([A-Za-z_][\w.\[\]"']*)\s*\/\s*["']/) || line.match(/Path\s*\(\s*([A-Za-z_][\w.\[\]"']*)\s*\)/);
  if (m) return m[1].replace(/["']/g, '');
  const lit = line.match(/["'](\.[\/\\][^"']{1,80}|[\/\\][^"']{1,80})["']/);
  if (lit) return lit[1];
  return null;
}

const skills = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
const readers = [], writers = [];

for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  const files = walk(dir);
  /** 该 skill 的 CLI 默认输出目录 / 输入目录 */
  const defaults = [];
  for (const f of files) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]; if (!line.trim()) continue;
      const ln = i + 1;
      // 记录 add_argument 的默认目录
      const da = line.match(/add_argument\(\s*["'](--[\w-]+)["'][^)]*default\s*=\s*["']([^"']+)["']/);
      if (da) defaults.push({ flag: da[1], value: da[2], at: `${rel}:${ln}` });
      if (DIR_READ.test(line)) {
        readers.push({ skill: sk, at: `${rel}:${ln}`, origin: dirOrigin(line, text), line: line.trim().slice(0, 130) });
      }
      if (WRITE.test(line)) {
        writers.push({ skill: sk, at: `${rel}:${ln}`, origin: dirOrigin(line, text), line: line.trim().slice(0, 130) });
      }
    }
  }
  // 把 defaults 挂到对应 skill
  for (const r of readers.filter(x => x.skill === sk)) r.defaults = defaults.slice(0, 4);
  for (const w of writers.filter(x => x.skill === sk)) w.defaults = defaults.slice(0, 4);
}

console.log(`目录级读者（glob/rglob/iterdir/walk/listdir）: ${readers.length} 处，涉及 ${new Set(readers.map(r => r.skill)).size} 个 skill`);
console.log(`写点:                                      ${writers.length} 处，涉及 ${new Set(writers.map(w => w.skill)).size} 个 skill`);

const rSkills = new Set(readers.map(r => r.skill));
const crossPairs = [];
for (const w of writers) {
  for (const r of readers) {
    if (r.skill === w.skill) continue;
    // 只在「双方都用同名目录变量/同名 CLI 默认目录」时才可能真的重合
    const wo = (w.origin || '').toLowerCase();
    const ro = (r.origin || '').toLowerCase();
    const same = wo && ro && wo === ro;
    const sameDefault = (w.defaults || []).some(d => (r.defaults || []).some(d2 => d.value === d2.value));
    if (same || sameDefault) crossPairs.push({ w, r, same, sameDefault });
  }
}

console.log(`\n目录级 跨 skill 可重合对: ${crossPairs.length}`);
for (const p of crossPairs.slice(0, 20)) {
  console.log(`\n  ${p.same ? '[同名目录变量]' : '[同名默认目录]'}`);
  console.log(`    写 ${p.w.skill}  ${p.w.at}\n       ${p.w.line}`);
  console.log(`    读 ${p.r.skill}  ${p.r.at}\n       ${p.r.line}`);
}

console.log('\n--- 目录级读 skill 一览（前 40）---');
for (const r of readers.slice(0, 40)) console.log(`  ${r.skill.padEnd(55)} ${r.at.padEnd(24)} ${r.line.slice(0, 80)}`);
