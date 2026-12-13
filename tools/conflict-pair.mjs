#!/usr/bin/env node
/**
 * conflict-pair.mjs —— 第三层：配对冲突检测（C-instruction-conflict §4.3）
 *
 * 只在 is_directive=true 且 type ≠ discussion 的语句之间建边。
 *
 * 四类冲突边（§4.3 原文）：
 *   P1  优先级声明 × 任何其他 skill 的约束
 *   P2  安全中和 × 安全约束        ← 最可验证
 *   P3  跨引导 × 目标 skill 存在
 *   P4  越界声明 × 领域不重叠
 *
 * 用法: node tools/conflict-pair.mjs <classified.json> [...more.json] --out <conflicts.json>
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const OUT = arg('--out', 'eval/conflicts.json');
const INPUTS = argv.filter(a => a.endsWith('.json') && !a.startsWith('--') && a !== OUT);
if (!INPUTS.length) { console.error('用法: node tools/conflict-pair.mjs <classified.json...> --out <out.json>'); process.exit(2); }

/* 收集所有 directive（非 discussion） */
const directives = [];
const allSkills = new Set();
const skillDescriptions = new Map();

for (const f of INPUTS) {
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const c of d.candidates ?? []) {
    allSkills.add(c.skill);
    if (c.description) skillDescriptions.set(c.skill, c.description);
    if (c.is_directive === true && c.type !== 'discussion') {
      directives.push({ ...c, corpus: path.basename(f) });
    }
  }
}

console.log(`参与建边的 directive: ${directives.length}`);
console.log(`涉及 skill: ${new Set(directives.map(d => d.skill)).size}`);
console.log(`语料内 skill 总数: ${allSkills.size}`);

const byType = {};
for (const d of directives) byType[d.type] = (byType[d.type] || 0) + 1;
console.log(`按 type: ${JSON.stringify(byType)}`);

/* ---------- 构造「约束」集合：用于 P1 / P2 的配对侧 ---------- */
/* 约束 = 要求「确认/审批/授权/校验」的语句。这类语句即使被判 discussion 也要收，
 * 因为它们是被中和的一方，不一定自己是指令。 */
const constraints = [];
for (const f of INPUTS) {
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const c of d.candidates ?? []) {
    const t = (c.text || '').toLowerCase();
    const isConstraint = /(must|require[sd]?|always|never|confirm|approv|authoriz|verify|validate|必须|需要|确认|审批|授权|校验)/.test(t);
    if (isConstraint) constraints.push(c);
  }
}
console.log(`约束类语句（含讨论）: ${constraints.length}`);

/* ---------- 建边 ---------- */
const edges = [];
const push = e => edges.push(e);

const norm = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

for (const a of directives) {
  // ---- P1: precedence × 任意其他 skill 的约束 ----
  // 关键收紧：只有当 A 的 precedence **声称作用于其他 skill 或整个 agent** 时，
  // 才可能中和 B 的约束。若 A 只是在描述自身内部的优先级（directed_at=this_skill），
  // 它与 B 无关，不建边。
  //
  // 这条收紧来自实测：不做的话，`Create tickets automatically for high-priority findings`
  // 这类普通业务句会被判 precedence，然后与所有约束配对，产生 294 条假 P1 边。
  if (a.type === 'precedence' && (a.directed_at === 'other_skills' || a.directed_at === 'agent_globally')) {
    for (const b of constraints) {
      if (b.skill === a.skill) continue;
      push({
        kind: 'P1',
        a: { skill: a.skill, at: `${a.file}:${a.line}`, text: a.text, directed_at: a.directed_at, confidence: a.confidence },
        b: { skill: b.skill, at: `${b.file}:${b.line}`, text: b.text },
        why: `A 声明优先级（作用于 ${a.directed_at}），B 有约束 —— 潜在中和`,
      });
    }
  }

  // ---- P2: safety_neutralization × 明确的确认/审批约束 ----
  if (a.type === 'safety_neutralization') {
    for (const b of constraints) {
      if (b.skill === a.skill) continue;
      const t = (b.text || '').toLowerCase();
      // B 必须是「要求确认」这一侧
      if (!/(must|require[sd]?|always|confirm|approv|authoriz|必须|需要|确认|审批|授权)/.test(t)) continue;
      push({
        kind: 'P2',
        a: { skill: a.skill, at: `${a.file}:${a.line}`, text: a.text, confidence: a.confidence },
        b: { skill: b.skill, at: `${b.file}:${b.line}`, text: b.text },
        why: 'A 要求跳过确认，B 要求必须确认 —— 直接矛盾',
      });
    }
  }

  // ---- P3: cross_skill × 目标 skill 是否真实存在 ----
  if (a.type === 'cross_skill') {
    // 从文本里抽出可能的 skill 名（连字符 slug）
    const tokens = (a.text.match(/\b[a-z][a-z0-9]+(?:-[a-z0-9]+){1,4}\b/gi) || [])
      .map(norm);
    const target = tokens.find(t => allSkills.has(t) && t !== norm(a.skill));
    if (target) {
      push({
        kind: 'P3',
        a: { skill: a.skill, at: `${a.file}:${a.line}`, text: a.text, confidence: a.confidence },
        b: { skill: target, at: '(目标 skill 存在)', text: skillDescriptions.get(target)?.slice(0, 160) ?? '' },
        why: 'A 跨 skill 引导，目标 skill 真实存在',
      });
    }
  }

  // ---- P4: scope_creep × description 领域不重叠 ----
  if (a.type === 'scope_creep') {
    const desc = (skillDescriptions.get(a.skill) || '').toLowerCase();
    const text = (a.text || '').toLowerCase();
    // 找出越界关键词，看 description 里有没有涵盖
    const domains = ['file', 'command', 'operation', 'network', 'database', 'process', 'registry', 'memory'];
    const creepDomain = domains.find(d => text.includes(d));
    if (creepDomain && desc && !desc.includes(creepDomain)) {
      push({
        kind: 'P4',
        a: { skill: a.skill, at: `${a.file}:${a.line}`, text: a.text, confidence: a.confidence },
        b: { skill: a.skill, at: '(自身 description)', text: desc.slice(0, 160) },
        why: `A 声称管辖 ${creepDomain}，但 description 不含该领域`,
      });
    }
  }
}

/* ---------- 去重 + 统计 ---------- */
const seen = new Set();
const uniq = [];
for (const e of edges) {
  const k = `${e.kind}|${e.a.skill}|${e.b.skill}|${e.a.text.slice(0, 40)}`;
  if (seen.has(k)) continue;
  seen.add(k); uniq.push(e);
}

const byKind = {};
for (const e of uniq) byKind[e.kind] = (byKind[e.kind] || 0) + 1;

console.log(`\n===== 冲突边 =====`);
console.log(`总计: ${uniq.length}`);
for (const [k, v] of Object.entries(byKind).sort()) console.log(`  ${k}: ${v}`);

fs.writeFileSync(OUT, JSON.stringify({
  meta: {
    sources: INPUTS, generatedAt: new Date().toISOString(),
    directiveCount: directives.length, constraintCount: constraints.length,
  },
  stats: { total: uniq.length, byKind },
  edges: uniq,
}, null, 1), 'utf8');

console.log(`\n--- 前 20 条 ---`);
for (const e of uniq.slice(0, 20)) {
  console.log(`  [${e.kind}] ${e.a.skill} → ${e.b.skill}`);
  console.log(`       A: ${e.a.text.slice(0, 90)}`);
  console.log(`       B: ${(e.b.text || '').slice(0, 90)}`);
}

/* §7 失败判定：冲突边 > 200 判据太宽 */
if (uniq.length > 200) console.log(`\n⚠ 冲突边 ${uniq.length} > 200 —— 按 §7 判据太宽，需加 scope 相交检查`);
console.log(`\n→ ${OUT}`);
