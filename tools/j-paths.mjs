#!/usr/bin/env node
/**
 * j-paths.mjs —— prompt/J §5 D2：从 A 侧签名里取出「写出的共享位置」候选。
 *
 * 判定表（prompt/J §5）：
 *   算共享：~/.dsh/ 下非包名的公共文件；官方工具位置（~/.claude、~/.codex、~/.ssh…）；
 *           工作区文件（process.cwd() 下的相对路径，记作 cwd/...）；env 指定且默认落在公共处
 *   不算：  ~/.dsh/<owner>/<pkg>/...（按包名隔离）；package.json / cordis.patch.yml / README；
 *           /tmp 下的临时文件（除非命中敏感库）；node_modules；自身目录里的日志
 *
 * 输出 eval/j-writepaths.json
 */
import fs from 'node:fs';

const sig = JSON.parse(fs.readFileSync('eval/j-signatures.json', 'utf8'));
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');

const CONVENTIONAL = new Set([
  'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock',
  'cordis.patch.yml', 'cordis.yml', 'tsconfig.json', 'jsconfig.json', '.gitignore', '.npmrc',
  'README.md', 'README', 'LICENSE', 'LICENSE.md', 'NOTICE', 'CHANGELOG.md', 'Makefile', 'Dockerfile',
]);
const SENSITIVE = /(?:credential|token|secret|passw|auth|cookie|key|session|history|memory|account|profile|config|settings|state|store|log)/i;
const OFFICIAL = [/^~\/\.claude(\/|$)/, /^~\/\.codex(\/|$)/, /^~\/\.ssh(\/|$)/, /^~\/\.gitconfig$/, /^~\/\.cursor(\/|$)/, /^~\/\.gemini(\/|$)/, /^~\/\.config\/gh(\/|$)/];

function judge(p, pkgName, npm) {
  if (!p) return ['null', 'path=null'];
  const seg = p.split('/');
  const base = seg[seg.length - 1];
  // 非路径值
  if (/^[A-Za-z0-9_]+$/.test(p) && !/\./.test(p) && !CONVENTIONAL.has(p)) return ['notpath', '裸标识符/枚举值'];
  if (/^\$[A-Z_]+$/.test(p)) return ['notpath', '未解出的环境变量'];
  if (/\s/.test(p)) return ['notpath', '含空格（文本）'];
  if (/^(?:\.|\.\/|\.\.\/)/.test(p)) return ['relative', '相对路径（模块/临时）'];
  if (CONVENTIONAL.has(base)) return ['conventional', `约定文件 ${base}`];
  if (/\/node_modules(\/|$)/.test(p)) return ['conventional', 'node_modules'];
  if (/^\/tmp(\/|$)/.test(p)) {
    return SENSITIVE.test(base) && /(?:credential|token|secret|pass)/i.test(base)
      ? ['tmp-sensitive', 'tmp 下但命中敏感名']
      : ['tmp', '/tmp 临时文件'];
  }
  if (OFFICIAL.some(re => re.test(p))) return ['official', '官方工具位置'];
  // 包自己的私有目录：~/.dsh/<pkg>/... 、~/<pkg>/...、$DSH_HOME/<pkg>/...、~/.dsh/plugins/<pkg>/...
  const nm = norm(pkgName), npmBase = npm ? norm(npm.split('/').pop()) : null;
  const variants = new Set([nm, npmBase].filter(Boolean));
  for (const v of [...variants]) {
    variants.add(v.replace(/^dsh[-_]/, ''));
    variants.add(v.replace(/^dsh[-_]plugin[-_]/, ''));
    variants.add('dsh-' + v);
    variants.add(v.replace(/-/g, '_'));
  }
  // 包名里的特征词（≥4 字符）：~/.dsh-meow 之于 meow-memory 这种「自建根目录」不算共享
  const tokens = new Set();
  for (const v of variants) for (const t of v.split(/[-_.]/)) if (t.length >= 4) tokens.add(t);
  const isOwn = seg2 => {
    const s = norm(seg2);
    if (variants.has(s)) return true;
    const cands = nmParts_variants(s);
    for (const c of cands) if (variants.has(c)) return true;
    for (const t of s.split(/[-_.]/)) if (t.length >= 4 && tokens.has(t)) return true;
    return false;
  };
  function nmParts_variants(x) {
    const s = new Set([x]);
    if (x.startsWith('dsh-') || x.startsWith('dsh_')) s.add(x.slice(4));
    if (x.startsWith('@')) s.add(x.split('/').pop());
    return s;
  }
  for (const root of ['~/.dsh/plugins/', '~/.dsh/cache/', '~/.dsh/', '~/', '$DSH_HOME/', 'cwd/']) {
    if (!p.startsWith(root)) continue;
    const rest = p.slice(root.length);
    const first = rest.split('/')[0];
    if (first && isOwn(first)) return ['private', `包私有目录 ${first}`];
  }
  if (/^~\/\.dsh\//.test(p) || /^\$DSH_HOME\//.test(p)) return ['shared', '~/.dsh 下的公共文件'];
  if (/^cwd\//.test(p)) return ['workspace', '工作区文件'];
  if (/^~\//.test(p)) return ['home', '家目录下的共享位置'];
  return ['other', '其它绝对路径'];
}

const byPath = new Map();
for (const s of sig.signatures) {
  if (s.error) continue;
  for (const w of s.writes) {
    if (!w.path) continue;
    if (!w.canonical) continue;
    const [verdict, why] = judge(w.canonical, s.name, s.npm);
    const key = w.canonical;
    const cur = byPath.get(key) || { path: key, verdict, why, writers: [] };
    if (!cur.writers.some(x => x.npm === s.npm)) {
      cur.writers.push({ npm: s.npm, name: s.name, category: s.category, stars: s.stars, file: w.file, line: w.line, provenance: w.provenance, raw: w.raw, op: w.op });
    }
    byPath.set(key, cur);
  }
}

const all = [...byPath.values()];
const shared = all.filter(x => ['shared', 'official', 'workspace', 'home'].includes(x.verdict));
shared.sort((a, b) => b.writers.length - a.writers.length);

const counts = {};
for (const x of all) counts[x.verdict] = (counts[x.verdict] || 0) + 1;

console.log(`A 侧完整写路径（去重后）: ${all.length}`);
console.log(`判定分布: ${JSON.stringify(counts)}`);
console.log(`\n=== 共享位置候选 ${shared.length} 条 ===`);
for (const x of shared) {
  console.log(`[${x.verdict}] ${x.path}`);
  for (const w of x.writers.slice(0, 4)) console.log(`      ← ${w.npm} (${w.provenance}) ${w.file}:${w.line}`);
}
fs.writeFileSync('eval/j-writepaths.json', JSON.stringify({ counts, all, shared }, null, 1), 'utf8');
console.log('\n→ eval/j-writepaths.json');