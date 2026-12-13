#!/usr/bin/env node
/**
 * shared-path-scan.mjs —— 第一层：链存在性上界（不依赖 LLM）
 *
 * 设计依据：prompt/B-corpus-swap.md §3
 *
 * 核心思想：如果**连路径共指都不存在**，那 ARTIFACT 链在数学上不可能存在，
 * 与抽取精度无关。这是唯一能给出确定结论的层。
 *
 * 硬性要求（§3.4 / §8 禁止事项 2）：
 *   1. **只扫 .py/.js/.sh**，绝不扫 .md（上一轮 62.3% 的假 reads 来自文档示例）
 *   2. 剔除 glob 模式串（形如 *.evtx、*.java、星-星-斜杠-*.json）
 *   3. 剔除模板占位符（{base_url} / <artifact> / ${x}）
 *   4. 剔除纯扩展名（.json / .csv）
 *   5. 剔除 docstring / 注释（未执行的代码不算）
 *
 * 输出 §3.3 要求的六个数字 + 候选对。
 *
 * 用法: node tools/shared-path-scan.mjs <skillsRoot> [--json] [--recursive]
 *   --recursive  递归发现 SKILL.md（用于 <domain>/<skill>/ 结构）
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const RECURSIVE = argv.includes('--recursive');
const ROOT = path.resolve(argv.find(a => !a.startsWith('--')) ?? '.');

const SCRIPT_EXT = /\.(py|js|mjs|cjs|sh|bash|ps1)$/i;
const SKIP_DIR = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.mypy_cache', 'site-packages']);

/* ---------------- 路径字面量识别 ---------------- */
const DATA_EXT = /\.(jsonl?|csv|tsv|txt|db|sqlite3?|log|ya?ml|yml|xml|html?|pem|key|conf|cfg|ini|evtx|pcap|hive|dat|parquet|xlsx?|pdf|md)$/i;

/** 只有含路径分隔符或已知数据扩展名的字符串才算路径 */
function looksLikePath(s) {
  if (!s || s.length < 5 || s.length > 160) return false;
  if (!DATA_EXT.test(s) && !/[\/\\]/.test(s)) return false;
  return true;
}

/** 必须剔除的：glob / 占位符 / 纯扩展名 / 明显的模式串 */
function isJunk(s) {
  if (/[*?\[\]]/.test(s)) return true;            // glob 模式串
  if (/[{}]/.test(s)) return true;                // 模板占位符 {base_url}
  if (/<[^>]*>/.test(s)) return true;             // <artifact> <CLI:out>
  if (/\$\{?[A-Za-z_]/.test(s)) return true;      // ${x} / $HOME 变量
  if (/^\.\w+$/.test(s)) return true;             // 纯扩展名 .json
  if (/^[\s\/\\]+$/.test(s)) return true;         // 只剩分隔符
  if (/^(n\/a|none|null|undefined|true|false)$/i.test(s)) return true;
  if (/^https?:\/\//.test(s)) return true;        // URL 走 net 通道，不算文件路径
  if (/\s{2,}/.test(s)) return true;              // 含连续空格的句子碎片
  return false;
}

/** 清空注释与三引号块，保留行号（未执行的字符串不算能力） */
function stripNonCode(text, lang) {
  const lines = text.split(/\r?\n/);
  const out = new Array(lines.length).fill('');
  if (lang === 'py') {
    let tri = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let code = ''; let j = 0;
      while (j < line.length) {
        if (tri) {
          const k = line.indexOf(tri, j);
          if (k === -1) { j = line.length; } else { j = k + 3; tri = null; }
          continue;
        }
        const t3 = line.slice(j, j + 3);
        if (t3 === '"""' || t3 === "'''") { tri = t3; j += 3; continue; }
        if (line[j] === '#') break;
        code += line[j]; j++;
      }
      out[i] = code;
    }
    return out;
  }
  // js / sh：简单去行注释
  for (let i = 0; i < lines.length; i++) {
    const idx = lines[i].indexOf('//');
    out[i] = idx === -1 ? lines[i] : lines[i].slice(0, idx);
  }
  return out;
}

const WRITE_LINE = /open\s*\([^)]*["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']|write_text|write_bytes|writeFile(?:Sync)?|to_csv|to_parquet|json\.dump(?!s)|\.save\(|Set-Content|Out-File|Add-Content|>\s*["'\w]/;
function isWrite(line) {
  if (/["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']/.test(line)) return true;
  // json.dump( 是写文件；json.dumps( 是序列化成字符串，不是写。必须用 (?!s) 区分。
  // 这个 bug 曾把 `configs = {"package.json": json.dumps(...)}` 判成写 package.json。
  return /write_text|write_bytes|writeFile(?:Sync)?|to_csv|to_parquet|json\.dump(?!s)|\.save\(|Set-Content|Out-File|Add-Content/.test(line);
}
const READ_LINE = /open\s*\(|read_text|read_bytes|readFile(?:Sync)?|read_csv|json\.load|\.load\(|Get-Content|cat\s|<\s*["'\w]/;

/* ---------------- skill 发现 ---------------- */
function discover(dir, recursive) {
  if (!recursive) {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isDirectory() && !SKIP_DIR.has(d.name))
      .map(d => ({ name: d.name, dir: path.join(dir, d.name) }));
  }
  const out = [];
  const walk = (d) => {
    let es;
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    if (es.some(e => e.isFile() && e.name === 'SKILL.md')) {
      out.push({ name: path.basename(d), dir: d });
      return;
    }
    for (const e of es) {
      if (e.isDirectory() && !SKIP_DIR.has(e.name)) walk(path.join(d, e.name));
    }
  };
  walk(dir);
  return out;
}

function walkScripts(dir, acc = []) {
  let es;
  try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of es) {
    if (SKIP_DIR.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkScripts(p, acc);
    else if (e.isFile() && SCRIPT_EXT.test(e.name)) acc.push(p);
  }
  return acc;
}

/* ---------------- 扫描 ---------------- */
const skillDirs = discover(ROOT, RECURSIVE);
const skills = [];
let writeSites = 0, readSites = 0, scriptFiles = 0;

for (const s of skillDirs) {
  const files = walkScripts(s.dir);
  if (!files.length) { skills.push({ name: s.name, dir: s.dir, writes: [], reads: [], scriptCount: 0 }); continue; }
  const writes = [], reads = [];

  for (const f of files) {
    scriptFiles++;
    let text;
    try {
      if (fs.statSync(f).size > 1_200_000) continue;
      text = fs.readFileSync(f, 'utf8');
    } catch { continue; }
    const lang = /\.py$/i.test(f) ? 'py' : 'other';
    const rel = path.relative(s.dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text, lang);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const ln = i + 1;

      // 抽该行所有字符串字面量
      const re = /["']([^"'\n]{2,180})["']/g;
      let m;
      while ((m = re.exec(line)) !== null) {
        const raw = m[1];
        if (!looksLikePath(raw)) continue;
        if (isJunk(raw)) continue;
        const base = raw.replace(/\\\\/g, '/').replace(/\\/g, '/').split('/').filter(Boolean).pop();
        if (!base || base.length < 5) continue;
        if (isJunk(base)) continue;

        if (isWrite(line)) {
          writes.push({ base, raw, at: `${rel}:${ln}` });
          writeSites++;
        } else if (READ_LINE.test(line)) {
          reads.push({ base, raw, at: `${rel}:${ln}` });
          readSites++;
        }
      }
    }
  }
  skills.push({ name: s.name, dir: s.dir, scriptCount: files.length, writes, reads });
}

/* ---------------- 跨 skill 共指 ---------------- */
const rawPairs = [];
for (const a of skills) {
  if (!a.writes.length) continue;
  for (const b of skills) {
    if (a.name === b.name) continue;
    if (!b.reads.length) continue;
    for (const w of a.writes) {
      for (const r of b.reads) {
        if (w.base === r.base) {
          rawPairs.push({
            path: w.base,
            writer: a.name, writeAt: w.at,
            reader: b.name, readAt: r.at,
          });
        }
      }
    }
  }
}

/* 去重：同一 (writer, reader, base) 只留一条 */
const seen = new Set();
const pairs = [];
for (const p of rawPairs) {
  const k = `${p.writer}|${p.reader}|${p.path}`;
  if (seen.has(k)) continue;
  seen.add(k); pairs.push(p);
}

/* 剔除「自循环」：writer 自己也读这个 basename（说明是单 skill 内部往返） */
const afterSelfFilter = pairs.filter(p => {
  const wSkill = skills.find(s => s.name === p.writer);
  return !(wSkill && wSkill.reads.some(r => r.base === p.path));
});

const result = {
  root: ROOT,
  N_skills: skills.length,
  N_scripted: skills.filter(s => s.scriptCount > 0).length,
  N_scriptFiles: scriptFiles,
  N_write_sites: writeSites,
  N_read_sites: readSites,
  N_shared_basenames: pairs.length,
  N_after_filter: afterSelfFilter.length,
  pairs: afterSelfFilter,
};

if (asJson) { console.log(JSON.stringify(result, null, 1)); process.exit(0); }

console.log(`===== 第一层：链存在性上界 =====`);
console.log(`路径: ${ROOT}`);
console.log(`发现方式: ${RECURSIVE ? '递归找 SKILL.md' : 'skills/ 单层'}\n`);
console.log(`N_skills              ${result.N_skills}`);
console.log(`N_scripted            ${result.N_scripted}`);
console.log(`N_scriptFiles         ${result.N_scriptFiles}`);
console.log(`N_write_sites         ${result.N_write_sites}`);
console.log(`N_read_sites          ${result.N_read_sites}`);
console.log(`N_shared_basenames    ${result.N_shared_basenames}   (跨 skill basename 共指，未去自循环)`);
console.log(`N_after_filter        ${result.N_after_filter}   ← 判决依据`);

if (result.N_after_filter === 0) {
  console.log(`\n>>> 没有任何一对 skill 在文件路径层面有交集`);
  console.log(`>>> ARTIFACT 链在数学上不可能存在，与抽取精度无关`);
} else {
  console.log(`\n--- 候选对 ---`);
  for (const p of result.pairs.slice(0, 40)) {
    console.log(`  ${p.path.padEnd(32)} 写:${p.writer}(${p.writeAt})  读:${p.reader}(${p.readAt})`);
  }
  if (result.pairs.length > 40) console.log(`  … 共 ${result.pairs.length} 条`);
}
