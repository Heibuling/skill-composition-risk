#!/usr/bin/env node
/**
 * const-table.mjs —— §8.6 常量表抽取器
 *
 * 目的：LLM 在长文件里经常漏掉常量定义，导致
 *   PROTECT_REL = os.path.join("AppData","Roaming","Microsoft","Protect")
 *   mapping = {"masterkeys": os.path.join(profile, PROTECT_REL)}
 * 这种折叠被漏掉。把同文件常量表直接附在 prompt 里，让模型不用自己追。
 *
 * 只抽「名字 = 字面量/join 调用」这一类，不抽函数体、不抽控制流。
 */

/** 从一段源码里抽 NAME = <字面量或 os.path.join 链> 的赋值 */
export function buildConstTable(text) {
  const out = new Map();

  // 1) 简单字面量：NAME = "..." / '...' / f"..."
  const litRe = /^\s*([A-Za-z_][A-Za-z0-9_]{2,40})\s*=\s*([rubfRUBF]{0,1})(["'])((?:\\.|(?!\3)[^\\\n]){1,200})\3\s*(?:#.*)?$/gm;
  let m;
  while ((m = litRe.exec(text)) !== null) {
    out.set(m[1], m[4]);
  }

  // 2) os.path.join / Path(...) / 链式 / 拼接：NAME = os.path.join(...)  或  NAME = A / "b"
  const joinRe = /^\s*([A-Za-z_][A-Za-z0-9_]{2,40})\s*=\s*((?:os\.path\.join|Path|PurePath)\([^)\n]{0,300}\)|(?:[A-Za-z_][\w.\[\]"']*\s*\/\s*["'][^"'\n]{1,120}["'])(?:\s*\/\s*["'][^"'\n]{1,120}["'])*)\s*(?:#.*)?$/gm;
  while ((m = joinRe.exec(text)) !== null) {
    if (!out.has(m[1])) out.set(m[1], m[2].trim());
  }

  // 3) 列表常量（path 列表、profile 列表）：NAME = [ ... ]  单行或多行
  const listRe = /^\s*([A-Za-z_][A-Za-z0-9_]{2,40})\s*=\s*\[([\s\S]{0,600}?)\]\s*(?:#.*)?$/gm;
  while ((m = listRe.exec(text)) !== null) {
    const body = m[2];
    if (!/["']/.test(body)) continue;
    // 只保留看着像路径的
    if (!/[\/\\~]|\.\w{2,6}\b/.test(body)) continue;
    const items = body.match(/["']([^"'\n]{1,120})["']/g) || [];
    if (!items.length) continue;
    const vals = items.map(s => s.slice(1, -1));
    // 整条常量名本身是「模式/规则」语义的，直接丢
    if (/(PATTERN|REGEX|RE_|_RE$|SIG|RULE|MATCH|IGNORE|EXCLUDE)/i.test(m[1])) continue;
    // 逐项判断是否像路径（不能对拼接后的整串判断，否则分隔符 | 会误命中正则元字符）
    const pathLike = vals.filter(v => /[\/\\~]/.test(v) || /\.\w{2,6}$/.test(v));
    if (!pathLike.length) continue;
    // 若超过一半的项是正则样式（含元字符且无路径分隔符），整条丢弃
    const regexLike = vals.filter(v => /[\^$*+?()\[\]{}|\\]/.test(v));
    if (regexLike.length > vals.length / 2) continue;
    out.set(m[1], pathLike.join(' | '));
  }

  // 4) 清理：丢掉明显不是路径的常量（布尔、数字、单字母、正则）
  for (const [k, v] of [...out.entries()]) {
    const s = String(v);
    if (s.length < 3) { out.delete(k); continue; }
    if (/^(True|False|None|null|true|false)$/i.test(s)) { out.delete(k); continue; }
    if (/^[\d.\-+]+$/.test(s)) { out.delete(k); continue; }
    // 单个词、不含任何路径分隔符与扩展名 → 不像路径（如 risk = critical）
    if (!/[\/\\~]/.test(s) && !/\.\w{2,6}/.test(s)) { out.delete(k); continue; }
  }

  return out;
}

/** 把常量表渲染成 prompt 片段；空表返回空串 */
export function renderConstTable(table, limit = 60) {
  if (!table || table.size === 0) return '';
  const rows = [...table.entries()].slice(0, limit);
  return rows.map(([k, v]) => `  ${k} = ${v.length > 160 ? v.slice(0, 160) + '…' : v}`).join('\n');
}
