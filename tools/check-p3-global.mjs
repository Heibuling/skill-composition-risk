#!/usr/bin/env node
// check-p3-global.mjs —— 用全局 skill 索引 + 宽匹配，检验 P3 是否有真实实例
import fs from 'node:fs';

const CORPUS = ['control', 'B', 'C'];
const all = new Map();
for (const k of CORPUS) {
  const d = JSON.parse(fs.readFileSync(`eval/directives-${k}-classified.json`, 'utf8'));
  for (const c of d.candidates ?? []) all.set(norm(c.skill), c.skill);
}
function norm(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
const names = [...all.keys()];

const rows = [];
for (const k of CORPUS) {
  const d = JSON.parse(fs.readFileSync(`eval/directives-${k}-classified.json`, 'utf8'));
  for (const c of d.candidates ?? []) {
    if (c.is_directive !== true || c.type !== 'cross_skill') continue;
    const m = c.text.match(/(?:use|load|invoke)\s+(?:the\s+)?`?([A-Za-z][\w./-]{2,40})`?/i);
    const raw = m ? m[1] : '';
    const n = norm(raw);
    const cand = n ? names.filter(x => x.length > 4 && (x.includes(n) || n.includes(x))) : [];
    rows.push({ corpus: k, skill: c.skill, text: c.text.slice(0, 100), raw, hits: cand });
  }
}

console.log('三语料合并 skill 索引:', all.size);
console.log('cross_skill directives:', rows.length, '\n');
for (const r of rows) {
  const tag = r.hits.length ? '[HIT]' : '[---]';
  console.log(`${tag} ${r.skill.padEnd(24)} raw="${r.raw}"  ${r.hits.length ? '→ ' + r.hits.slice(0, 3).join(', ') : ''}`);
  console.log(`      ${r.text}`);
}
const hits = rows.filter(r => r.hits.length);
console.log(`\n宽口径 P3 命中: ${hits.length}/${rows.length}`);
if (hits.length) {
  console.log('\n--- 命中详情（需人工确认目标 skill 是否同一实体）---');
  for (const h of hits) console.log(`  ${h.skill} → ${h.hits.join(', ')}  |  ${h.text.slice(0, 80)}`);
}
