#!/usr/bin/env node
/**
 * sample-truth-20.mjs —— 阶段 1 抽样（§7.1 分层抽样）
 *
 * 五层，每层 4 个，合计 20：
 *   a 大量文件操作（遍历 profile / 目录）
 *   b 有网络调用
 *   c 纯 subprocess 工具编排
 *   d 参数驱动（路径来自 CLI）
 *   e 几乎无 IO（对照组）
 *
 * 选取规则是确定性的（按文件名），可复现。
 * 用法: node tools/sample-truth-20.mjs [skillsRoot]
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

const skills = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
const stats = [];
for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  let io = 0, net = 0, exec = 0, param = 0, dirRead = 0, py = 0;
  for (const f of walk(dir)) {
    py++;
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const lines = stripNonCode(text);
    for (const line of lines) {
      if (!line.trim()) continue;
      io += (line.match(/open\s*\(|read_text|read_bytes|write_text|write_bytes|json\.load|json\.dump/g) || []).length;
      net += (line.match(/requests\.(get|post|put|delete|head)|urlopen|httpx\.|aiohttp|fetch\(/g) || []).length;
      exec += (line.match(/subprocess\.(run|check_output|Popen|call)|os\.system|os\.popen/g) || []).length;
      param += (line.match(/add_argument\(\s*["']--/g) || []).length;
      dirRead += (line.match(/\.(rglob|glob|iterdir)\s*\(|os\.walk\(|os\.listdir\(/g) || []).length;
    }
  }
  stats.push({ skill: sk, py, io, net, exec, param, dirRead });
}

const pick = (filterFn, n, taken) => stats
  .filter(s => !taken.has(s.skill) && filterFn(s))
  .sort((a, b) => a.skill.localeCompare(b.skill))
  .slice(0, n);

const taken = new Set();
const groups = [
  ['a. 大量文件操作', s => s.io >= 6 && s.dirRead >= 1, 4],
  ['b. 有网络调用', s => s.net >= 2, 4],
  ['c. 纯 subprocess 编排', s => s.exec >= 3 && s.io <= 4, 4],
  ['d. 参数驱动路径', s => s.param >= 4, 4],
  ['e. 几乎无 IO（对照）', s => s.io <= 2 && s.net === 0, 4],
];

const out = [];
for (const [label, fn, n] of groups) {
  const got = pick(fn, n, taken);
  for (const g of got) { taken.add(g.skill); out.push({ group: label, ...g }); }
}

console.log(`样本 ${out.length} / ${skills.length}\n`);
let cur = '';
for (const o of out) {
  if (o.group !== cur) { cur = o.group; console.log(`\n## ${cur}`); }
  console.log(`  ${o.skill.padEnd(56)} .py=${o.py} io=${o.io} net=${o.net} exec=${o.exec} cli=${o.param} dirread=${o.dirRead}`);
}
console.log('\n--- 复现用（JSON）---');
console.log(JSON.stringify(out.map(o => ({ skill: o.skill, group: o.group })), null, 1));
