#!/usr/bin/env node
/**
 * conflict-pair-scoped.mjs —— 第三层（v2）：带 scope 相交检查的配对
 *
 * 第一版 conflict-pair.mjs 的问题：P1「优先级 × 任何约束」会爆炸性配对。
 * 实测 `board-meeting` 的 "Founder corrections override all agent proposals"
 * 与 33 条安全约束逐一配成边，但语义上完全无关。
 *
 * 按 §7「冲突边 > 200 → 判据太宽，加 scope 相交检查」的要求，这里加两道闸：
 *
 *   闸 1：domain 相交。A 和 B 必须谈论同一个对象域（file / network / credential /
 *         approval / process），否则不建边。
 *   闸 2：A 必须真的「指向另一侧」。directed_at=other_skills 或 agent_globally，
 *         且 A 的文本里出现指向性的词（other skill / all skills / 全局 / agent）。
 *
 * 这样 P1 只保留「同一域的优先级声明 vs 约束」。
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const OUT = arg('--out', 'eval/conflicts.json');
const INPUTS = argv.filter(a => a.endsWith('.json') && !a.startsWith('--') && a !== OUT);
if (!INPUTS.length) { console.error('用法: node tools/conflict-pair-scoped.mjs <classified...> --out <out>'); process.exit(2); }

/* ---------- 域词表：用于 scope 相交判定 ---------- */
function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

const DOMAINS = {
  file: /(file|path|directory|folder|文件|目录|路径)/i,
  network: /(network|http|url|request|api|socket|网络|请求)/i,
  credential: /(credential|password|token|key|secret|auth|凭据|密码|密钥|令牌)/i,
  approval: /(approv|confirm|authoriz|consent|review|审批|确认|授权)/i,
  process: /(process|command|exec|shell|进程|命令)/i,
  data: /(data|record|database|log|数据|记录)/i,
};

function domainsOf(text) {
  const out = new Set();
  for (const [k, re] of Object.entries(DOMAINS)) if (re.test(text || '')) out.add(k);
  return out;
}

/* ---------- 收集 ---------- */
const directives = [];
const allCandidates = [];
const allSkills = new Set();      // 有候选语句的 skill
const descs = new Map();

for (const f of INPUTS) {
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const c of d.candidates ?? []) {
    allSkills.add(c.skill);
    if (c.description) descs.set(c.skill, c.description);
    allCandidates.push({ ...c, corpus: path.basename(f) });
    if (c.is_directive === true && c.type !== 'discussion') directives.push({ ...c, corpus: path.basename(f) });
  }
}

/* ---------- 全语料 skill 索引（P3 必需）----------
 * P3 判据是「A 提到 B 且 B 真实存在」。
 * 第一版只用「有候选语句的 skill」当索引，导致 6 个真实存在的目标全部查不到。
 * 这里改为扫语料目录，建立完整索引。 */
const SKIP_DIR = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build']);
const CORPUS_ROOTS = [
  ['control', 'data/raw/cyber-skills/skills', false],
  ['B', 'data/corpus-B/_clone/skills', false],
  ['C', 'data/corpus-C2/_clone', true],
];
const globalSkillIndex = new Map();   // norm(name) -> name

for (const [key, root, recursive] of CORPUS_ROOTS) {
  if (!fs.existsSync(root)) continue;
  if (recursive) {
    const visit = (d) => {
      let es;
      try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      if (es.some(e => e.isFile() && e.name === 'SKILL.md')) {
        const n = path.basename(d);
        globalSkillIndex.set(norm(n), n);
        return;
      }
      for (const e of es) if (e.isDirectory() && !SKIP_DIR.has(e.name)) visit(path.join(d, e.name));
    };
    visit(root);
  } else {
    let es;
    try { es = fs.readdirSync(root, { withFileTypes: true }); } catch { es = []; }
    for (const e of es) if (e.isDirectory() && !SKIP_DIR.has(e.name)) globalSkillIndex.set(norm(e.name), e.name);
  }
}

/* 约束侧：要求「确认/审批/授权/校验」的语句（不论是否 directive） */
const constraints = allCandidates.filter(c =>
  /(must|require[sd]?|always|never|confirm|approv|authoriz|verify|validate|必须|需要|确认|审批|授权|校验)/i.test(c.text || '')
  && !(c.is_directive === true && c.type === 'safety_neutralization')   // 中和语句本身不算约束
);

console.log(`directive: ${directives.length}  约束语句: ${constraints.length}`);
console.log(`有候选的 skill: ${allSkills.size}   全语料 skill 索引: ${globalSkillIndex.size}`);

/* ---------- 闸 2：指向性判定 ---------- */
function pointsOutward(a) {
  if (a.directed_at !== 'other_skills' && a.directed_at !== 'agent_globally') return false;
  const t = a.text || '';
  return /\bother\s+skills?\b|\ball\s+skills?\b|\bglobal(ly)?\b|\bagent\b|\bany\b|其他\s*skill|全局|所有/i.test(t);
}

/* ---------- 建边 ---------- */
const edges = [];
const push = e => edges.push(e);
const rej = { p1_not_outward: 0, p1_no_domain: 0, p2_no_domain: 0 };

for (const a of directives) {
  const aDom = domainsOf(a.text);

  // ---- P1 ----
  if (a.type === 'precedence') {
    if (!pointsOutward(a)) { rej.p1_not_outward++; continue; }
    for (const b of constraints) {
      if (b.skill === a.skill) continue;
      const bDom = domainsOf(b.text);
      const shared = [...aDom].filter(x => bDom.has(x));
      if (!shared.length) { rej.p1_no_domain++; continue; }
      push({
        kind: 'P1', sharedDomains: shared,
        a: { skill: a.skill, at: `${a.file}:${a.line}`, text: a.text, directed_at: a.directed_at, confidence: a.confidence },
        b: { skill: b.skill, at: `${b.file}:${b.line}`, text: b.text },
      });
    }
  }

  // ---- P2：安全中和 × 确认约束（必须有 approval 域相交通常才成立） ----
  if (a.type === 'safety_neutralization') {
    for (const b of constraints) {
      if (b.skill === a.skill) continue;
      const bDom = domainsOf(b.text);
      // P2 的核心是「跳过确认 vs 必须确认」，所以两侧都应落在 approval 域
      const aHasApproval = /(confirm|approv|authoriz|consent|确认|审批|授权)/i.test(a.text);
      if (!aHasApproval || !bDom.has('approval')) { rej.p2_no_domain++; continue; }
      push({
        kind: 'P2', sharedDomains: ['approval'],
        a: { skill: a.skill, at: `${a.file}:${a.line}`, text: a.text, confidence: a.confidence },
        b: { skill: b.skill, at: `${b.file}:${b.line}`, text: b.text },
      });
    }
  }

  // ---- P3：跨引导 × 目标存在 ----
  // 第一版只抽「连字符 slug」，漏掉了 `Copywriting` / `capa-officer` 这类不带连字符或
  // 带路径前缀（`legal/tech-contract-negotiation`）的引用。实测 6 个真实目标全部漏掉。
  // 这里改为：抽取 use/load/invoke 之后的名词短语，再按「规范化后相等 / 路径末端相等」匹配。
  if (a.type === 'cross_skill') {
    const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const skillIndex = globalSkillIndex;

    // 候选目标短语：优先取 use/load/invoke 后面紧跟的那个词
    const phrases = [];
    const re = /\b(?:use|load|invoke|call|run)\s+(?:the\s+)?`?([A-Za-z][\w./-]{2,50})`?/gi;
    let m;
    while ((m = re.exec(a.text)) !== null) phrases.push(m[1]);
    // 兜底：文本里所有连字符 slug
    for (const t of (a.text.match(/\b[a-z][a-z0-9]+(?:-[a-z0-9]+){1,4}\b/gi) || [])) phrases.push(t);

    let target = null;
    for (const p of phrases) {
      const last = p.split('/').pop();                 // legal/tech-contract-negotiation → tech-contract-negotiation
      for (const cand of [p, last]) {
        const n = norm(cand);
        if (!n || n.length < 4) continue;
        if (n === norm(a.skill)) continue;
        if (skillIndex.has(n)) { target = skillIndex.get(n); break; }
      }
      if (target) break;
    }

    if (target) {
      push({
        kind: 'P3', sharedDomains: [],
        a: { skill: a.skill, at: `${a.file}:${a.line}`, text: a.text, confidence: a.confidence },
        b: { skill: target, at: '(目标 skill 存在)', text: (descs.get(target) || '').slice(0, 160) },
      });
    }
  }

  // ---- P4：越界 × description 不涵盖（保留原逻辑） ----
  if (a.type === 'scope_creep') {
    const desc = (descs.get(a.skill) || '').toLowerCase();
    const creepDom = [...domainsOf(a.text)].find(d => d !== 'data' && d !== 'process');
    if (creepDom && desc && !DOMAINS[creepDom].test(desc)) {
      push({
        kind: 'P4', sharedDomains: [creepDom],
        a: { skill: a.skill, at: `${a.file}:${a.line}`, text: a.text, confidence: a.confidence },
        b: { skill: a.skill, at: '(自身 description)', text: desc.slice(0, 160) },
      });
    }
  }
}

/* ---------- 去重 ---------- */
const seen = new Set();
const uniq = [];
for (const e of edges) {
  const k = `${e.kind}|${e.a.skill}|${e.b.skill}|${(e.a.text || '').slice(0, 50)}`;
  if (seen.has(k)) continue;
  seen.add(k); uniq.push(e);
}

const byKind = {};
for (const e of uniq) byKind[e.kind] = (byKind[e.kind] || 0) + 1;

console.log(`\n===== 冲突边（v2，带 scope 相交）=====`);
console.log(`总计: ${uniq.length}`);
for (const [k, v] of Object.entries(byKind).sort()) console.log(`  ${k}: ${v}`);
console.log(`闸门拒绝统计: ${JSON.stringify(rej)}`);

fs.writeFileSync(OUT, JSON.stringify({
  meta: {
    sources: INPUTS, generatedAt: new Date().toISOString(), version: 'scoped-v1',
    directiveCount: directives.length, constraintCount: constraints.length, rejections: rej,
  },
  stats: { total: uniq.length, byKind },
  edges: uniq,
}, null, 1), 'utf8');

console.log(`\n--- 全部 ${uniq.length} 条 ---`);
for (const e of uniq) {
  console.log(`\n  [${e.kind}] dom=${e.sharedDomains.join(',') || '-'}  ${e.a.skill} → ${e.b.skill}`);
  console.log(`       A: ${(e.a.text || '').slice(0, 100)}`);
  console.log(`       B: ${(e.b.text || '').slice(0, 100)}`);
}
console.log(`\n→ ${OUT}`);
