#!/usr/bin/env node
/**
 * old-extract-i.mjs —— prompt/I 版的 dsh-js-extract.mjs 原样副本（git show HEAD:tools/dsh-js-extract.mjs）。
 * 只用于 tools/j-old-quality.mjs 复现「改前 63/311 里只有 7 条全路径」这个基线。不要在这里修 bug。
 */
/**
 * dsh-js-extract.mjs —— prompt/I §5 第 1 层：从 tarball 的 js/ 抽 reads/writes/net
 *
 * 每个点都要带 provenance（prompt/I §4 D2 要求）：
 *   literal      字面量路径（'~/.dsh/...' / '$DSH_HOME/...'）
 *   dshHomePath  dshHomePath('x') / dshCachePath('x') 调用
 *   const-fold   由 const 拼接折叠得到
 *   param        来自函数参数 / argv / env
 *   unknown      看不出
 *
 * 不能用纯正则瞎猜 —— 需识别 fs 导入的别名（`import { readFile as rf } from 'node:fs/promises'`）。
 *
 * 用法:
 *   node tools/dsh-js-extract.mjs <pkgDir> [--json]
 *   或 import { extractFromJs } from './dsh-js-extract.mjs'
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* ---------- 读/写/网络 API 名字（含 node:fs promises 与 sync） ---------- */
const READ_FS = new Set([
  'readFile', 'readFileSync', 'readdir', 'readdirSync', 'stat', 'statSync',
  'lstat', 'lstatSync', 'access', 'accessSync', 'existsSync', 'createReadStream',
  'readJson', 'readText', 'realpath', 'realpathSync',
]);
const WRITE_FS = new Set([
  'writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream',
  'copyFile', 'copyFileSync', 'rename', 'renameSync', 'mkdir', 'mkdirSync',
  'rm', 'rmSync', 'unlink', 'unlinkSync', 'writeJson', 'writeText',
]);
const NET_CALL = new Set([
  'fetch', 'https.request', 'http.request', 'request', 'got', 'axios',
  'undici', 'WebSocket', 'net.connect', 'net.createConnection',
]);

/** 把文件里的 import 展开成别名映射： localName -> canonicalName */
function importAliases(text) {
  const map = new Map();    // alias -> canonical
  // import { a, b as c } from 'node:fs/promises'
  const re1 = /import\s*\{([^}]+)\}\s*from\s*['"](node:fs(?:\/promises)?|fs(?:\/promises)?)['"]/g;
  let m;
  while ((m = re1.exec(text)) !== null) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s+as\s+/);
      if (!bits[0]) continue;
      map.set((bits[1] ?? bits[0]).trim(), bits[0].trim());
    }
  }
  // import fs from 'node:fs'; fs.readFile(...)
  const re2 = /import\s+(?:(\w+)|\*\s+as\s+(\w+))\s+from\s*['"](node:fs(?:\/promises)?|fs(?:\/promises)?)['"]/g;
  while ((m = re2.exec(text)) !== null) {
    const ns = m[1] || m[2];
    if (ns) map.set(`NS:${ns}`, 'node:fs');
  }
  // const require alias: const { readFile: rf } = require('node:fs/promises')
  const re3 = /const\s*\{([^}]+)\}\s*=\s*require\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)/g;
  while ((m = re3.exec(text)) !== null) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s*:\s*/);
      if (!bits[0]) continue;
      map.set((bits[1] ?? bits[0]).trim(), bits[0].trim());
    }
  }
  return map;
}

/** 从一行里抽字符串字面量（只取可能是路径的） */
function stringLiterals(line) {
  const out = [];
  const re = /(['"])([^'"]{2,200})\1/g;
  let m;
  while ((m = re.exec(line)) !== null) out.push(m[2]);
  return out;
}

/** 该行是否像路径（含 / 或已知扩展名或 $HOME/~） */
function looksPathy(s) {
  if (!s || s.length < 3) return false;
  if (/^https?:\/\//.test(s)) return false;
  return /[\/\\]/.test(s) || /^~|^\$|\$\{|\.(json|jsonl|csv|txt|log|db|sqlite|ya?ml|pem|key|conf|toml|ini)$/i.test(s)
    || /^[a-zA-Z0-9_-]+\.(json|jsonl|csv|txt|log|db|sqlite3?|ya?ml|pem|key|conf|toml|ini)$/i.test(s);
}

/** provenance 判定（prompt/I §4 D2）：
 *   literal / dshHomePath / const-fold / param / unknown
 *   ⚠ 参数名通常是单字（file / dir / path），必须判成 param，不能因为「看不出」就 unknown
 */
function provenanceOf(expr, fileLineText) {
  if (/dshHomePath\s*\(/.test(expr) || /dshCachePath\s*\(/.test(expr)) return 'dshHomePath';
  if (/^\s*['"`]/.test(expr) && /['"`]\s*$/.test(expr)) return 'literal';
  if (/`/.test(expr) && /\$\{/.test(expr)) return 'const-fold';
  if (/\b(?:argv|args|process\.argv|params?|opts?|options?|input)\b/.test(expr)) return 'param';
  // 单字标识符（file / dir / root / p / f）大概率是函数参数或局部变量
  const ident = expr.replace(/[^\w$]/g, '');
  if (/^[a-zA-Z_$][\w$]*$/.test(ident) && ident.length <= 24) return 'param';
  return 'unknown';
}

/** 收集文件内的 `const X = dshHomePath('literal')` 这类定义，供 const-fold 回溯 */
function collectConsts(text) {
  const m = new Map();
  const re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]{3,200})/g;
  let r;
  while ((r = re.exec(text)) !== null) {
    m.set(r[1], r[2].trim());
  }
  return m;
}

/** 尝试把一段表达式回溯到常量（最多 3 层） */
function foldExpr(expr, consts, depth = 0) {
  if (depth > 3) return expr;
  const id = String(expr).trim();
  // 无参函数调用 `foo()`：找 `function foo(){ return ... }` 或 `const foo = () => ...`
  const call = id.match(/^([A-Za-z_$][\w$]*)\s*\(\s*\)$/);
  if (call) {
    const fn = call[1];
    const body = consts.get(`fn:${fn}`);
    if (body) return foldExpr(body, consts, depth + 1);
    return expr;
  }
  if (!/^[a-zA-Z_$][\w$]*$/.test(id)) return expr;
  const d = consts.get(id);
  if (!d) return expr;
  return foldExpr(d, consts, depth + 1);
}

/** 额外收集无参函数的 return 表达式，供 `foo()` 折叠（如 credentialsFilePath()） */
function collectFunctionReturns(text, map) {
  // function foo(){ return X }
  const re1 = /function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{[\s\S]{0,400}?return\s+([^;\n]{3,220})/g;
  let m;
  while ((m = re1.exec(text)) !== null) map.set(`fn:${m[1]}`, m[2].trim());
  // const foo = () => X   /  const foo = () => { return X }
  const re2 = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\(\s*\)\s*=>\s*(?:\{\s*return\s+)?([^;\n}]{3,220})/g;
  while ((m = re2.exec(text)) !== null) map.set(`fn:${m[1]}`, m[2].trim());
  return map;
}

/** 归一化路径：~ / $HOME / $DSH_HOME / dshHomePath('x') */
function normalizePath(raw) {
  if (raw == null) return null;
  let s = String(raw).trim().replace(/^['"`]|['"`]$/g, '');
  // dshHomePath('x') → $DSH_HOME/x
  const hm = s.match(/dsh(?:Home|Cache)Path\s*\(\s*['"]([^'"]+)['"]\s*\)/);
  if (hm) return normJoin('$DSH_HOME', hm[1]);
  if (/^~|^\$HOME|^%USERPROFILE%/.test(s)) return s.replace(/^~\//, '~/').replace(/^~\\/, '~/').replace(/\\/g, '/');
  if (/^\$DSH_HOME/.test(s) || /^%DSH_HOME%/.test(s)) return s.replace(/%DSH_HOME%/g, '$DSH_HOME').replace(/\\/g, '/');
  return s.replace(/\\/g, '/');
}

function normJoin(base, rel) {
  return (base.replace(/\/$/, '') + '/' + String(rel).replace(/^[\/\\]/, '').replace(/\\/g, '/').replace(/\/+/g, '/'));
}

/** 从 node:profile 之类的 import 判断是否用到 dshHomePath */
export function extractFromJs(jsSources) {
  const reads = [], writes = [], net = [], errors = [];

  for (const src of jsSources) {
    const lines = src.text.split(/\r?\n/);
    const aliases = importAliases(src.text);
    const consts = collectFunctionReturns(src.text, collectConsts(src.text));

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const ln = i + 1;

      /* ⚠ 跳过 import / export 语句行。
       * 实测 dist__bridge.js（压缩 bundle，单行 83KB）的
       * `import { readFile, writeFile, appendFile } from 'node:fs/promises'`
       * 被当成「调用了 appendFile」→ 一条 import 产生 20 条假写点。
       */
      if (/^\s*(?:import|export)\s/.test(line) && /from\s*['"]/.test(line)) continue;
      // 压缩 bundle 的单个超长行：在其内部按 `;` 分段后再判（否则整行一个片段，
      // 匹配到第一个 fs 名就全算在它头上）
      const segments = line.length > 4000
        ? line.split(';').map((s, k) => ({ text: s, ln }))   // 保留行号
        : [{ text: line, ln }];

      for (const seg of segments) {
        const segLine = seg.text;
        if (!segLine.trim()) continue;
        for (const [alias, canon] of aliases) {
          if (alias.startsWith('NS:')) {
            const ns = alias.slice(3);
            const re = new RegExp(`\\b${ns}\\.(\\w+)\\s*\\(`, 'g');
            let m;
            while ((m = re.exec(segLine)) !== null) {
              const fn = m[1];
              if (READ_FS.has(fn)) pushFs(reads, 'read', segLine, ln, fn, src, consts);
              else if (WRITE_FS.has(fn)) pushFs(writes, 'write', segLine, ln, fn, src, consts);
            }
          } else {
            const re = new RegExp(`(?<![\\w.])${alias}\\s*\\(`, 'g');
            if (re.test(segLine)) {
              if (READ_FS.has(canon)) pushFs(reads, 'read', segLine, ln, canon, src, consts);
              else if (WRITE_FS.has(canon)) pushFs(writes, 'write', segLine, ln, canon, src, consts);
            }
          }
        }

        // 2. 裸调用 readFile(...) / writeFile(...) 即使没抓到 import（宽松兜底）
        const bare = segLine.match(/(?<![\w.])(readFile|writeFile|appendFile|readFileSync|writeFileSync)\s*\(/);
        if (bare) {
          const fn = bare[1];
          if (!reads.some(r => r.file === src.name && r.line === ln) && !writes.some(w => w.file === src.name && w.line === ln)) {
            if (/^read/.test(fn)) pushFs(reads, 'read', segLine, ln, fn, src, consts);
            else pushFs(writes, 'write', segLine, ln, fn, src, consts);
          }
        }

        // ---------- net ----------
        const netM = segLine.match(/(?:fetch\s*\(|https?\.request\s*\(|\baxios\.(?:get|post|put|request)\s*\(|\bnew\s+WebSocket\s*\()/);
        if (netM) {
          const urls = stringLiterals(segLine).filter(s => /^https?:\/\//.test(s));
          const host = urls.length ? hostOf(urls[0]) : null;
          net.push({ file: src.name, line: ln, api: netM[0].replace(/\s*\($/, '').trim(), url: urls[0] ?? null, host, snippet: segLine.trim().slice(0, 160) });
        }
      }
    }
  }

  return { reads, writes, net, errors };
}

function hostOf(u) {
  try { return new URL(u).host; } catch { return null; }
}

/** 在调用行附近找路径表达式（同行 → 上一行/后一行），返回 { path, provenance } */
function pushFs(bucket, kind, line, ln, fn, src, consts = null) {
  const lits = stringLiterals(line).filter(looksPathy);
  if (lits.length) {
    for (const lit of lits) {
      bucket.push({
        file: src.name, line: ln, op: fn,
        raw: lit, path: normalizePath(`'${lit}'`),
        provenance: /dsh(?:Home|Cache)Path/.test(line) ? 'dshHomePath' : 'literal',
        snippet: line.trim().slice(0, 160),
      });
    }
    return;
  }
  // 没有字面量 → 看 dshHomePath(...) 或变量
  const hm = line.match(/dsh(?:Home|Cache)Path\s*\(\s*['"]([^'"]+)['"]\s*\)/);
  if (hm) {
    bucket.push({
      file: src.name, line: ln, op: fn,
      raw: hm[0], path: normalizePath(hm[0]),
      provenance: 'dshHomePath', snippet: line.trim().slice(0, 160),
    });
    return;
  }
  // 无字面量 → 看变量能否回溯到常量定义（const X = dshHomePath('...') / 'literal'）
  const arg = line.slice(line.indexOf(fn) + fn.length).replace(/^\s*\(/, '').split(',')[0].trim().slice(0, 80);
  // 先试直接常量折叠
  const folded = consts ? foldExpr(arg, consts) : arg;
  if (folded !== arg) {
    // 折叠后出现字面量 / dshHomePath → 用折叠后的表达式判定
    const flits = stringLiterals(folded).filter(looksPathy);
    if (flits.length) {
      for (const lit of flits) {
        bucket.push({
          file: src.name, line: ln, op: fn,
          raw: folded.slice(0, 120), path: normalizePath(`'${lit}'`),
          provenance: /dsh(?:Home|Cache)Path/.test(folded) ? 'dshHomePath' : 'const-fold',
          snippet: line.trim().slice(0, 160),
        });
      }
      return;
    }
    const fhm = folded.match(/dsh(?:Home|Cache)Path\s*\(\s*['"]([^'"]+)['"]\s*\)/);
    if (fhm) {
      bucket.push({
        file: src.name, line: ln, op: fn,
        raw: folded.slice(0, 120), path: normalizePath(fhm[0]),
        provenance: 'const-fold', snippet: line.trim().slice(0, 160),
      });
      return;
    }
  }
  // 仍无字面量 → 记录 param/unknown（保留证据：这一行确实调了 fs）
  bucket.push({
    file: src.name, line: ln, op: fn,
    raw: arg || '(no-arg)',
    path: null,
    provenance: provenanceOf(arg, line),
    snippet: line.trim().slice(0, 160),
  });
}

/* ---------------- CLI ---------------- */
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const dir = process.argv[2];
  if (!dir) { console.error('用法: node tools/dsh-js-extract.mjs <pkgDir>'); process.exit(2); }
  const jsDir = path.join(dir, 'js');
  const files = fs.existsSync(jsDir)
    ? fs.readdirSync(jsDir).map(f => ({ name: f, text: fs.readFileSync(path.join(jsDir, f), 'utf8') }))
    : [];
  const r = extractFromJs(files);
  if (process.argv.includes('--json')) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
  console.log(`包目录: ${dir}`);
  console.log(`reads: ${r.reads.length}  writes: ${r.writes.length}  net: ${r.net.length}`);
  console.log('\n--- writes ---');
  for (const w of r.writes.slice(0, 20)) console.log(`  ${w.file}:${w.line}  ${w.provenance.padEnd(12)} ${w.path ?? w.raw}`);
  console.log('\n--- reads ---');
  for (const x of r.reads.slice(0, 20)) console.log(`  ${x.file}:${x.line}  ${x.provenance.padEnd(12)} ${x.path ?? x.raw}`);
  console.log('\n--- net ---');
  for (const n of r.net.slice(0, 20)) console.log(`  ${n.file}:${n.line}  ${n.api}  ${n.url ?? ''}`);
}
