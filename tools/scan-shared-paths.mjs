#!/usr/bin/env node
/**
 * scan-shared-paths.mjs —— 抽取器无关的跨 skill 共享路径检索
 *
 * 目的：不依赖 cap-graph 的能力抽取，直接在 818 个 skill 的 .py 里
 *       找「同一个文件路径字面量被 >=2 个 skill 引用」的事实。
 *
 * 这是阶段 5 的前置筛选：只有共享路径才可能构成 ARTIFACT 链。
 * 命中数 = 0 时，ARTIFACT 链在语料里不可能存在（不需要 LLM 抽取就能下这个结论）。
 *
 * 用法: node tools/scan-shared-paths.mjs [skillsRoot] [--json]
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const rootArg = argv.find(a => !a.startsWith('--'));
const ROOT = path.resolve(rootArg ?? 'data/raw/cyber-skills/skills');

/** 路径-like 字符串字面量：含分隔符且带已知数据扩展名 */
const PATH_LITERAL = /["']([^"'\n\r]{1,160}?[\/\\][^"'\n\r]{0,160}?\.(?:jsonl?|csv|txt|db|sqlite|log|ya?ml|xml|html?|pem|key|cfg|conf|ini))["']/g;
/** 只含文件名的字面量也收（很多 skill 直接写 "report.json"） */
const BARE_LITERAL = /["']([A-Za-z0-9._-]{3,80}\.(?:jsonl?|csv|txt|db|sqlite|yaml|yml|xml|html?|pem|key))["']/g;

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(py|js|mjs|sh|ps1)$/i.test(e.name)) out.push(p);
  }
  return out;
}

function normLiteral(raw) {
  let p = raw.replace(/\\\\/g, '/').replace(/\\/g, '/').trim();
  p = p.replace(/^\.\//, '');
  if (p.length < 4) return null;
  // 丢掉明显是模板/占位符的
  if (/[{}]/.test(p)) return null;
  return p;
}

const skills = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter(d => d.isDirectory()).map(d => d.name);

/** path -> Map(skill -> Set("file:line")) */
const pathIndex = new Map();
/** skill -> {readsLike, writesLike} 粗分：出现 open(...,'w') 或 write_text 的行 */
let fileCount = 0;

for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  const files = walk(dir);
  for (const f of files) {
    fileCount++;
    let text;
    try {
      if (fs.statSync(f).size > 1_500_000) continue;
      text = fs.readFileSync(f, 'utf8');
    } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const re of [PATH_LITERAL, BARE_LITERAL]) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(line)) !== null) {
          const p = normLiteral(m[1]);
          if (!p) continue;
          const mode = /open\s*\([^)]*["'](?:w|a|wb|ab|x)["']|write_text|write_bytes|to_csv|\.dump\(|json\.dump|>\s*$/.test(line)
            ? 'w' : 'r';
          if (!pathIndex.has(p)) pathIndex.set(p, new Map());
          const perSkill = pathIndex.get(p);
          if (!perSkill.has(sk)) perSkill.set(sk, new Set());
          perSkill.get(sk).add(`${rel}:${i + 1}:${mode}`);
        }
      }
    }
  }
}

const shared = [...pathIndex.entries()]
  .filter(([, per]) => per.size >= 2)
  .map(([p, per]) => ({
    path: p,
    skills: [...per.entries()].map(([sk, hits]) => ({ skill: sk, sites: [...hits].slice(0, 4) })),
  }))
  .sort((a, b) => b.skills.length - a.skills.length || a.path.localeCompare(b.path));

/** 进一步：只保留「某 skill 写过 且 另一 skill 读过」的组合（ARTIFACT 链的结构前提） */
const writeReadPairs = [];
for (const entry of shared) {
  const writers = entry.skills.filter(s => s.sites.some(x => x.endsWith(':w')));
  const readers = entry.skills.filter(s => s.sites.some(x => x.endsWith(':r')));
  for (const w of writers) for (const r of readers) {
    if (w.skill === r.skill) continue;
    writeReadPairs.push({ path: entry.path, writer: w.skill, reader: r.skill, writeSites: w.sites, readSites: r.sites });
  }
}

if (asJson) {
  console.log(JSON.stringify({
    root: ROOT, skills: skills.length, filesScanned: fileCount,
    distinctPathLiterals: pathIndex.size, sharedPaths: shared.length,
    writeReadPairs: writeReadPairs.length, entries: shared, pairs: writeReadPairs,
  }, null, 2));
  process.exit(0);
}

console.log(`扫描 ${skills.length} 个 skill / ${fileCount} 个脚本文件`);
console.log(`不同路径字面量: ${pathIndex.size}`);
console.log(`被 >=2 个 skill 引用的路径: ${shared.length}`);
console.log(`其中「A 写 / B 读」结构对: ${writeReadPairs.length}`);
if (shared.length) {
  console.log('\n--- 共享路径 top ---');
  for (const e of shared.slice(0, 30)) {
    console.log(`  ${e.skills.length}×  ${e.path}`);
    for (const s of e.skills.slice(0, 6)) console.log(`        ${s.skill}  [${s.sites.join(' , ')}]`);
  }
}
if (writeReadPairs.length) {
  console.log('\n--- A 写 / B 读 对 ---');
  for (const p of writeReadPairs.slice(0, 40)) {
    console.log(`  ${p.path}\n   写: ${p.writer} ${p.writeSites.join(',')}\n   读: ${p.reader} ${p.readSites.join(',')}`);
  }
}
