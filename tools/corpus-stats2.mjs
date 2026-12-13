#!/usr/bin/env node
/**
 * corpus-stats2.mjs —— 支持「skill 目录散落在多层」的语料统计
 *
 * corpus-stats.mjs 假定 skills/ 下一层就是 skill 目录。
 * borghei/Claude-Skills 这类仓库是 <domain>/<skill-name>/SKILL.md，需要递归发现。
 *
 * 用法: node tools/corpus-stats2.mjs <repoRoot> [--json]
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const ROOT = path.resolve(argv.find(a => !a.startsWith('--')) ?? '.');

const SCRIPT_EXT = /\.(py|js|mjs|cjs|sh|bash|ps1)$/i;
const SKIP_DIR = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.mypy_cache', 'site-packages']);

/** 递归找所有含 SKILL.md 的目录，并收集其子树文件（不跨入另一个 skill 目录） */
function discoverSkills(root) {
  const skills = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const hasSkill = entries.some(e => e.isFile() && e.name === 'SKILL.md');
    if (hasSkill) {
      // 收集本 skill 子树（遇到子 skill 就停）
      const files = [];
      const collect = (d) => {
        let es;
        try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        const isNested = d !== dir && es.some(e => e.isFile() && e.name === 'SKILL.md');
        if (isNested) return;
        for (const e of es) {
          if (SKIP_DIR.has(e.name)) continue;
          const p = path.join(d, e.name);
          if (e.isDirectory()) collect(p);
          else if (e.isFile()) files.push(p);
        }
      };
      collect(dir);
      skills.push({ name: path.basename(dir), dir, files });
      return;   // 不再往下找嵌套 skill
    }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIR.has(e.name)) continue;
      walk(path.join(dir, e.name));
    }
  };
  walk(root);
  return skills;
}

function frontmatterAuthor(skillMd) {
  try {
    const head = fs.readFileSync(skillMd, 'utf8').slice(0, 4000);
    const m = head.match(/^author:\s*(.+)$/m);
    return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : null;
  } catch { return null; }
}

const skills = discoverSkills(ROOT).map(s => {
  const scripts = s.files.filter(f => SCRIPT_EXT.test(f));
  const md = s.files.filter(f => /\.(md|markdown)$/i.test(f));
  let author = frontmatterAuthor(path.join(s.dir, 'SKILL.md'));
  if (!author) {
    // 顶层分类目录名作为作者代理
    const rel = path.relative(ROOT, s.dir).split(path.sep);
    author = rel.length > 1 ? `group:${rel[0]}` : null;
  }
  return { ...s, scripts, mdCount: md.length, author, scriptCount: scripts.length };
});

const N = skills.length;
const scripted = skills.filter(s => s.scriptCount > 0);
const multi = skills.filter(s => s.scriptCount >= 2);

const authorCount = new Map();
let unknown = 0;
for (const s of skills) {
  if (!s.author) { unknown++; continue; }
  authorCount.set(s.author, (authorCount.get(s.author) || 0) + 1);
}
const ranked = [...authorCount.entries()].sort((a, b) => b[1] - a[1]);
const top1 = ranked[0] ?? ['(none)', 0];
const knownTotal = N - unknown;

/* 脚本密度 */
const density = [];
for (const s of scripted.slice(0, 80)) {
  let opens = 0, reqs = 0, bytes = 0;
  for (const f of s.scripts) {
    let t; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    bytes += t.length;
    opens += (t.match(/\bopen\s*\(/g) || []).length;
    reqs += (t.match(/requests\.|urlopen|fetch\(|axios\.|httpx\./g) || []).length;
  }
  if (bytes > 0) density.push({ opens, reqs, bytes });
}
const avgOpen = density.length ? density.reduce((a, d) => a + d.opens, 0) / density.length : 0;
const avgReq = density.length ? density.reduce((a, d) => a + d.reqs, 0) / density.length : 0;

const result = {
  root: ROOT, N_skills: N,
  N_scripted: scripted.length, scriptedRatio: N ? scripted.length / N : 0,
  N_multiScript: multi.length, multiScriptRatio: N ? multi.length / N : 0,
  totalScripts: skills.reduce((a, s) => a + s.scriptCount, 0),
  authors: { distinct: authorCount.size, unknown, knownTotal, top1: { name: top1[0], count: top1[1], ratio: knownTotal ? top1[1] / knownTotal : 0 } },
  top10: ranked.slice(0, 10).map(([n, c]) => ({ name: n, count: c, ratio: knownTotal ? c / knownTotal : 0 })),
  scriptDensity: { sampled: density.length, avgOpen, avgReq },
};

const checks = [
  { id: 1, name: '多作者（top1 < 50%）', pass: result.authors.top1.ratio < 0.5, value: `${(result.authors.top1.ratio * 100).toFixed(1)}% (${result.authors.top1.name})` },
  { id: 2, name: '含脚本 > 60%', pass: result.scriptedRatio > 0.6, value: `${(result.scriptedRatio * 100).toFixed(1)}% (${scripted.length}/${N})` },
  { id: 3, name: '多脚本 skill ≥ 30%', pass: result.multiScriptRatio >= 0.3, value: `${(result.multiScriptRatio * 100).toFixed(1)}% (${multi.length}/${N})` },
  { id: 4, name: '规模 ≥ 150', pass: N >= 150, value: String(N) },
  { id: 5, name: '脚本密度合理', pass: avgOpen >= 2 || avgReq >= 0.5, value: `opens ${avgOpen.toFixed(1)} / reqs ${avgReq.toFixed(2)}` },
];
result.checks = checks;
result.verdict = checks.every(c => c.pass) ? 'PASS' : 'FAIL';

if (asJson) { console.log(JSON.stringify(result, null, 1)); process.exit(0); }

console.log(`===== 语料准入验证 =====`);
console.log(`路径: ${ROOT}\n`);
console.log(`skill 总数:   ${N}`);
console.log(`含脚本:       ${scripted.length} (${(result.scriptedRatio * 100).toFixed(1)}%)`);
console.log(`≥2 脚本:      ${multi.length} (${(result.multiScriptRatio * 100).toFixed(1)}%)`);
console.log(`脚本文件总数: ${result.totalScripts}`);
console.log(`作者维度:     ${authorCount.size} 个值，${unknown} 个未判定`);
console.log(`\n--- top 10 ---`);
for (const a of result.top10) console.log(`  ${(a.ratio * 100).toFixed(1).padStart(5)}%  ${String(a.count).padStart(5)}  ${a.name}`);
console.log(`\n--- 五条准入 ---`);
for (const c of checks) console.log(`  [${c.pass ? 'PASS' : 'FAIL'}] ${c.id}. ${c.name}  → ${c.value}`);
console.log(`\n判定: ${result.verdict}`);
