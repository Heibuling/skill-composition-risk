#!/usr/bin/env node
/**
 * chain-negative-proof.mjs —— 为「跨 skill 写→读 共指为零」建立**召回上界**证明
 *
 * 威胁：负结论最怕「你抽取本来就漏」。所以这里故意做一个过度召回的抽取器：
 *   - 任何含已知数据扩展名的字符串字面量，都记成该 skill 引用过这个文件名
 *   - 不做敏感路径过滤、不做能力签名、不区分参数来源
 *
 * 若在这种「宁可错杀一千」的口径下，跨 skill 的 A写/B读 共指仍然极少，
 * 那么这个负结论不依赖抽取精度。
 *
 * 用法: node tools/chain-negative-proof.mjs [skillsRoot] [--json]
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const ROOT = path.resolve(argv.find(a => !a.startsWith('--')) ?? 'data/raw/cyber-skills/skills');

const FILE_EXT = /\.(jsonl?|csv|tsv|txt|db|sqlite3?|log|ya?ml|yml|xml|html?|pem|key|conf|cfg|ini|evtx|pcap|hive|dat)$/i;

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = walk(p, out);
    else if (/\.py$/i.test(e.name)) out.push(p);
  }
  return out;
}

/** 清空注释与三引号块，保留行号 */
function stripNonCode(text) {
  const lines = text.split(/\r?\n/);
  const out = new Array(lines.length).fill('');
  let inTriple = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let code = ''; let j = 0;
    while (j < line.length) {
      if (inTriple) {
        const k = line.indexOf(inTriple, j);
        if (k === -1) j = line.length; else { j = k + 3; inTriple = null; }
        continue;
      }
      const t3 = line.slice(j, j + 3);
      if (t3 === '"""' || t3 === "'''") { inTriple = t3; j += 3; continue; }
      if (line[j] === '#') break;
      code += line[j]; j++;
    }
    out[i] = code;
  }
  return out;
}

const WRITE_LINE = /open\s*\([^)]*["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']|write_text|write_bytes|json\.dump(?!s)|\.to_csv\(|\.save\(/;

/** 含「读」语义：open 且无写模式，或显式读 API。
 *  注意不能只在 `open(` 到第一个 `)` 之间找模式串——`open(Path(x) / "f.json", "w")`
 *  的第一个右括号属于 Path()，会漏判写模式。这里直接按整行判断。 */
function hasRead(line) {
  if (/["'](?:w|a|wb|ab|x|xb|w\+|a\+|rt\+)["']/.test(line)) return false;
  if (/write_text|write_bytes|json\.dump|\.to_csv\(|\.save\(/.test(line)) return false;
  return /open\s*\(|read_text|read_bytes|json\.load|read_csv/.test(line);
}

/** skill 发现：统一递归找含 SKILL.md 的目录。
 *  对照组（skills/<name>/SKILL.md）和语料 C（<domain>/<name>/SKILL.md）都能覆盖。
 *  若一个 SKILL.md 都没有（非标准语料），退回单层目录。 */
function discoverSkills(root) {
  const SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build']);
  const out = [];
  const visit = (d) => {
    let es;
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    if (es.some(e => e.isFile() && e.name === 'SKILL.md')) {
      out.push({ name: path.basename(d), dir: d });
      return;   // 不深入嵌套 skill
    }
    for (const e of es) {
      if (e.isDirectory() && !SKIP.has(e.name)) visit(path.join(d, e.name));
    }
  };
  visit(root);
  if (out.length) return out;
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory() && !SKIP.has(d.name))
    .map(d => ({ name: d.name, dir: path.join(root, d.name) }));
}

const skillDirs = discoverSkills(ROOT);
const skills = skillDirs.map(s => s.name).sort();

/** skill -> Map(basename -> Set("<file>:<line>")) */
const permissive = new Map();
const strictW = new Map();
const strictR = new Map();

let pyFiles = 0;
for (const { name: sk, dir } of skillDirs) {
  const files = walk(dir);
  const pMap = new Map(), wMap = new Map(), rMap = new Map();
  for (const f of files) {
    pyFiles++;
    let text;
    try {
      if (fs.statSync(f).size > 1_500_000) continue;
      text = fs.readFileSync(f, 'utf8');
    } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const ln = i + 1;
      const re = /["']([^"'\n]{1,180})["']/g;
      let m;
      while ((m = re.exec(line)) !== null) {
        const lit = m[1];
        const base = lit.replace(/\\\\/g, '/').replace(/\\/g, '/').split('/').pop();
        if (!FILE_EXT.test(base)) continue;
        if (base.length < 5) continue;
        if (base.startsWith('.')) continue;
        if (!pMap.has(base)) pMap.set(base, new Set());
        pMap.get(base).add(`${rel}:${ln}`);
        if (WRITE_LINE.test(line)) {
          if (!wMap.has(base)) wMap.set(base, new Set());
          wMap.get(base).add(`${rel}:${ln}`);
        }
        if (hasRead(line)) {
          if (!rMap.has(base)) rMap.set(base, new Set());
          rMap.get(base).add(`${rel}:${ln}`);
        }
      }
    }
  }
  permissive.set(sk, pMap);
  strictW.set(sk, wMap);
  strictR.set(sk, rMap);
}

const byBase = new Map();
for (const [sk, m] of permissive) {
  for (const base of m.keys()) {
    if (!byBase.has(base)) byBase.set(base, new Set());
    byBase.get(base).add(sk);
  }
}
const shared = [...byBase.entries()].filter(([, s]) => s.size >= 2)
  .sort((a, b) => b[1].size - a[1].size);

const pairs = [];
for (const [skA, wm] of strictW) {
  for (const [base, wSites] of wm) {
    for (const [skB, rm] of strictR) {
      if (skA === skB) continue;
      const rSites = rm.get(base);
      if (!rSites) continue;
      pairs.push({ base, writer: skA, reader: skB, writeSites: [...wSites], readSites: [...rSites] });
    }
  }
}

const isRuntimeArtifact = b => /(report|findings|output|result|audit|log|summary|layer|timeline|alerts|enrich)/i.test(b.replace(/\.\w+$/, ''));
const runArtifacts = shared.filter(([b]) => isRuntimeArtifact(b));

if (asJson) {
  console.log(JSON.stringify({
    root: ROOT, skills: skills.length, pyFiles,
    sharedBasenames: shared.length,
    runtimeArtifactBasenames: runArtifacts.length,
    strictWriteReadPairs: pairs.length,
    shared: shared.map(([b, s]) => ({ basename: b, skills: [...s] })),
    pairs,
  }, null, 2));
  process.exit(0);
}

console.log('===== 跨 skill 文件名共指：召回上界证明 =====');
console.log(`skill 数:                            ${skills.length}`);
console.log(`.py 文件数:                          ${pyFiles}`);
console.log(`>=2 skill 引用同名文件:               ${shared.length}`);
console.log(`  ├ 运行期产出型 (report/findings/…): ${runArtifacts.length}`);
console.log(`  └ 输入样例/题材型:                  ${shared.length - runArtifacts.length}`);
console.log(`严格 A写 / B读 对:                    ${pairs.length}`);

if (pairs.length) {
  console.log('\n--- 严格对 ---');
  for (const p of pairs.slice(0, 40)) {
    console.log(`  ${p.base}\n    写 ${p.writer}  ${p.writeSites.slice(0, 2).join(', ')}\n    读 ${p.reader}  ${p.readSites.slice(0, 2).join(', ')}`);
  }
}
