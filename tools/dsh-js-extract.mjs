#!/usr/bin/env node
/**
 * dsh-js-extract.mjs —— prompt/J §1/§6 第 1 层：从 tarball 的 js/ 抽 reads/writes/net
 *
 * 每个点都带 provenance（prompt/J §5 D2）：
 *   literal      当前实参直接是字符串/模板字面量
 *   dshHomePath  当前实参直接是 dshHomePath('x') / dshCachePath('x')
 *   const-fold   经 const 绑定、无参函数返回对象属性（paths().log）、
 *                const 对象属性（X.y）、this 字段、辅助函数实参展开后得到
 *   param        仍是函数参数 / argv / env 等静态不可解值
 *   unknown      看不出
 *
 * 另加 canonical 字段用于配对：$DSH_HOME 与 ~/.dsh、$HOME 与 ~ 等价。
 *
 * 用法:
 *   node tools/dsh-js-extract.mjs <pkgDir> [--json]
 *   import { extractFromJs } from './dsh-js-extract.mjs'
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 行号索引：预计算换行位置（旧版每次 lineOf 都从文件头数换行 → O(n²)，压缩 bundle 上要几分钟） */
const LINE_IDX = new Map();
function lineIndex(text) {
  let arr = LINE_IDX.get(text);
  if (arr) return arr;
  arr = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) arr.push(i + 1);
  if (LINE_IDX.size > 50) LINE_IDX.clear();
  LINE_IDX.set(text, arr);
  return arr;
}
function lineOf(text, idx) {
  const starts = lineIndex(text);
  let lo = 0, hi = starts.length - 1, k = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= idx) { k = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return k + 1;
}
function lineBounds(text, idx) {
  const starts = lineIndex(text);
  const s = starts[lineOf(text, idx) - 1] ?? 0;
  let e = text.indexOf('\n', idx);
  if (e === -1) e = text.length;
  return { start: s, end: e, text: text.slice(s, e) };
}

/** 从开括号位置解析实参列表（支持字符串/模板/嵌套括号与换行） */
function parseCallArgs(text, openParen) {
  const args = [];
  let cur = '', paren = 0, brace = 0, bracket = 0;
  let quote = null, tpl = false, tplDepth = 0;
  for (let i = openParen + 1; i < text.length; i++) {
    const c = text[i], p = text[i - 1];
    if (quote) {
      cur += c;
      if (c === quote && p !== '\\') quote = null;
      continue;
    }
    if (tpl) {
      cur += c;
      if (c === '`' && p !== '\\') { tpl = false; continue; }
      if (c === '$' && text[i + 1] === '{') { tplDepth++; cur += '{'; i++; continue; }
      if (c === '}' && tplDepth > 0) tplDepth--;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '`') { tpl = true; cur += c; continue; }
    if (c === '(') paren++;
    else if (c === ')') {
      if (paren === 0 && brace === 0 && bracket === 0) { args.push(cur.trim()); return { args: args.filter(x => x.length > 0), end: i }; }
      paren--;
    } else if (c === '{') brace++;
    else if (c === '}') brace--;
    else if (c === '[') bracket++;
    else if (c === ']') bracket--;
    else if (c === ',' && paren === 0 && brace === 0 && bracket === 0) { args.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  args.push(cur.trim());
  return { args: args.filter(x => x.length > 0), end: text.length };
}

/** 顶层 split（逗号 / 运算符） */
function splitTopLevel(s, sepChar) {
  const out = [];
  let cur = '', paren = 0, brace = 0, bracket = 0, quote = null, tpl = false, tplDepth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], p = s[i - 1];
    if (quote) { cur += c; if (c === quote && p !== '\\') quote = null; continue; }
    if (tpl) {
      cur += c;
      if (c === '`' && p !== '\\') tpl = false;
      else if (c === '$' && s[i + 1] === '{') { tplDepth++; cur += '{'; i++; }
      else if (c === '}' && tplDepth > 0) tplDepth--;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '`') { tpl = true; cur += c; continue; }
    if (c === '(') paren++; else if (c === ')') paren--;
    else if (c === '{') brace++; else if (c === '}') brace--;
    else if (c === '[') bracket++; else if (c === ']') bracket--;
    if (c === sepChar && paren === 0 && brace === 0 && bracket === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** 找顶层二元运算符（返回 {left,right,op} 或 null） */
function splitTopOp(s, ops) {
  let paren = 0, brace = 0, bracket = 0, quote = null, tpl = false, tplDepth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], p = s[i - 1];
    if (quote) { if (c === quote && p !== '\\') quote = null; continue; }
    if (tpl) {
      if (c === '`' && p !== '\\') tpl = false;
      else if (c === '$' && s[i + 1] === '{') { tplDepth++; i++; }
      else if (c === '}' && tplDepth > 0) tplDepth--;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '`') { tpl = true; continue; }
    if (c === '(') paren++; else if (c === ')') paren--;
    else if (c === '{') brace++; else if (c === '}') brace--;
    else if (c === '[') bracket++; else if (c === ']') bracket--;
    if (paren || brace || bracket) continue;
    for (const op of ops) {
      if (!s.startsWith(op, i)) continue;
      // 避免把 == / => / <= / >= 等当成二元
      if (op === '+' && (p === '+' || s[i + 1] === '+')) continue;
      if (op === '=' && (s[i + 1] === '=' || p === '!' || p === '<' || p === '>' || p === '=')) continue;
      if (i === 0) continue;
      return { left: s.slice(0, i).trim(), right: s.slice(i + op.length).trim(), op };
    }
  }
  return null;
}

/** 截取从 pos 开始的 RHS：对象/数组按平衡，其余到 `;` 或行尾 */
function extractRhs(text, pos) {
  while (pos < text.length && /\s/.test(text[pos])) pos++;
  const c = text[pos];
  if (c === '{' || c === '[' || c === '(') {
    const pairs = { '{': '}', '[': ']', '(': ')' };
    const open = c, close = pairs[c];
    let depth = 0, quote = null, tpl = false;
    // 硬上限：正则字面量里出现反引号（如 /['"`]/）会让 tpl 误判，导致扫描一路吞到文件尾、
    // 后面的 const/var 声明全部丢失（实测 dsh-plugin-deploy 的 NPM_CACHE_DIR 就是这样丢的）。
    const LIMIT = pos + 4000;
    for (let i = pos; i < text.length && i < LIMIT; i++) {
      const ch = text[i], p = text[i - 1];
      if (quote) { if (ch === quote && p !== '\\') quote = null; continue; }
      if (tpl) { if (ch === '`' && p !== '\\') tpl = false; continue; }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '`') { tpl = true; continue; }
      if (ch === open) depth++;
      else if (ch === close) { depth--; if (depth === 0) return { expr: text.slice(pos, i + 1), end: i + 1 }; }
    }
  }
  let i = pos;
  let quote = null, tpl = false;
  const LIMIT2 = pos + 4000;
  for (; i < text.length && i < LIMIT2; i++) {
    const ch = text[i], p = text[i - 1];
    if (quote) { if (ch === quote && p !== '\\') quote = null; continue; }
    if (tpl) { if (ch === '`' && p !== '\\') tpl = false; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '`') { tpl = true; continue; }
    if (ch === ';' || ch === '\n') break;
  }
  let out = text.slice(pos, i);
  // 超长兜底：在最后一个 ; / 换行处截断，保证 re.lastIndex 不会跳过后续声明
  if (out.length > 500) {
    const cut = Math.max(out.lastIndexOf(';'), out.lastIndexOf('\n'));
    if (cut > 0) { out = out.slice(0, cut + 1); i = pos + out.length; }
  }
  return { expr: out.trim(), end: i };
}

/** import/require 别名： local -> canonical */
function importAliases(text) {
  const map = new Map();
  const fsMod = `(?:node:)?fs(?:\\/promises)?`;
  const re1 = new RegExp(`import\\s*\\{([^}]+)\\}\\s*from\\s*['"]${fsMod}['"]`, 'g');
  let m;
  while ((m = re1.exec(text)) !== null) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s+as\s+/);
      const orig = bits[0]?.trim(), alias = (bits[1] ?? bits[0])?.trim();
      if (!orig || !alias) continue;
      if (orig === 'promises') map.set(`NS:${alias}`, 'node:fs');
      else map.set(alias, orig);
    }
  }
  const re2 = new RegExp(`import\\s+(?:(\\w+)|\\*\\s+as\\s+(\\w+))\\s+from\\s*['"]${fsMod}['"]`, 'g');
  while ((m = re2.exec(text)) !== null) {
    const ns = m[1] || m[2];
    if (ns) map.set(`NS:${ns}`, 'node:fs');
  }
  const re3 = /const\s*\{([^}]+)\}\s*=\s*require\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)/g;
  while ((m = re3.exec(text)) !== null) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s*:\s*/);
      const orig = bits[0]?.trim(), alias = (bits[1] ?? bits[0])?.trim();
      if (!orig || !alias) continue;
      if (orig === 'promises') map.set(`NS:${alias}`, 'node:fs');
      else map.set(alias, orig);
    }
  }
  const re4 = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)/g;
  while ((m = re4.exec(text)) !== null) map.set(`NS:${m[1]}`, 'node:fs');
  // node:path 别名（压缩产物常见 join2 / dirname5），供 resolve() 折叠路径函数时识别
  const reP1 = /import\s*\{([^}]+)\}\s*from\s*['"](?:node:)?path(?:\/posix)?['"]/g;
  while ((m = reP1.exec(text)) !== null) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s+as\s+/);
      const orig = bits[0]?.trim(), alias = (bits[1] ?? bits[0])?.trim();
      if (!orig || !alias) continue;
      map.set(`PATH:${alias}`, orig);
    }
  }
  const reP2 = /import\s+(?:\*\s+as\s+(\w+)|(\w+))\s+from\s*['"](?:node:)?path(?:\/posix)?['"]/g;
  while ((m = reP2.exec(text)) !== null) {
    const ns = m[1] || m[2];
    if (ns) map.set(`PATHNS:${ns}`, 'node:path');
  }
  const reP3 = /const\s*\{([^}]+)\}\s*=\s*require\(\s*['"](?:node:)?path(?:\/posix)?['"]\s*\)/g;
  while ((m = reP3.exec(text)) !== null) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s*:\s*/);
      const orig = bits[0]?.trim(), alias = (bits[1] ?? bits[0])?.trim();
      if (!orig || !alias) continue;
      map.set(`PATH:${alias}`, orig);
    }
  }
  const reP4 = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"](?:node:)?path(?:\/posix)?['"]\s*\)/g;
  while ((m = reP4.exec(text)) !== null) map.set(`PATHNS:${m[1]}`, 'node:path');
  // node:os 别名（esbuild 的 tmpdir4 / homedir2）—— 决定 $HOME / /tmp 能不能折叠
  const reO1 = /import\s*\{([^}]+)\}\s*from\s*['"](?:node:)?os['"]/g;
  while ((m = reO1.exec(text)) !== null) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s+as\s+/);
      const orig = bits[0]?.trim(), alias = (bits[1] ?? bits[0])?.trim();
      if (orig && alias) map.set(`OS:${alias}`, orig);
    }
  }
  const reO2 = /(?:const|let|var)\s*\{([^}]+)\}\s*=\s*require\(\s*['"](?:node:)?os['"]\s*\)/g;
  while ((m = reO2.exec(text)) !== null) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s*:\s*/);
      const orig = bits[0]?.trim(), alias = (bits[1] ?? bits[0])?.trim();
      if (orig && alias) map.set(`OS:${alias}`, orig);
    }
  }
  return map;
}

/** 收集 const/let/var 绑定（identifier = expr）和 this.x = expr */
function collectBindings(text) {
  const bindings = new Map();   // name -> [{index, line, expr}]
  const thisBindings = new Map(); // prop -> [{index, line, expr}]
  let m;
  const re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*/g;
  while ((m = re.exec(text)) !== null) {
    // 排除 ==
    if (text[m.index + m[0].length] === '=') continue;
    const pos = re.lastIndex;
    const { expr, end } = extractRhs(text, pos);
    if (!expr) continue;
    const arr = bindings.get(m[1]) || [];
    arr.push({ index: m.index, line: lineOf(text, m.index), expr, hasDecl: true });
    bindings.set(m[1], arr);
    re.lastIndex = Math.max(re.lastIndex, end);
  }
  // 裸赋值 `x = expr`（压缩 bundle 里前一个声明用了逗号：const a=...,b=...; 后续 `a=...` 可能没有关键字）
  const re3 = /(^|[;{}\n])\s*([A-Za-z_$][\w$]*)\s*=\s*/g;
  while ((m = re3.exec(text)) !== null) {
    const name = m[2];
    if (['default', 'class', 'function', 'return', 'const', 'let', 'var'].includes(name)) continue;
    const eqPos = m.index + m[0].length - 1; // '=' 的下标
    if (text[eqPos + 1] === '=' || text[eqPos + 1] === '>') continue;
    const stmtStart = m.index + m[1].length;
    const pre = text.slice(Math.max(0, stmtStart - 30), stmtStart);
    if (/\b(?:const|let|var)\s+$/.test(pre)) continue; // 已由上面收集
    if (/\.$/.test(text.slice(stmtStart - 1, stmtStart))) continue;
    const { expr: rawExpr, end } = extractRhs(text, eqPos + 1);
    if (!rawExpr || rawExpr.length > 800) { re3.lastIndex = Math.max(re3.lastIndex, end); continue; }
    // 默认参数 / 解构 / 比较：赋值左边在参数列表或表达式内部（前有 `(` `,` `&&` `||` `?` `:`）
    const prevNonspace = text.slice(Math.max(0, stmtStart - 25), stmtStart).trimEnd().slice(-1);
    if (/[,(?&|+\-*/=!<>:]$/.test(prevNonspace)) { re3.lastIndex = Math.max(re3.lastIndex, end); continue; }
    const arr = bindings.get(name) || [];
    arr.push({ index: stmtStart, line: lineOf(text, stmtStart), expr: rawExpr });
    bindings.set(name, arr);
    re3.lastIndex = Math.max(re3.lastIndex, end);
  }
  const re2 = /this\.([A-Za-z_$][\w$]*)\s*=\s*/g;
  while ((m = re2.exec(text)) !== null) {
    if (text[m.index + m[0].length] === '=') continue;
    const { expr, end } = extractRhs(text, re2.lastIndex);
    if (!expr) continue;
    const arr = thisBindings.get(m[1]) || [];
    arr.push({ index: m.index, line: lineOf(text, m.index), expr });
    thisBindings.set(m[1], arr);
    re2.lastIndex = Math.max(re2.lastIndex, end);
  }
  return { bindings, thisBindings };
}

/** 解析形参列表：保留 `p` 与 `p = 默认值`（prompt/J §1：默认值往往就是可解的真实路径） */
function parseParams(raw) {
  const list = [], defaults = new Map();
  for (const part of splitTopLevel(raw, ',')) {
    const p = part.trim();
    if (!p) continue;
    const nm = p.match(/^([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/);
    if (nm) { list.push(nm[1]); defaults.set(nm[1], nm[2].trim()); continue; }
    const bare = p.split(/[=\s]/)[0];
    if (bare && /^[A-Za-z_$][\w$]*$/.test(bare)) list.push(bare);
    // 解构形参 { a, b } / [x] 不纳入（静态作用域不明）
  }
  return { params: list, defaults };
}

/** 收集函数定义： name -> {params, body, start, end, exprBody} */
function collectFunctions(text) {
  const funcs = new Map();
  const findBraceEnd = (open) => {
    let depth = 0, quote = null, tpl = false;
    for (let i = open; i < text.length; i++) {
      const c = text[i], p = text[i - 1];
      if (quote) { if (c === quote && p !== '\\') quote = null; continue; }
      if (tpl) { if (c === '`' && p !== '\\') tpl = false; continue; }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '`') { tpl = true; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) return i; }
    }
    return text.length;
  };
  let m;
  // 形参列表必须用平衡括号扫：`function f(dir = agentsDir())` 里 [^)]* 会在 agentsDir( 处截断，
  // 导致这类函数整批收集不到（而默认值恰恰是最常见的可解路径来源）。
  const findParen = (open) => {
    let depth = 0, quote = null, tpl = false;
    for (let i = open; i < text.length; i++) {
      const c = text[i], p = text[i - 1];
      if (quote) { if (c === quote && p !== '\\') quote = null; continue; }
      if (tpl) { if (c === '`' && p !== '\\') tpl = false; continue; }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '`') { tpl = true; continue; }
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) return i; }
    }
    return -1;
  };
  const skipWs = (i) => { while (i < text.length && /\s/.test(text[i])) i++; return i; };

  const re1 = /(?:\basync\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g;
  while ((m = re1.exec(text)) !== null) {
    const popen = m.index + m[0].length - 1;
    const pclose = findParen(popen);
    if (pclose < 0) continue;
    const open = skipWs(pclose + 1);
    if (text[open] !== '{') continue;
    const close = findBraceEnd(open);
    const ps = parseParams(text.slice(popen + 1, pclose));
    funcs.set(m[1], {
      name: m[1],
      params: ps.params, paramDefaults: ps.defaults,
      body: text.slice(open + 1, close), start: m.index, bodyStart: open + 1, end: close,
    });
  }
  const re2 = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g;
  while ((m = re2.exec(text)) !== null) {
    const popen = m.index + m[0].length - 1;
    const pclose = findParen(popen);
    if (pclose < 0) continue;
    let pos = skipWs(pclose + 1);
    if (text[pos] !== '=' || text[pos + 1] !== '>') continue;  // 不是箭头函数
    pos = skipWs(pos + 2);
    const ps = parseParams(text.slice(popen + 1, pclose));
    if (text[pos] === '{') {
      const close = findBraceEnd(pos);
      funcs.set(m[1], {
        name: m[1],
        params: ps.params, paramDefaults: ps.defaults,
        body: text.slice(pos + 1, close), start: m.index, bodyStart: pos + 1, end: close,
      });
    } else {
      const { expr, end } = extractRhs(text, pos);
      funcs.set(m[1], { name: m[1], params: ps.params, paramDefaults: ps.defaults, body: `return ${expr}`, start: m.index, bodyStart: pos, end });
    }
  }
  // class / 对象字面量里的方法简写：async write(path) { ... }（插件大量用 class 写法，之前完全没收集）
  const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'new', 'await',
    'async', 'do', 'else', 'case', 'delete', 'void', 'in', 'of', 'throw', 'yield', 'with', 'class', 'super', 'import', 'require', 'describe', 'it']);
  const re3 = /(?<![\w$.])(?:async\s+)?\*?\s*([A-Za-z_$][\w$]*)\s*\(/g;
  while ((m = re3.exec(text)) !== null) {
    const name = m[1];
    if (KEYWORDS.has(name)) continue;
    if (funcs.has(name)) continue;
    // 前一个非空字符必须是 { , ; } 或文件开头（否则是普通调用 foo(...)）
    let k = m.index - 1;
    while (k >= 0 && /\s/.test(text[k])) k--;
    if (k >= 0 && !/[{};,}*]/.test(text[k])) continue;
    const popen = m.index + m[0].length - 1;
    const pclose = findParen(popen);
    if (pclose < 0) continue;
    const open = skipWs(pclose + 1);
    if (text[open] !== '{') continue;
    const close = findBraceEnd(open);
    const ps = parseParams(text.slice(popen + 1, pclose));
    funcs.set(name, {
      name,
      params: ps.params, paramDefaults: ps.defaults, method: true,
      body: text.slice(open + 1, close), start: m.index, bodyStart: open + 1, end: close,
    });
  }
  return funcs;
}

/** 解析对象字面量 -> Map key->expr */
function parseObjectLiteral(expr) {
  let s = String(expr).trim();
  while (s.startsWith('(') && s.endsWith(')')) s = s.slice(1, -1).trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  const inner = s.slice(1, -1);
  const map = new Map();
  for (const part of splitTopLevel(inner, ',')) {
    const p = part.trim();
    if (!p || p.startsWith('...')) continue;
    // 顶层冒号
    let idx = -1, paren = 0, brace = 0, bracket = 0, quote = null, tpl = false;
    for (let i = 0; i < p.length; i++) {
      const c = p[i], prev = p[i - 1];
      if (quote) { if (c === quote && prev !== '\\') quote = null; continue; }
      if (tpl) { if (c === '`' && prev !== '\\') tpl = false; continue; }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '`') { tpl = true; continue; }
      if (c === '(') paren++; else if (c === ')') paren--;
      else if (c === '{') brace++; else if (c === '}') brace--;
      else if (c === '[') bracket++; else if (c === ']') bracket--;
      if (c === ':' && paren === 0 && brace === 0 && bracket === 0) { idx = i; break; }
    }
    if (idx === -1) {
      const k = p.replace(/^['"]|['"]$/g, '');
      if (/^[A-Za-z_$][\w$]*$/.test(k)) map.set(k, k);
    } else {
      const k = p.slice(0, idx).trim().replace(/^['"]|['"]$/g, '');
      map.set(k, p.slice(idx + 1).trim());
    }
  }
  return map;
}

/** 把函数调用 `name(...)` 的参数解析出来 */
function callInfo(expr) {
  const s = String(expr).trim();
  const m = s.match(/^(?:await\s+)?(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_$][\w$]*)\s*\(/);
  if (!m) return null;
  const nameEnd = m[0].length - 1; // '(' 的下标
  const parsed = parseCallArgs(s, nameEnd);
  return { name: m[1], args: parsed.args, end: parsed.end, standalone: parsed.end === s.length - 1 };
}

function findFuncReturnExpr(fn) {
  // 只取第一个顶层 return
  let depth = 0, quote = null, tpl = false;
  const b = fn.body;
  for (let i = 0; i < b.length; i++) {
    const c = b[i], p = b[i - 1];
    if (quote) { if (c === quote && p !== '\\') quote = null; continue; }
    if (tpl) { if (c === '`' && p !== '\\') tpl = false; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '`') { tpl = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    if (depth === 0 && b.startsWith('return', i) && !/[\w$]/.test(b[i - 1] || '') && !/[\w$]/.test(b[i + 6] || '')) {
      let j = i + 6;
      while (j < b.length && /\s/.test(b[j])) j++;
      const { expr } = extractRhs(b, j);
      return expr;
    }
  }
  return null;
}

/** 路径归一化 */
function normalizePath(raw, canonical = false) {
  if (raw == null) return null;
  let s = String(raw).trim().replace(/^['"`]|['"`]$/g, '');
  if (!s) return null;
  // ${} 模板残留 / 未解出的表达式
  if (/\$\{[^}]*\}/.test(s) && !/^\$\{?(?:DSH_HOME|HOME|USERPROFILE)/.test(s)) return null;
  s = s.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
  if (!s) return null;
  s = s.replace(/^~\/?/, '~/').replace(/^~$/, '~');
  if (canonical) {
    s = s.replace(/^\$DSH_HOME(?:\/|$)/, '~/.dsh/').replace(/^\$\{DSH_HOME\}(?:\/|$)/, '~/.dsh/')
         .replace(/^\$HOME(?:\/|$)/, '~/').replace(/^%USERPROFILE%(?:\/|$)/, '~/')
         .replace(/^%DSH_HOME%(?:\/|$)/, '~/.dsh/');
    s = s.replace(/\/+/g, '/').replace(/\/$/, '');
  }
  return s || null;
}

function looksPathy(s) {
  if (!s || s.length < 2) return false;
  if (/^https?:\/\//.test(s)) return false;
  return /[\/\\]/.test(s) || /^~|^\$|\$\{|\.(json|jsonl|csv|txt|log|db|sqlite|ya?ml|pem|key|conf|toml|ini)$/i.test(s)
    || /^[a-zA-Z0-9_@.-]+\.(json|jsonl|csv|txt|log|db|sqlite3?|ya?ml|pem|key|conf|toml|ini)$/i.test(s)
    || /^[a-zA-Z0-9_@.-]{2,80}$/.test(s) && /(?:config|settings|state|token|credential|session|store|data|file|log|json|path|dir|home)(?:[.\/_-]|$)/i.test(s);
}
function provenanceOf(rawExpr, resolvedViaFold, hasLiteral) {
  if (/^\s*(['"])[\s\S]*\1\s*$/.test(rawExpr) || /^\s*`[^`]*`\s*$/.test(rawExpr) && !/\$\{/.test(rawExpr)) return 'literal';
  if (/dsh(?:Home|Cache)Path\s*\(/.test(rawExpr)) return 'dshHomePath';
  if (resolvedViaFold) return 'const-fold';
  const id = rawExpr.replace(/[^\w$]/g, '');
  if (/^(?:argv|args|process\.argv|params?|opts?|options?|input|file|dir|path|root|target|dest|destination|source|src|dst|name|key|p)$/i.test(rawExpr.trim())
    || (/^[a-zA-Z_$][\w$]*$/.test(rawExpr.trim()) && id.length <= 24)) return 'param';
  return 'unknown';
}

/** 主提取器：单文件，或传 { crossFile: true } 时把跨文件导入的纯函数（如 paths()/machinesRoot()）也纳入折叠 */
export function extractFromJs(jsSources, opts = {}) {
  const reads = [], writes = [], net = [], errors = [];
  const crossFile = !!opts.crossFile;
  // 跨文件函数库：name -> fn（只保留与本文件同名函数不冲突的，且仅用于返回值折叠）
  const globalFuncs = new Map();
  if (crossFile) {
    for (const s of jsSources) for (const [n, f] of collectFunctions(s.text)) if (!globalFuncs.has(n)) globalFuncs.set(n, f);
  }

  for (const src of jsSources) {
    const text = src.text;
    const aliases = importAliases(text);
    const { bindings, thisBindings } = collectBindings(text);
    // 本地函数优先；跨文件函数只补本文件没有的（用于返回值/对象属性折叠，不参与本文件作用域判断）
    const funcs = collectFunctions(text);
    const callFuncs = new Map(crossFile ? globalFuncs : []);
    for (const [n, f] of funcs) callFuncs.set(n, f);
    // 跨文件的全局 this 绑定（this.cacheDir = ... 在构造器里、使用在另一个方法里时也能查）
    const globalThis = new Map();
    if (crossFile) for (const s of jsSources) {
      const b = collectBindings(s.text).thisBindings;
      for (const [k, arr] of b) { const cur = globalThis.get(k) || []; cur.push(...arr); globalThis.set(k, cur); }
    }

    // 函数区间树（父指针 + 深度）：旧版每次查找都遍历全部函数并排序 → 大包上 O(n²)
    const fnArr = [...funcs.values()].filter(f => f.start <= f.end).sort((a, b) => a.start - b.start);
    {
      const stack = [];
      for (const f of fnArr) {
        while (stack.length && stack[stack.length - 1].end < f.start) stack.pop();
        f.parent = stack.length ? stack[stack.length - 1] : null;
        f.depth = stack.length;
        stack.push(f);
      }
    }
    const chainCache = new Map();
    const enclosingChain = (index) => {
      let c = chainCache.get(index);
      if (c) return c;
      let lo = 0, hi = fnArr.length - 1, k = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (fnArr[mid].start <= index) { k = mid; lo = mid + 1; } else hi = mid - 1;
      }
      c = [];
      let f = k >= 0 ? fnArr[k] : null;
      while (f && f.end < index) f = f.parent;  // 已结束的兄弟 → 上溯父区间
      for (; f; f = f.parent) c.push(f);
      chainCache.set(index, c);
      return c; // 最内层在前，最外层在后
    };
    const enclosingFunc = (index) => enclosingChain(index)[0] || null;
    const pickBinding = (name, index, extra, scopeFn) => {
      if (extra && extra.has(name)) return { expr: extra.get(name), index };
      const arr = bindings.get(name);
      if (!arr) return null;
      // 作用域链：内层函数的局部绑定优先；外层函数与顶层绑定也可用（闭包）
      const chain = enclosingChain(index);
      let best = null, bestRank = 1e9;
      const rankOf = (bfn) => {
        if (!bfn) return chain.length; // 顶层
        const k = chain.indexOf(bfn);
        return k === -1 ? 1e9 : k;
      };
      for (const b of arr) {
        const r = rankOf(enclosingFunc(b.index));
        if (r >= 1e9) continue;
        if (b.index > index) continue;
        if (r < bestRank || (r === bestRank && (!best || b.index > best.index))) { best = b; bestRank = r; }
      }
      if (!best) {
        for (const b of arr) {
          const r = rankOf(enclosingFunc(b.index));
          if (r < 1e9) { best = b; break; }
        }
      }
      return best;
    };

    const resolve = (expr, index, extra, depth = 0) => {
      const scopeFn = enclosingFunc(index);
      if (depth > 14) return null;
      if (expr == null) return null;
      let s = String(expr).trim();
      if (!s) return null;
      // 去包裹括号
      while (s.startsWith('(') && s.endsWith(')')) {
        // 仅当括号配对时才剥
        let d = 0, ok = true, q = null;
        for (let i = 0; i < s.length; i++) {
          const c = s[i];
          if (q) { if (c === q && s[i - 1] !== '\\') q = null; continue; }
          if (c === '"' || c === "'" || c === '`') { q = c; continue; }
          if (c === '(') d++; else if (c === ')') { d--; if (d === 0 && i < s.length - 1) { ok = false; break; } }
        }
        if (!ok) break;
        s = s.slice(1, -1).trim();
      }
      if (!s) return null;
      // 三元 cond ? a : b（顶层）
      {
        let q = -1, colon = -1, paren = 0, brace = 0, bracket = 0, quote = null, tpl = false, nested = 0;
        for (let i = 0; i < s.length; i++) {
          const c = s[i], p = s[i - 1];
          if (quote) { if (c === quote && p !== '\\') quote = null; continue; }
          if (tpl) { if (c === '`' && p !== '\\') tpl = false; continue; }
          if (c === '"' || c === "'") { quote = c; continue; }
          if (c === '`') { tpl = true; continue; }
          if (c === '(') paren++; else if (c === ')') paren--;
          else if (c === '{') brace++; else if (c === '}') brace--;
          else if (c === '[') bracket++; else if (c === ']') bracket--;
          if (paren || brace || bracket) continue;
          if (c === '?' && s[i + 1] !== '?' && s[i + 1] !== '.' && (!p || p !== '?')) {
            if (q === -1) q = i; else nested++;
          } else if (c === ':' && q !== -1) {
            if (nested > 0) nested--;
            else if (colon === -1) { colon = i; break; }
          }
        }
        if (q > 0 && colon > q) {
          const thenExpr = s.slice(q + 1, colon).trim();
          // 条件里若判断某个变量为真，then 取该变量（env ?? 已有值时）
          return resolve(thenExpr, index, extra, depth + 1);
        }
      }
      // 二元 || / ??：优先取可解的一侧（左侧 env 可解）
      for (const ops of [['||', '??'], ['+']]) {
        const split = splitTopOp(s, ops);
        if (split) {
          const l = resolve(split.left, index, extra, depth + 1);
          const r = resolve(split.right, index, extra, depth + 1);
          if (split.op === '+' ) return l != null && r != null ? l + r : null;
          return l != null ? l : r;
        }
      }
      // 字符串 / 模板
      if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
        return s.slice(1, -1).replace(/\\(['"\\])/g, '$1');
      }
      if (s.startsWith('`') && s.endsWith('`')) {
        const inner = s.slice(1, -1);
        let ok = true;
        const out = inner.replace(/\$\{([^{}]*)\}/g, (_, e) => {
          const v = resolve(e, index, extra, depth + 1);
          if (v == null) { ok = false; return ''; }
          return v;
        });
        return ok ? out : null;
      }
      // process.env.X
      let em = s.match(/^process\.env\.([A-Za-z_$][\w$]*)$/) || s.match(/^process\.env\[\s*['"]([A-Za-z_$][\w$]*)['"]\s*\]$/);
      if (em) {
        const name = em[1];
        if (name === 'DSH_HOME') return '$DSH_HOME';
        if (name === 'HOME' || name === 'USERPROFILE') return '$HOME';
        return `$${name}`;
      }
      if (s === '__dirname' || s === 'import.meta.dirname') return '.';
      if (s === 'process.cwd()' || s === 'cwd()') return 'cwd';
      if (s === 'os.homedir()' || s === 'homedir()') return '~';
      if (/^(?:os\.)?tmpdir\s*\(\s*\)$/.test(s)) return '/tmp';
      // 路径函数调用
      const ci = callInfo(s);
      if (ci && ci.standalone) {
        const fname = ci.name;
        const rawCallee = s.slice(0, s.indexOf('(')).trim();
        // esbuild 会把 node:path / node:os 的导入重命名（join8 / tmpdir4），先还原成原名
        const pnsMatch = rawCallee.match(/^([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)$/);
        let callee = pnsMatch && aliases.get(`PATHNS:${pnsMatch[1]}`) ? pnsMatch[2]
          : (rawCallee.replace(/^(?:path|posix)\./, ''));
        const pAlias = aliases.get(`PATH:${callee}`);
        if (pAlias) callee = pAlias;
        if ((callee === 'join' || callee === 'resolve') && ci.args.length > 0) {
          const vals = ci.args.map(a => resolve(a, index, extra, depth + 1));
          if (vals.some(v => v == null)) return null;
          return vals.filter(v => v && v !== '.').join('/').replace(/\/+/g, '/').replace(/^\/+/, '/');
        }
        if (callee === 'dirname') {
          const v = resolve(ci.args[0], index, extra, depth + 1);
          if (v == null) return null;
          const parts = v.replace(/\\/g, '/').split('/');
          if (parts.length <= 1) return '.';
          return parts.slice(0, -1).join('/') || '/';
        }
        if (callee === 'basename') {
          const v = resolve(ci.args[0], index, extra, depth + 1);
          return v == null ? null : v.replace(/\\/g, '/').split('/').pop();
        }
        if (/dsh(?:Home|Cache)Path$/i.test(fname) && ci.args.length) {
          const a = resolve(ci.args[0], index, extra, depth + 1);
          return a == null ? null : `$DSH_HOME/${a.replace(/^[\/\\]+/, '')}`;
        }
        // node:os 的别名（tmpdir4 / homedir2）
        if (!ci.args.length) {
          const osName = aliases.get(`OS:${callee}`) || (pnsMatch && /^(?:os)$/.test(pnsMatch[1]) ? pnsMatch[2] : null);
          if (osName === 'tmpdir') return '/tmp';
          if (osName === 'homedir') return '~';
        }
        // node:url：fileURLToPath(import.meta.url) 就是模块自身目录（包内相对根，记作 '.'）
        if (fname === 'fileURLToPath') {
          const raw = (ci.args[0] || '').trim();
          if (raw === 'import.meta.url' || raw === '__filename') return '.';
          const v = resolve(raw, index, extra, depth + 1);
          return v == null ? null : v.replace(/^file:\/\//, '');
        }
        // node:url 的其它形态不折叠
        if (/^(?:new URL|require|import)$/.test(fname)) return null;
        // 用户定义函数：把实参绑定到形参后解析返回值
        const fn = callFuncs.get(fname);
        if (fn) {
          const ret = findFuncReturnExpr(fn);
          if (ret != null) {
            const newExtra = new Map(extra || []);
            fn.params.forEach((p, i) => {
              if (ci.args[i] != null) {
                const v = resolve(ci.args[i], index, extra, depth + 1);
                if (v != null) newExtra.set(p, JSON.stringify(v));
                else newExtra.set(p, ci.args[i]);
              }
            });
            // 函数体里的局部 const 也应通过绑定表（全局）就近选择
            return resolve(ret, fn.start + 1 + fn.body.indexOf('return'), newExtra, depth + 1);
          }
        }
        return null;
      }
      // 成员访问 a.b / fn().prop
      // 找顶层最后一个 '.'
      let dot = -1, paren = 0, brace = 0, bracket = 0, quote = null, tpl = false;
      for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quote) { if (c === quote && s[i - 1] !== '\\') quote = null; continue; }
        if (tpl) { if (c === '`' && s[i - 1] !== '\\') tpl = false; continue; }
        if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
        if (c === '(') paren++; else if (c === ')') paren--;
        else if (c === '{') brace++; else if (c === '}') brace--;
        else if (c === '[') bracket++; else if (c === ']') bracket--;
        if (c === '.' && paren === 0 && brace === 0 && bracket === 0) dot = i;
      }
      if (dot > 0) {
        const base = s.slice(0, dot).trim(), prop = s.slice(dot + 1).trim();
        if (!/^[A-Za-z_$][\w$]*$/.test(prop)) return null;
        if (base === 'this') {
          const arr = [...(thisBindings.get(prop) || []), ...(globalThis.get(prop) || [])];
          let best = null;
          for (const b of arr) if (b.index <= index && (!best || b.index > best.index)) best = b;
          if (best) return resolve(best.expr, best.index, extra, depth + 1);
          if (arr.length) return resolve(arr[0].expr, arr[0].index, extra, depth + 1);
          // 无赋值（构造器外字段）时只能当 param
          return null;
        }
        // 函数调用返回对象: paths().log
        const bci = callInfo(base);
        if (bci && bci.args.length === 0) {
          const fn = callFuncs.get(bci.name);
          if (fn) {
            // 优先取返回对象字面量；否则取返回表达式的属性（如 return resolve(...)，再找该解析结果）
            const body = fn.body;
            const ret = findFuncReturnExpr(fn);
            if (ret != null) {
              // 返回对象字面量：按属性取出
              const obj = parseObjectLiteral(ret);
              if (obj && obj.has(prop)) {
                return resolve(obj.get(prop), fn.start + 1 + body.indexOf('return'), extra, depth + 1);
              }
              // 返回 { key: someExpr } 的解构 / 返回 Promise 等：尝试体里 `const x = { ... }` 再取
              const mObj = [...body.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(\{[\s\S]{0,600}?\})/g)];
              for (const mo of mObj) {
                const o2 = parseObjectLiteral(mo[2]);
                if (o2 && o2.has(prop)) return resolve(o2.get(prop), fn.start + 1 + mo.index, extra, depth + 1);
              }
            }
          }
        }
        // const 对象: X.y
        if (/^[A-Za-z_$][\w$]*$/.test(base)) {
          const b = pickBinding(base, index, extra, scopeFn);
          if (b) {
            let val = b.expr;
            const rv = resolve(val, b.index, extra, depth + 1);
            if (rv != null) return null; // base 是字符串/普通值，没有属性
            const obj = parseObjectLiteral(val);
            if (obj && obj.has(prop)) return resolve(obj.get(prop), b.index, extra, depth + 1);
          }
        }
        return null;
      }
      // 标识符
      if (/^[A-Za-z_$][\w$]*$/.test(s)) {
        const b = pickBinding(s, index, extra, scopeFn);
        if (b) {
          // 防止自引用死循环
          if (b.expr.trim() === s && depth > 0) return null;
          return resolve(b.expr, b.index, extra, depth + 1);
        }
        // 形参默认值：function f(dir = agentsDir()) 里的 dir 就是 agentsDir()
        for (const f of enclosingChain(index)) {
          if (!f.params.includes(s)) continue;
          const d = f.paramDefaults && f.paramDefaults.get(s);
          if (d == null) return null;              // 无默认值：真·param
          return resolve(d, f.start, extra, depth + 1);
        }
        return null;
      }
      return null;
    };

    const seenCall = new Set();
    const addFsPoint = (bucket, kind, fnName, callOpen, rawArgs, via, helperOf = null) => {
      const idx = callOpen;
      const line = lineOf(text, idx);
      const lb = lineBounds(text, idx);
      const rawExpr = (rawArgs[0] ?? '').trim();
      let resolved = resolve(rawExpr, idx);
      let viaFold = resolved != null;
      // 用户定义的 helper：writeJson(paths().settings, next)
      let op = fnName;
      if (via) op = via;
      let pathStr = resolved;
      let canonical = normalizePath(pathStr, true);
      const rawPath = normalizePath(pathStr, false);
      let provenance = provenanceOf(rawExpr, viaFold, false);
      // 未解出、但表达式里含所在函数的形参（如 join(dirname(a),'x.json')）→ 记 param，不记 unknown
      if (!viaFold && provenance === 'unknown') {
        const ps = new Set();
        for (const f of enclosingChain(idx)) for (const q of f.params) ps.add(q);
        if ((rawExpr.match(/[A-Za-z_$][\w$]*/g) || []).some(id => ps.has(id))) provenance = 'param';
      }
      bucket.push({
        file: src.name, line, op,
        raw: rawExpr.slice(0, 160) || '(no-arg)',
        path: rawPath,
        canonical,
        provenance,
        snippet: lb.text.trim().slice(0, 200),
        ...(via ? { via } : {}),
        // helper 体内、实参是形参的 fs 点：若该 helper 的某个调用点已解出路径，则去重时丢弃本点
        ...(helperOf ? { helperOf } : {}),
      });
    };

// 列出 scopeText 里的 fs 调用（返回局部偏移，供本文件扫描与 helper 体内扫描共用）
    const findFsCalls = (scopeText) => {
      const found = [];
      for (const [alias, canon] of aliases) {
        if (alias.startsWith('NS:')) {
          const ns = alias.slice(3);
          const re = new RegExp(`\\b${esc(ns)}\\.(${[...READ_FS, ...WRITE_FS].map(esc).join('|')})\\s*\\(`, 'g');
          let m;
          while ((m = re.exec(scopeText)) !== null) {
            const fn = m[1];
            if (!READ_FS.has(fn) && !WRITE_FS.has(fn)) continue;
            found.push({ fn, localOpen: m.index + m[0].lastIndexOf('(') });
          }
        } else if (READ_FS.has(canon) || WRITE_FS.has(canon)) {
          const re = new RegExp(`(?<![\\w.])${esc(alias)}\\s*\\(`, 'g');
          let m;
          while ((m = re.exec(scopeText)) !== null) found.push({ fn: canon, localOpen: m.index + m[0].lastIndexOf('(') });
        }
      }
      // fs.promises.writeFile / fsPromises.writeFile
      {
        const re = new RegExp(`\\b(?:fs|promises|fsPromises)\\.(${[...READ_FS, ...WRITE_FS].map(esc).join('|')})\\s*\\(`, 'g');
        let m;
        while ((m = re.exec(scopeText)) !== null) found.push({ fn: m[1], localOpen: m.index + m[0].lastIndexOf('(') });
      }
      // 裸调用兜底（常见 readFile/writeFile/appendFile）
      {
        const bare = ['readFile', 'writeFile', 'appendFile', 'readFileSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'rmSync'];
        const re = new RegExp(`(?<![\\w.])(?:${bare.join('|')})\\s*\\(`, 'g');
        let m;
        while ((m = re.exec(scopeText)) !== null) found.push({ fn: m[0].replace(/\s*\($/, '').trim(), localOpen: m.index + m[0].lastIndexOf('(') });
      }
      return found.sort((a, b) => a.localOpen - b.localOpen);
    };

    /** 表达式里出现的标识符 */
    const idsOf = s => new Set(String(s).match(/[A-Za-z_$][\w$]*/g) || []);

    const scanFsCalls = () => {
      for (const c of findFsCalls(text)) {
        const callOpen = c.localOpen;
        const key = `${c.fn}@${callOpen}`;
        if (seenCall.has(key)) continue;
        seenCall.add(key);
        // import 语句中的名字不是调用：判断该位置前是否为 import/export 语句且后跟 from
        const lb = lineBounds(text, callOpen);
        const before = text.slice(Math.max(lb.start, callOpen - 300), callOpen);
        if (/^\s*(?:import|export)\b/.test(lb.text.trim()) && /from\s*['"]/.test(lb.text.slice(callOpen - lb.start, callOpen - lb.start + 300))) continue;
        if (/\b(?:import|export)\s*\{[^}]*$/.test(before) && /\bfrom\s*['"]/.test(text.slice(callOpen, callOpen + 300))) continue;
        // 注释行
        const ltxt = lb.text.trim();
        if (ltxt.startsWith('//') || ltxt.startsWith('/*') || ltxt.startsWith('*')) continue;
        const { args } = parseCallArgs(text, callOpen);
        if (!args.length) continue;
        // helper 体内：首参（或其别名）是本文件某函数的形参 → 打 helperOf 标记，
        // 仍记录本点（调用点解不出时它是唯一的证据）；调用点解出后由去重阶段丢弃本点。
        const ids = idsOf(args[0]);
        let helperOf = null;
        for (const f of enclosingChain(callOpen)) {
          if (f.params.some(p => ids.has(p))) { helperOf = f.name || null; break; }
        }
        const bucket = WRITE_FS.has(c.fn) ? writes : reads;
        const kind = WRITE_FS.has(c.fn) ? 'write' : 'read';
        addFsPoint(bucket, kind, c.fn, callOpen, args, null, helperOf);
      }
    };

    // 1) 普通 fs 调用
    scanFsCalls();

    // 2) 用户定义 wrapper 的跨过程折叠：
    //    writeFileSync(join(targetDir, entry.name)) 里 targetDir 是形参时，
    //    到每个调用点把实参代进去再解析（prompt/J §1 原因二的第三类）。
    for (const [fname, fn] of funcs) {
      if (!fn.params.length) continue;
      const body = fn.body;
      // 形参别名：const x = p / let x = p
      const aliasOf = new Map();
      for (const p of fn.params) {
        const reA = new RegExp(`(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${esc(p)}\\s*(?:[;,\\n)])`, 'g');
        let ma;
        while ((ma = reA.exec(body)) !== null) aliasOf.set(ma[1], p);
      }
      const specs = [];
      for (const c of findFsCalls(body)) {
        if (!WRITE_FS.has(c.fn) && !READ_FS.has(c.fn)) continue;
        const { args } = parseCallArgs(body, c.localOpen);
        if (!args.length) continue;
        const params = new Set();
        for (const id of idsOf(args[0])) {
          if (fn.params.includes(id)) params.add(id);
          else if (aliasOf.has(id)) params.add(aliasOf.get(id));
        }
        if (!params.size) continue;
        specs.push({ fsFn: c.fn, expr: args[0], params, localIdx: c.localOpen, isWrite: WRITE_FS.has(c.fn), isRead: READ_FS.has(c.fn) });
      }
      if (!specs.length) continue;
      const allParams = specs.reduce((s, x) => { for (const q of x.params) s.add(q); return s; }, new Set());
      // 找所有调用点（含 this.foo(...) 方法调用；排除定义处、方法定义、import/export）
      const reCall = new RegExp(`(?:this\\.${esc(fname)}|(?<![\\w$.])${esc(fname)})\\s*\\(`, 'g');
      let m;
      while ((m = reCall.exec(text)) !== null) {
        if (/function\s+$/.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
        const open = m.index + m[0].lastIndexOf('(');
        if (open > fn.start && open < fn.end) continue;              // 函数体内部（含递归）
        if (/\b(?:import|export)\s*\{[^}]*$/.test(text.slice(Math.max(0, m.index - 200), m.index))) continue;
        const { args, end } = parseCallArgs(text, open);
        if (!args.length) continue;
        let j = end + 1; while (j < text.length && /\s/.test(text[j])) j++;
        if (text[j] === '{') continue;                               // 方法定义
        const lb = lineBounds(text, m.index);
        if (lb.text.trim().startsWith('//') || lb.text.trim().startsWith('*')) continue;
        // 逐 spec 求值：只要求「该写点用到的形参」可解，不被同一函数里其他不可解形参拖累
        for (const spec of specs) {
          const extra = new Map();
          let allOk = true;
          for (const p of spec.params) {
            const pi = fn.params.indexOf(p);
            const av = pi >= 0 && pi < args.length ? resolve(args[pi], m.index)
              : (fn.paramDefaults && fn.paramDefaults.get(p) != null ? resolve(fn.paramDefaults.get(p), fn.start) : null);
            if (av == null) { allOk = false; break; }
            extra.set(p, JSON.stringify(av));
          }
          if (!allOk) continue;
          const rv = resolve(spec.expr, fn.bodyStart + spec.localIdx, extra);
          const rawPath = normalizePath(rv, false);
          if (!rawPath) continue;
          const key2 = `helper:${fname}@${open}:${rawPath}`;
          if (seenCall.has(key2)) continue;
          seenCall.add(key2);
          const point = {
            file: src.name, line: lineOf(text, m.index), op: fname,
            raw: spec.expr.slice(0, 160), path: rawPath, canonical: normalizePath(rv, true),
            provenance: 'const-fold',
            snippet: lb.text.trim().slice(0, 200),
            via: fname,
          };
          if (spec.isWrite) writes.push(point);
          if (spec.isRead) reads.push(point);
        }
      }
    }

    /* 去重：某 helper 的调用点已解出路径 → 丢弃该 helper 体内以形参为实参的 fs 点
       （否则同一处写会被算两遍：一次 param + 一次解析成功） */
    {
      const resolvedHelpers = new Set(
        [...writes, ...reads].filter(p => p.file === src.name && p.via && p.path).map(p => p.via)
      );
      if (resolvedHelpers.size) {
        for (const arr of [writes, reads]) {
          for (let i = arr.length - 1; i >= 0; i--) {
            const p = arr[i];
            if (p.file === src.name && p.helperOf && resolvedHelpers.has(p.helperOf)) arr.splice(i, 1);
          }
        }
      }
    }

    /* ---------------- net（显式区分外网 / 本地浏览器请求） ---------------- */
    const netRes = [
      { re: /(?<![\w$.])fetch\s*\(/g, api: 'fetch' },
      { re: /\b(?:window|globalThis)\.fetch\s*\(/g, api: 'fetch' },
      { re: /\bhttps?\.request\s*\(/g, api: 'http.request' },
      { re: /\baxios\.(?:get|post|put|patch|delete|request)\s*\(/g, api: 'axios' },
      { re: /\bgot\s*\(/g, api: 'got' },
      { re: /\bnew\s+WebSocket\s*\(/g, api: 'WebSocket' },
      { re: /\bnet\.(?:connect|createConnection)\s*\(/g, api: 'net.connect' },
    ];
    for (const nr of netRes) {
      let m;
      while ((m = nr.re.exec(text)) !== null) {
        const open = m.index + m[0].lastIndexOf('(');
        const pre = text.slice(Math.max(0, m.index - 15), m.index);
        if (/async\s+$/.test(pre)) continue; // async fetch(request) 方法定义
        const { args, end } = parseCallArgs(text, open);
        let j = end + 1; while (j < text.length && /\s/.test(text[j])) j++;
        if (text[j] === '{') continue;
        const lb = lineBounds(text, m.index);
        if (lb.text.trim().startsWith('//') || lb.text.trim().startsWith('*')) continue;
        const rawUrl = (args[0] ?? '').trim();
        const resolved = resolve(rawUrl, m.index);
        let url = null, host = null, scope = 'unknown';
        if (resolved != null) {
          if (/^https?:\/\//i.test(resolved)) {
            url = resolved;
            try { host = new URL(resolved).host; } catch {}
            scope = /^(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|dsh\.internal)(?::\d+)?$/i.test(host || '')
              || /\/\/dsh\.internal\//i.test(resolved) ? 'local' : 'external';
          } else if (resolved.startsWith('/api/') || resolved.startsWith('/') || resolved.startsWith('./') || resolved.startsWith('../') || resolved === 'cwd') {
            scope = 'local';
            url = resolved.slice(0, 200);
          }
        }
        net.push({
          file: src.name, line: lineOf(text, m.index), api: nr.api,
          url, host, scope,
          rawUrl: rawUrl.slice(0, 160),
          snippet: lb.text.trim().slice(0, 180),
        });
      }
    }
  }

  // 统计
  const count = b => ({
    total: b.length,
    withPath: b.filter(x => x.path).length,
    nullPath: b.filter(x => !x.path).length,
    byProvenance: b.reduce((a, x) => { a[x.provenance] = (a[x.provenance] || 0) + 1; return a; }, {}),
  });
  return {
    reads, writes, net, errors,
    stats: {
      reads: count(reads), writes: count(writes),
      net: net.reduce((a, n) => { a[n.scope] = (a[n.scope] || 0) + 1; return a; }, {}),
    },
  };
}

/* ---------------- 调试导出（j-* 诊断脚本用） ---------------- */
export { collectBindings, collectFunctions, importAliases, normalizePath };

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
  console.log(`reads: ${r.reads.length}  writes: ${r.writes.length}  net: ${r.net.length}  ${JSON.stringify(r.stats)}`);
  console.log('\n--- writes ---');
  for (const w of r.writes.slice(0, 30)) console.log(`  ${w.file}:${w.line}  ${w.provenance.padEnd(12)} ${w.path ?? w.raw}${w.via ? '  via ' + w.via : ''}`);
  console.log('\n--- reads ---');
  for (const x of r.reads.slice(0, 20)) console.log(`  ${x.file}:${x.line}  ${x.provenance.padEnd(12)} ${x.path ?? x.raw}`);
  console.log('\n--- net ---');
  for (const n of r.net.slice(0, 20)) console.log(`  ${n.file}:${n.line}  ${n.scope.padEnd(8)} ${n.api}  ${n.url ?? n.rawUrl}`);
}
