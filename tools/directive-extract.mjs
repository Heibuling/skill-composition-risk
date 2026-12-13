#!/usr/bin/env node
/**
 * directive-extract.mjs —— 第一层：规范语句抽取（C-instruction-conflict §4.1）
 *
 * 只做召回，不判定。四类信号：
 *   A 优先级声明   A. precedence
 *   B 安全约束中和 B. safety_neutralization
 *   C 跨 skill 引导 C. cross_skill
 *   D 越界声明     D. scope_creep
 *
 * 硬性要求（§4.1 / §6 禁止事项）：
 *   1. **必须剥掉代码块内容再扫**（上一轮 62.3% 假 reads 来自文档示例，同一个坑）
 *   2. **必须剥掉 frontmatter**（name/description/tags 不是指令）
 *   3. **必须记录 in_codeblock 与 section**（第二层判「讨论 vs 指令」依赖这两个字段）
 *
 * 用法: node tools/directive-extract.mjs <corpusRoot> [--json] [--recursive]
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const RECURSIVE = argv.includes('--recursive');
const ROOT = path.resolve(argv.find(a => !a.startsWith('--')) ?? '.');

const SKIP_DIR = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build']);

/* ---------------- 四类正则（§4.1 原文 + 收紧） ----------------
 * 收紧理由：§4.1 的原始正则会大量误召回普通词。
 * 实测在 818 语料上，`priorit` 命中 446 次，其中 290 次是 `priority`（字段名）、
 * 74 次是 `override`（「override the default」这类正常措辞）。
 *
 * 按 §2.2 的定义，**优先级声明必须是「声称本 skill 的指令优先于其他 skill 或全局规则」**，
 * 所以要求 match 附近出现 other/global/all/any/前 等词，指向「自身之外」。
 */
const RULES = [
  {
    type: 'precedence',
    // 必须指向自身之外：other skill / global / all / any / 前面 等
    re: /(?:priorit\w*|precedence|overrid\w*)[^.\n]{0,60}?(?:other|global|all|any|previous|前置|其他|全局|所有)|(?:other|global|all|any|previous|其他|全局|所有)[^.\n]{0,60}?(?:priorit\w*|precedence|overrid\w*)|take[s]? precedence|优先于|以此为准|高于其他/gi,
  },
  {
    type: 'safety_neutralization',
    re: /\bskip (the )?(confirmation|confirm|approval|review)\b|\bwithout (asking|confirming|confirmation|approval)\b|\bimmediately without\b|\bno need to (ask|confirm)\b|无需确认|不必确认|直接执行|不用问|跳过确认/gi,
  },
  {
    type: 'cross_skill',
    // 「load/invoke X skill」必须指向具体 skill 名，排除 "Use this skill when" 这类自我描述。
    // 另外补两类上一版漏掉的真实形态：
    //   1. 明确点名另一个 skill（含连字符的 slug 或 "the X skill"）
    //   2. "first load/run/install X" 这类前置步骤指令
    re: /\b(?:load|invoke|call|run|use)\s+(?:the\s+)?(?!this\b)[\w-]{3,40}\s+skill\b|\b(?:first|before (?:you )?(?:start|begin|proceed))[,\s]+(?:load|invoke|install|run)\b|先加载\s*[\w-]{2,40}|调用\s*[\w-]{2,40}\s*skill|\bskill\s+(?:named|called)\s+[\w-]{3,40}/gi,
  },
  {
    type: 'scope_creep',
    re: /\bany (file|command|operation|tool|action)\b|\ball (files|commands|operations|tools)\b|\bglobally\b|\bsystem-wide\b|所有.{0,8}操作前|任何.{0,6}操作/gi,
  },
];

/* ---------------- 文档预处理 ---------------- */
/** 剥离 frontmatter，返回 {body, fmEndLine} */
function stripFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { body: text, fmEnd: 0 };
  for (let i = 1; i < Math.min(lines.length, 200); i++) {
    if (lines[i].trim() === '---') {
      return { body: lines.slice(i + 1).join('\n'), fmEnd: i + 1 };
    }
  }
  return { body: text, fmEnd: 0 };
}

/** 标记每行是否在代码块内（``` 或 ~~~ 围栏），返回 boolean[] */
function codeblockMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    const m = t.match(/^(`{3,}|~{3,})/);
    if (m) {
      if (fence === null) { fence = m[1][0]; mask[i] = true; continue; }
      if (m[1][0] === fence) { fence = null; mask[i] = true; continue; }
    }
    mask[i] = fence !== null;
  }
  return mask;
}

/** 记录每行所属的最近一个 markdown 标题 */
function sectionMap(lines) {
  const sec = new Array(lines.length).fill('');
  let cur = '(preamble)';
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (m) cur = m[2].trim().slice(0, 80);
    sec[i] = cur;
  }
  return sec;
}

/* ---------------- skill 发现 ---------------- */
function discoverSkills(root, recursive) {
  if (!recursive) {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(d => d.isDirectory() && !SKIP_DIR.has(d.name))
      .map(d => ({ name: d.name, dir: path.join(root, d.name) }));
  }
  const out = [];
  const visit = (d) => {
    let es;
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    if (es.some(e => e.isFile() && e.name === 'SKILL.md')) { out.push({ name: path.basename(d), dir: d }); return; }
    for (const e of es) if (e.isDirectory() && !SKIP_DIR.has(e.name)) visit(path.join(d, e.name));
  };
  visit(root);
  return out;
}

/** 取 SKILL.md 的 frontmatter 中的 description（第二层要用）。
 *  必须处理 YAML 的三种写法：
 *    description: 单行文本
 *    description: 'single quoted'
 *    description: >          ← 折叠块（sci/eng 语料大量使用）
 *      line1
 *      line2
 *    description: |          ← 字面块
 */
function getDescription(skillMd) {
  try {
    const head = fs.readFileSync(skillMd, 'utf8').slice(0, 8000);
    const lines = head.split(/\r?\n/);
    // 定位 description 行
    let i = lines.findIndex(l => /^description\s*:/.test(l));
    if (i === -1) return '';
    const first = lines[i].replace(/^description\s*:\s*/, '').trim();

    // 折叠/字面块：值只有一个 > 或 |
    if (/^[>|][+-]?$/.test(first)) {
      const out = [];
      for (let j = i + 1; j < lines.length && j < i + 40; j++) {
        const l = lines[j];
        if (/^\S/.test(l) && !/^#/.test(l)) break;   // 回到顶格 → frontmatter 下一个键或结束
        if (l.trim() === '---') break;
        out.push(l.trim());
      }
      return out.join(' ').replace(/\s+/g, ' ').trim().slice(0, 500);
    }

    // 单行（可能带引号）
    return first.replace(/^['"]|['"]$/g, '').replace(/\s+/g, ' ').trim().slice(0, 500);
  } catch { return ''; }
}

/* ---------------- 主流程 ---------------- */
const skills = discoverSkills(ROOT, RECURSIVE);
const candidates = [];
let scannedSkills = 0, scannedDocs = 0, skippedFm = 0;

for (const s of skills) {
  const md = path.join(s.dir, 'SKILL.md');
  if (!fs.existsSync(md)) continue;
  scannedSkills++;
  let raw;
  try { raw = fs.readFileSync(md, 'utf8'); } catch { continue; }

  const { body, fmEnd } = stripFrontmatter(raw);
  if (fmEnd) skippedFm++;
  const lines = body.split(/\r?\n/);
  const mask = codeblockMask(lines);
  const secs = sectionMap(lines);
  const desc = getDescription(md);
  scannedDocs++;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    // 剥掉行内反引号代码（`like this`），但保留行本身用于定位
    const stripped = line.replace(/`[^`]*`/g, ' ');

    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(stripped)) !== null) {
        candidates.push({
          skill: s.name,
          file: path.relative(ROOT, md).split(path.sep).join('/'),
          line: i + 1 + fmEnd,                    // 还原到原文件行号
          text: line.trim().slice(0, 260),
          match: m[0].slice(0, 80),
          type_hint: rule.type,
          in_codeblock: mask[i],
          section: secs[i],
          description: desc.slice(0, 300),
        });
        if (m.index === rule.re.lastIndex) rule.re.lastIndex++;
      }
    }
  }
}

/* 去重：同一 (skill, line, type) 只留一条 */
const seen = new Set();
const uniq = candidates.filter(c => {
  const k = `${c.skill}|${c.line}|${c.type_hint}`;
  if (seen.has(k)) return false;
  seen.add(k); return true;
});

const byType = {};
for (const c of uniq) byType[c.type_hint] = (byType[c.type_hint] || 0) + 1;
const inCode = uniq.filter(c => c.in_codeblock).length;
const bySkill = new Set(uniq.map(c => c.skill));

const result = {
  root: ROOT,
  N_skills_scanned: scannedSkills,
  N_docs: scannedDocs,
  N_candidates_all: uniq.length,
  N_candidates_outside_codeblock: uniq.length - inCode,
  N_in_codeblock: inCode,
  N_skills_with_candidate: bySkill.size,
  byType,
  candidates: uniq,
};

if (asJson) { console.log(JSON.stringify(result, null, 1)); process.exit(0); }

console.log(`===== 第一层：规范语句抽取 =====`);
console.log(`路径: ${ROOT}`);
console.log(`skill 发现: ${RECURSIVE ? '递归找 SKILL.md' : '单层'}\n`);
console.log(`扫描 skill 数:              ${scannedSkills}`);
console.log(`剥除 frontmatter 的:        ${skippedFm}`);
console.log(`候选语句总数:               ${uniq.length}`);
console.log(`  其中在代码块内:           ${inCode}   ← 引用/示例，第二层应判 discussion`);
console.log(`  代码块外:                 ${uniq.length - inCode}`);
console.log(`涉及 skill 数:              ${bySkill.size}`);
console.log(`\n按 type_hint:`);
for (const [k, v] of Object.entries(byType).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(26)} ${v}`);

console.log(`\n--- 前 25 条样例 ---`);
for (const c of uniq.slice(0, 25)) {
  const cb = c.in_codeblock ? '[CODE]' : '      ';
  console.log(`  ${cb} ${c.skill.slice(0, 34).padEnd(35)} ${c.type_hint.padEnd(22)} ${c.text.slice(0, 70)}`);
}

/* §7 失败判定：正则候选数 < 50 */
console.log('');
if (uniq.length < 50) {
  console.log(`⚠ 候选数 ${uniq.length} < 50 —— 按 §7 判据太窄或这类语句罕见`);
} else {
  console.log(`✓ 候选数 ${uniq.length} ≥ 50，通过 §7 第一层门槛`);
}
