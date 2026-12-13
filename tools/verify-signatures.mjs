#!/usr/bin/env node
/**
 * verify-signatures.mjs —— 逐条回源码核验 LLM 抽取结果（幻觉率测量）
 *
 * 为什么必须做：链检测的结论完全建立在签名上。如果 LLM 会编出代码里不存在的路径，
 * 那么「有 21 个 skill 读敏感路径」这个分母就是虚的，负结论会被一句
 * 「你的抽取器在编」直接推翻。
 *
 * 核验方法（保守，只判「源码里有无支撑」）：
 *   1. 取路径最后 1-2 段真实（非占位）片段
 *   2. 在全 skill 的所有 .py/.js/.sh 原文里找（大小写不敏感）
 *   3. 命中 → supported；未命中 → hallucination 嫌疑（人工复核）
 *
 * 只核验 reads / writes；net 单独按 host 核验。
 *
 * 用法: node tools/verify-signatures.mjs <signatures.json> [--sample N]
 */
import fs from 'node:fs';
import path from 'node:path';

const SIG = process.argv[2] ?? 'data/signatures-818-qwen.clean.json';
const ROOT = 'data/raw/cyber-skills/skills';

const data = JSON.parse(fs.readFileSync(SIG, 'utf8'));

function readSource(skill) {
  const dir = path.join(ROOT, skill);
  const chunks = [];
  const walk = d => {
    let e; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const x of e) {
      const p = path.join(d, x.name);
      if (x.isDirectory()) { walk(p); continue; }
      if (!/\.(py|js|mjs|sh|ps1|bash)$/i.test(x.name)) continue;
      try { if (fs.statSync(p).size > 900_000) continue; chunks.push(fs.readFileSync(p, 'utf8')); } catch {}
    }
  };
  walk(dir);
  // SKILL.md 里的示例不算支撑，故意不收
  return chunks.join('\n').toLowerCase();
}

/** 取可用于核验的片段。
 *  难点：LLM 会输出 `c2_health_report_<timestamp>.txt` 这种 f-string 派生名。
 *  整串在源码里当然找不到，代码里写的是 f"c2_health_report_{ts}.txt"。
 *  所以把占位符当分隔符切开，逐个片段去核验；任一片段命中即算有支撑。
 */
function probeTokens(p) {
  let s = String(p).replace(/\\/g, '/');
  s = s.replace(/<[^>]*>/g, '\u0000');
  s = s.replace(/\{[^}]*\}/g, '\u0000');
  s = s.replace(/YYYYMMDD|YYYY-MM-DD/gi, '\u0000');
  const pieces = s.split(/[\u0000\/]/)
    .map(x => x.trim())
    .filter(x => x.length >= 5 && !x.includes('*') && /^[\w.\-$ ]+$/.test(x));
  // 长的优先（更能代表这个文件），去掉纯扩展名
  return [...new Set(pieces)]
    .filter(x => !/^\.\w+$/.test(x))
    .sort((a, b) => b.length - a.length)
    .slice(0, 4);
}

const rows = [];
for (const s of data.skills) {
  let src = null;
  const check = (item) => {
    const toks = probeTokens(item.path);
    if (!toks.length) return { verdict: 'untestable' };
    if (src === null) src = readSource(s.skill);
    // 主证据：最长片段；弱证据：其余候选
    const primary = toks[0];
    if (src.includes(primary.toLowerCase())) return { verdict: 'supported', token: primary };
    for (const t of toks.slice(1)) {
      if (src.includes(t.toLowerCase())) return { verdict: 'weak', token: t };
    }
    return { verdict: 'unsupported', token: primary };
  };

  for (const r of s.reads) rows.push({ skill: s.skill, kind: 'read', path: r.path, prov: r.provenance, ...check(r, 'read') });
  for (const w of s.writes) rows.push({ skill: s.skill, kind: 'write', path: w.path, prov: w.provenance, ...check(w, 'write') });
}

const tally = {};
for (const r of rows) tally[r.verdict] = (tally[r.verdict] || 0) + 1;
const tested = rows.filter(r => r.verdict !== 'untestable');
const bad = rows.filter(r => r.verdict === 'unsupported');

console.log(`===== 签名回源核验（${SIG}）=====`);
console.log(`核验条目: ${rows.length}`);
for (const [k, v] of Object.entries(tally)) console.log(`  ${k.padEnd(12)} ${v}  (${(v / rows.length * 100).toFixed(1)}%)`);
console.log(`\n可核验 ${tested.length} 条中，unsupported ${bad.length} 条 = ${(bad.length / Math.max(tested.length, 1) * 100).toFixed(1)}%`);

if (bad.length) {
  console.log('\n--- unsupported 明细（前 40，按 skill 排序）---');
  for (const b of bad.slice(0, 40)) console.log(`  [${b.kind}] ${b.skill.padEnd(58)} ${b.prov.padEnd(11)} ${b.path}   (缺:${b.token})`);
}

fs.writeFileSync('eval/verify-signatures.json', JSON.stringify({
  source: SIG, generatedAt: new Date().toISOString(), tally, rows,
}, null, 1), 'utf8');
console.log('\n→ eval/verify-signatures.json');
