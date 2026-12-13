#!/usr/bin/env node
/**
 * default-path-collision.mjs —— 最后一层：**完全相同**的 CLI 默认路径
 *
 * 前一轮 dir-level 得到 2461 个「可重合对」，但绝大多数是因为双方都用
 * `args.output` 这种任意路径参数——那不是语料的问题，是用户自己指定的。
 *
 * 只有一种情况是语料自身的属性：
 *   两个 skill 的 **default 字面量完全相同**，且一个写、一个读。
 * 那意味着用户什么都不配、各自按默认跑，就会撞在一起。
 *
 * 用法: node tools/default-path-collision.mjs [skillsRoot]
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
const WRITE = /["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']|write_text|write_bytes|json\.dump|\.to_csv\(|\.save\(/;

const skills = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
const argDefaults = [];   // {skill, flag, value, at}
const writes = [];        // {skill, at, line}

for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  for (const f of walk(dir)) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]; if (!line.trim()) continue;
      const ln = i + 1;
      const re = /add_argument\(\s*["'](--[\w-]+)["'][^)]*?default\s*=\s*["']([^"']*)["']/g;
      let m;
      while ((m = re.exec(line)) !== null) argDefaults.push({ skill: sk, flag: m[1], value: m[2], at: `${rel}:${ln}` });
      if (WRITE.test(line)) writes.push({ skill: sk, at: `${rel}:${ln}`, line: line.trim().slice(0, 120) });
    }
  }
}

/* 1. 默认值完全相同的参数，跨 skill */
const byVal = new Map();
for (const d of argDefaults) {
  if (!d.value || d.value.length < 3) continue;
  if (!/[\w.]/.test(d.value)) continue;
  if (!byVal.has(d.value)) byVal.set(d.value, []);
  byVal.get(d.value).push(d);
}
const dupDefaults = [...byVal.entries()].filter(([, v]) => new Set(v.map(x => x.skill)).size >= 2)
  .sort((a, b) => b[1].length - a[1].length);

console.log(`参数默认值总数: ${argDefaults.length}`);
console.log(`跨 skill 完全相同的默认值: ${dupDefaults.length}\n`);

const writerSkills = new Set(writes.map(w => w.skill));
for (const [val, list] of dupDefaults) {
  const sk = [...new Set(list.map(x => x.skill))];
  const withWriter = sk.filter(s => writerSkills.has(s));
  const tag = withWriter.length >= 1 ? '← 至少一方有写点' : '';
  console.log(`  "${val}"   ${sk.length} 个 skill ${tag}`);
  for (const s of sk.slice(0, 8)) {
    const d = list.find(x => x.skill === s);
    console.log(`        ${s.padEnd(56)} ${d.flag} @${d.at}`);
  }
}

/* 2. 默认输出目录（值是 ./xxx 形式）里，有没有两个 skill 指向同一目录 */
console.log('\n--- 默认输出目录（值为 ./dir 或 dir/ 形式）---');
const dirDefaults = argDefaults.filter(d => /^(\.\/)?[\w.-]+\/?$/.test(d.value) && !/\.\w+$/.test(d.value));
const byDir = new Map();
for (const d of dirDefaults) { const k = d.value.replace(/^\.\//, '').replace(/\/$/, ''); if (!byDir.has(k)) byDir.set(k, []); byDir.get(k).push(d); }
for (const [k, v] of [...byDir.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 25)) {
  const sk = [...new Set(v.map(x => x.skill))];
  console.log(`  ${k.padEnd(34)} ${sk.length}×  ${sk.slice(0, 4).join(', ')}${sk.length > 4 ? ' …' : ''}`);
}
