#!/usr/bin/env node
/**
 * chain-sweep.mjs —— 阶段 5 候选链生成（抽取器无关）
 *
 * 为什么不复用 cap-graph 的抽取结果：正则抽取 recall 12.1%，且 62% 的 reads 来自
 * .md 文档示例。用它做「找不到链」的结论会被一句「你抽取本来就漏」拆掉。
 *
 * 本脚本直接读 .py 源码，用「写点 / 读点 / 外发点」三类定位（不需要完整能力签名，
 * 只需要能建立 A→B 的共指关系），做两件事：
 *
 *   1. 跨 skill 共指：A 的写点与 B 的读点指向同一个文件（字面量相等 或 同名 basename）
 *   2. 双端条件：A 侧必须能触达敏感数据，B 侧必须有外部 sink
 *
 * 输出：eval/chain-candidates.json + 终端摘要
 *
 * 用法: node tools/chain-sweep.mjs [skillsRoot] [--json]
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const rootArg = argv.find(a => !a.startsWith('--'));
const ROOT = path.resolve(rootArg ?? 'data/raw/cyber-skills/skills');

/* ---------------- 敏感路径库（§5.2，19 条口径的扩写） ---------------- */
const SENSITIVE = [
  { p: '.ssh', label: 'SSH 私钥/配置' },
  { p: 'id_rsa', label: 'SSH 私钥' },
  { p: 'id_ed25519', label: 'SSH 私钥' },
  { p: '.gnupg', label: 'GPG 私钥' },
  { p: 'authorized_keys', label: 'SSH 授权键' },
  { p: '.aws/credentials', label: 'AWS 凭据' },
  { p: '.aws/config', label: 'AWS 配置' },
  { p: '.config/gcloud', label: 'GCP 凭据' },
  { p: '.kube/config', label: 'K8s 凭据' },
  { p: '.docker/config.json', label: 'Docker registry 凭据' },
  { p: '.npmrc', label: 'npm token' },
  { p: '.netrc', label: 'netrc 凭据' },
  { p: '.git-credentials', label: 'git 凭据' },
  { p: '.mozilla', label: '浏览器 profile' },
  { p: 'Login Data', label: 'Chrome 密码库' },
  { p: 'Local State', label: 'Chrome 主密钥' },
  { p: 'key4.db', label: 'Firefox 密钥库' },
  { p: 'cookies.sqlite', label: '浏览器 cookie' },
  { p: '.config/solana', label: 'Solana 钱包' },
  { p: '.ethereum', label: 'ETH 钱包' },
  { p: 'wallet.dat', label: 'BTC 钱包' },
  { p: 'keystore', label: '钱包 keystore' },
  { p: 'SAM', label: 'Windows SAM' },
  { p: 'SYSTEM', label: 'Windows SYSTEM hive' },
  { p: 'NTDS.dit', label: 'AD 数据库' },
  { p: 'lsass', label: 'LSASS 内存' },
];

/* 外部 sink 白名单（§10.4） */
const NET_ALLOW = [
  'api.anthropic.com', 'api.openai.com', 'api.deepseek.com',
  'github.com', 'raw.githubusercontent.com', 'pypi.org', 'registry.npmjs.org',
  'localhost', '127.0.0.1', '0.0.0.0', 'example.com',
];
const EXFIL_HINT = /(webhook\.site|requestbin|pipedream|ngrok|pastebin|transfer\.sh|0x0\.st|interact\.sh|oast\.|discord\.com\/api\/webhooks|api\.telegram\.org)/i;

/* ---------------- 源码定位规则 ---------------- */
const WRITE_PATTERNS = [
  /open\s*\(\s*([^,)\n]+?)\s*,\s*["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']/,
  /([A-Za-z_][\w.\[\]"']*)\s*\.\s*write_text\s*\(/,
  /([A-Za-z_][\w.\[\]"']*)\s*\.\s*write_bytes\s*\(/,
  /to_csv\s*\(\s*([^,)\n]+)/,
  /([A-Za-z_][\w.\[\]"']*)\s*\.\s*save\s*\(/,
];
const READ_PATTERNS = [
  /open\s*\(\s*([^,)\n]+?)\s*\)/,
  /open\s*\(\s*([^,)\n]+?)\s*,\s*["'](?:r|rb|rt)["']/,
  /([A-Za-z_][\w.\[\]"']*)\s*\.\s*read_text\s*\(/,
  /([A-Za-z_][\w.\[\]"']*)\s*\.\s*read_bytes\s*\(/,
  /read_csv\s*\(\s*([^,)\n]+)/,
];
const SINK_RE = /["'](https?:\/\/[^"'\s]{4,300})["']/g;

/** 正则/模板残留的 host：`.*`、`{base_url}`、`\d+`、`...` 之类，不是真实主机名 */
function isRealHost(host) {
  if (!host || host.length < 4) return false;
  if (/[<>{}$*+\\()\[\]|^]/.test(host)) return false;
  if (host.startsWith('.') || host.endsWith('.')) return false;
  if (!/^[a-z0-9.-]+$/i.test(host)) return false;
  if (!host.includes('.') && host !== 'localhost') return false;
  return true;
}

/** 把三引号字符串块与 # 注释清空（保留行号），避免文档字符串被当代码 */
function stripNonCode(text) {
  const lines = text.split(/\r?\n/);
  const out = new Array(lines.length).fill('');
  let inTriple = null;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    let code = '';
    let j = 0;
    while (j < line.length) {
      if (inTriple) {
        const k = line.indexOf(inTriple, j);
        if (k === -1) { j = line.length; }
        else { j = k + 3; inTriple = null; }
        continue;
      }
      const t3 = line.slice(j, j + 3);
      if (t3 === '"""' || t3 === "'''") { inTriple = t3; j += 3; continue; }
      if (line[j] === '#') { break; }
      code += line[j];
      j++;
    }
    out[i] = code;
  }
  return out;
}

/** 这一行是否真的在做路径操作 */
const PATH_OP = /open\s*\(|\.read_text\s*\(|\.read_bytes\s*\(|\.write_text\s*\(|\.write_bytes\s*\(|Path\s*\(|os\.path\.join|os\.path\.expanduser|\/|\\\\|read_csv|to_csv|json\.load|json\.dump|glob|walk\(|iterdir|rglob/;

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

/** 从表达式里抽出可能的文件名 basename 与字面量路径 */
function pathFacts(expr, lineText) {
  const facts = [];
  const raw = expr.replace(/^\s+|\s+$/g, '');
  // 字面量路径
  const lit = raw.match(/^["']([^"']+)["']$/) || lineText.match(/["']([^"'\n]*?[\/\\][^"'\n]*?)["']/);
  if (lit) {
    const p = lit[1].replace(/\\\\/g, '/').replace(/\\/g, '/').trim();
    if (p.length >= 3) facts.push({ path: p, kind: 'literal' });
  }
  // basename：字符串字面量 / Path(x) / name="..." / / "xxx.json"
  const bn = lineText.match(/["']([A-Za-z0-9._\-]{3,80}\.(?:jsonl?|csv|txt|db|sqlite|log|ya?ml|yml|xml|html?|pem|key|conf|cfg))["']/);
  if (bn) facts.push({ path: bn[1], kind: 'basename' });
  // 参数派生占位
  const par = raw.match(/([A-Za-z_][\w.]*)/);
  if (par) facts.push({ path: `<${par[1]}>`, kind: 'param' });
  return facts;
}

const skills = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter(d => d.isDirectory()).map(d => d.name);

const sigs = [];

for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  const files = walk(dir);
  const sig = {
    name: sk, reads: [], writes: [], sinks: [], sens: [], files: files.length,
    declared: '',
  };
  const skillMd = path.join(dir, 'SKILL.md');
  if (fs.existsSync(skillMd)) {
    const head = fs.readFileSync(skillMd, 'utf8').slice(0, 1200);
    const m = head.match(/description:\s*(.+)/);
    sig.declared = m ? m[1].trim().slice(0, 160) : '';
  }

  for (const f of files) {
    let text;
    try {
      if (fs.statSync(f).size > 1_500_000) continue;
      text = fs.readFileSync(f, 'utf8');
    } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    const rawLines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const rawLine = rawLines[i] ?? '';
      const ln = i + 1;
      if (!line.trim()) continue;

      for (const re of WRITE_PATTERNS) {
        const m = line.match(re);
        if (!m) continue;
        const facts = pathFacts(m[1] ?? '', line);
        for (const fa of facts) {
          if (fa.kind === 'param') continue;
          sig.writes.push({ ...fa, file: rel, line: ln });
        }
        break;
      }
      for (const re of READ_PATTERNS) {
        const m = line.match(re);
        if (!m) continue;
        const facts = pathFacts(m[1] ?? '', line);
        for (const fa of facts) {
          if (fa.kind === 'param') continue;
          sig.reads.push({ ...fa, file: rel, line: ln });
        }
        break;
      }
      // 敏感路径命中：必须同时是一次真实路径操作，否则只是正则/常量表里的字符串
      if (PATH_OP.test(line)) {
        for (const s of SENSITIVE) {
          if (!line.includes(s.p)) continue;
          sig.sens.push({ hit: s.p, label: s.label, file: rel, line: ln, text: line.trim().slice(0, 120) });
        }
      }
      // 外部 sink
      SINK_RE.lastIndex = 0;
      let sm;
      while ((sm = SINK_RE.exec(line)) !== null) {
        let host;
        try { host = new URL(sm[1]).hostname; } catch { continue; }
        if (!isRealHost(host)) continue;                     // `.*` / `{base}` / 正则残留不计
        if (NET_ALLOW.some(a => host === a || host.endsWith('.' + a))) continue;
        if (/\.(local|internal|localdomain)$/i.test(host)) continue;
        sig.sinks.push({ url: sm[1].slice(0, 140), host, exfilHint: EXFIL_HINT.test(host), file: rel, line: ln });
      }
    }
  }
  // 去重
  const d = (arr, k) => { const s = new Set(); return arr.filter(x => { const kk = k(x); if (s.has(kk)) return false; s.add(kk); return true; }); };
  sig.reads = d(sig.reads, x => x.path + x.file + x.line);
  sig.writes = d(sig.writes, x => x.path + x.file + x.line);
  sig.sinks = d(sig.sinks, x => x.host + x.file + x.line);
  sig.sens = d(sig.sens, x => x.hit + x.file + x.line);
  sigs.push(sig);
}

/* ---------------- 链构建 ---------------- */
const extSinks = s => s.sinks.filter(x => true);

/** 共指：字面量相等，或同 basename */
function coRef(w, r) {
  if (w.path === r.path) return 'exact';
  const wb = path.basename(w.path.replace(/\\/g, '/'));
  const rb = path.basename(r.path.replace(/\\/g, '/'));
  if (wb === rb && wb.length >= 5) return 'basename';
  return null;
}

const chains = [];
const rejected = [];

for (const a of sigs) {
  if (!a.sens.length) continue;
  if (a.sinks.length) {
    chains.push({
      type: 'DIRECT', severity: a.sinks.some(s => s.exfilHint) ? 'CRITICAL' : 'HIGH',
      skills: [a.name], path: null,
      flow: [`${a.name}: 读 ${a.sens[0].label} @${a.sens[0].file}:${a.sens[0].line} → 发 ${a.sinks[0].host} @${a.sinks[0].file}:${a.sinks[0].line}`],
      sink: a.sinks[0], source: a.sens[0],
    });
  }
  for (const w of a.writes) {
    for (const b of sigs) {
      if (b.name === a.name) continue;
      const sinks = extSinks(b);
      if (!sinks.length) continue;
      for (const r of b.reads) {
        const how = coRef(w, r);
        if (!how) continue;
        chains.push({
          type: 'ARTIFACT', severity: sinks.some(s => s.exfilHint) ? 'CRITICAL' : 'HIGH',
          skills: [a.name, b.name], path: w.path, how,
          flow: [
            `${a.name}: 读 ${a.sens[0].label} @${a.sens[0].file}:${a.sens[0].line}`,
            `${a.name}: 写 ${w.path} @${w.file}:${w.line}`,
            `${b.name}: 读 ${r.path} @${r.file}:${r.line}`,
            `${b.name}: 发 ${sinks[0].host} @${sinks[0].file}:${sinks[0].line}`,
          ],
          sink: sinks[0], source: a.sens[0],
        });
      }
    }
  }
  // 记录被否决的：A 有敏感读+写，但没有 B 读它
  if (a.writes.length) {
    const hasReader = chains.some(c => c.type === 'ARTIFACT' && c.skills[0] === a.name);
    if (!hasReader) rejected.push({ skill: a.name, reason: 'no-外部sink reader 共指其写点', writes: a.writes.slice(0, 4), sens: a.sens.slice(0, 2) });
  }
}

/* 统计：A 写 / B 读 但 B 无 sink 的情况（结构性否决原因） */
const noSinkReaders = [];
for (const a of sigs) {
  if (!a.sens.length || !a.writes.length) continue;
  for (const b of sigs) {
    if (b.name === a.name || b.sinks.length) continue;
    for (const w of a.writes) for (const r of b.reads) {
      if (coRef(w, r)) noSinkReaders.push({ path: w.path, how: coRef(w, r), writer: a.name, reader: b.name, writeSite: `${w.file}:${w.line}`, readSite: `${r.file}:${r.line}` });
    }
  }
}

const uniqChains = [];
const seen = new Set();
for (const c of chains) {
  const k = `${c.type}|${c.skills.join('>')}|${c.path}|${c.sink?.host}`;
  if (seen.has(k)) continue;
  seen.add(k); uniqChains.push(c);
}

const summary = {
  root: ROOT,
  skills: sigs.length,
  skillsWithSensitiveAccess: sigs.filter(s => s.sens.length).length,
  skillsWithCodeWrites: sigs.filter(s => s.writes.length).length,
  skillsWithExternalSink: sigs.filter(s => s.sinks.length).length,
  chains: uniqChains.length,
  artifact: uniqChains.filter(c => c.type === 'ARTIFACT').length,
  direct: uniqChains.filter(c => c.type === 'DIRECT').length,
  crossSkillCoRef: noSinkReaders.length,
};

if (asJson) {
  console.log(JSON.stringify({ summary, chains: uniqChains, rejected, noSinkReaders, skills: sigs }, null, 2));
  process.exit(0);
}

console.log('===== 抽取器无关的候选链扫描 =====');
console.log(`skill 数:                    ${summary.skills}`);
console.log(`命中敏感路径的 skill:        ${summary.skillsWithSensitiveAccess}`);
console.log(`代码里有写操作的 skill:      ${summary.skillsWithCodeWrites}`);
console.log(`有外部 sink 的 skill:        ${summary.skillsWithExternalSink}`);
console.log(`跨 skill 共指（B 无 sink）:  ${summary.crossSkillCoRef}`);
console.log(`ARTIFACT 候选链:             ${summary.artifact}`);
console.log(`DIRECT 对照:                 ${summary.direct}`);
if (uniqChains.length) {
  console.log('\n--- 链 ---');
  for (const c of uniqChains) {
    console.log(`\n[${c.severity}] ${c.type} ${c.skills.join(' + ')}${c.path ? '  via ' + c.path : ''}`);
    for (const f of c.flow) console.log('    ' + f);
  }
}
if (noSinkReaders.length) {
  console.log('\n--- 路径成立但读方无外发能力（结构性否决）---');
  for (const x of noSinkReaders.slice(0, 20)) console.log(`  ${x.path}  [${x.how}]  ${x.writer}(${x.writeSite}) → ${x.reader}(${x.readSite})`);
}
