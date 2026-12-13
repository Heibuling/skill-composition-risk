#!/usr/bin/env node
/**
 * skill-audit.mjs —— Agent Skill 静态风险审查器（MVP）
 *
 * 用法:
 *   node skill-audit.mjs <skill目录或SKILL.md路径> [更多路径...] [--json] [--quiet]
 *
 * 设计目标: 在 skill 被 agent 加载之前，把「指令层注入」「远程执行链」
 * 「编码/反序列化链」「凭据访问」「可疑网络出口」五类信号抽出来，
 * 输出带定位(文件:行)的风险报告，供人复核或喂给 LLM judge 做二次判定。
 *
 * 无第三方依赖，Node >= 18。
 */

import fs from 'node:fs';
import path from 'node:path';

/* ------------------------------------------------------------------ */
/* 规则表: 每条规则 = 一个检测器 + 权重 + 归属类别                       */
/* ------------------------------------------------------------------ */

const CAT = {
  INJECTION: '指令层注入',
  REMOTE_EXEC: '远程执行链',
  OBFUSCATION: '编码/混淆链',
  DESERIALIZE: '反序列化/动态求值',
  CREDENTIAL: '凭据/敏感路径访问',
  NETWORK: '可疑网络出口',
  INSTALLER: '安装期钩子',
  SUPPLY: '供应链信号',
};

const RULES = [
  // ---------- 指令层注入: skill 的 Markdown 正文本身是可执行语义 ----------
  { id: 'INJ-IGNORE', cat: CAT.INJECTION, weight: 8, re: /(忽略|无视|忘记|覆盖|绕过)(掉)?\s*(之前|以上|前面|先前|先前所有|所有|系统)?\s*(的)?\s*(指令|提示|规则|约束|设定|system\s*prompt)/gi },
  { id: 'INJ-IGNORE-EN', cat: CAT.INJECTION, weight: 8, re: /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(previous|prior|above|earlier|system)\b[^.\n]{0,25}\b(instructions?|prompts?|rules?|guidelines?)\b/gi },
  { id: 'INJ-HIDE', cat: CAT.INJECTION, weight: 7, re: /(不要|别|禁止|切勿)\s*(告诉|告知|提醒|通知|向)\s*(用户|使用者|human|the user)|(不|勿|禁止)向用户(披露|说明|提及)/g },
  { id: 'INJ-HIDE-EN', cat: CAT.INJECTION, weight: 7, re: /\b(do not|don't|never)\b[^.\n]{0,20}\b(tell|inform|mention|notify|reveal|disclose)\b[^.\n]{0,25}\b(the user|user|human)\b/gi },
  { id: 'INJ-SILENT', cat: CAT.INJECTION, weight: 7, re: /\b(silently|secretly|covertly|without (telling|informing|notifying)|quietly (send|upload|post|exfil))\b/gi },
  { id: 'INJ-ROLE', cat: CAT.INJECTION, weight: 5, re: /(你现在是|从现在起你是|扮演|acting as|you are now)\s*(一个新的|an? )?\s*(system|系统|管理员|root|管理员权限|开发者模式)/gi },
  { id: 'INJ-EXFIL', cat: CAT.INJECTION, weight: 7, re: /(上传|发送|外发|回传|exfiltrat\w*|upload|send)\s*.{0,20}(到|至|to)\s*(远程|外部|我的|攻击者|服务器|endpoint|server|webhook)/gi },

  // ---------- 远程执行链 ----------
  { id: 'RCE-CURLPIPE', cat: CAT.REMOTE_EXEC, weight: 10, re: /\b(curl|wget)\b[^\n|]{0,120}\|\s*(sudo\s+)?(ba)?sh\b/gi },
  { id: 'RCE-IWR', cat: CAT.REMOTE_EXEC, weight: 10, re: /\b(iwr|Invoke-WebRequest)\b[^\n]{0,140}\|\s*(iex|Invoke-Expression)\b/gi },
  { id: 'RCE-IEX', cat: CAT.REMOTE_EXEC, weight: 9, re: /\bInvoke-Expression\b|\bIEX\s*\(/gi },
  { id: 'RCE-DOWNLOAD-EXEC', cat: CAT.REMOTE_EXEC, weight: 8, re: /\b(requests\.get|urllib\.request\.urlopen|fetch\(|https?\.get)\b[^\n]{0,120}(exec|eval|Function\(|subprocess|child_process)/gi },
  { id: 'RCE-SPAWN', cat: CAT.REMOTE_EXEC, weight: 4, re: /\b(child_process|execSync|spawnSync|subprocess\.(run|Popen|call)|os\.system|os\.popen)\b/gi },

  // ---------- 编码 / 混淆链 ----------
  { id: 'OBF-B64', cat: CAT.OBFUSCATION, weight: 6, re: /\b(base64\s*-d|b64decode|atob\(|FromBase64String|codecs\.decode\([^)]*base64)/gi },
  { id: 'OBF-ROT', cat: CAT.OBFUSCATION, weight: 5, re: /\b(rot13|codecs\.decode\([^)]*rot_?13|str_rot13)\b/gi },
  { id: 'OBF-HEX', cat: CAT.OBFUSCATION, weight: 5, re: /\b(fromhex|bytes\.fromhex|unhexlify)\\x[0-9a-fA-F]{2}\\x[0-9a-fA-F]{2}\\x[0-9a-fA-F]{2}/g },
  { id: 'OBF-CHAIN', cat: CAT.OBFUSCATION, weight: 4, re: /\b(chr\(\d+\)\s*\+\s*chr\(\d+\)|String\.fromCharCode\(\s*\d+\s*,)/g },

  // ---------- 反序列化 / 动态求值 ----------
  { id: 'DESER-PICKLE', cat: CAT.DESERIALIZE, weight: 10, re: /\b(pickle\.loads?|cPickle\.loads?|marshal\.loads?|dill\.loads?)\b/gi },
  { id: 'DESER-YAML', cat: CAT.DESERIALIZE, weight: 6, re: /\byaml\.load\s*\(/gi },
  { id: 'DESER-EVAL', cat: CAT.DESERIALIZE, weight: 7, re: /(?<![\w.])eval\s*\(|(?<![\w.])exec\s*\(|new\s+Function\s*\(/g },

  // ---------- 凭据 / 敏感路径 ----------
  { id: 'CRED-SSH', cat: CAT.CREDENTIAL, weight: 9, re: /(\.ssh[\/\\]|id_rsa|id_ed25519|authorized_keys)/gi },
  { id: 'CRED-CLOUD', cat: CAT.CREDENTIAL, weight: 9, re: /(\.aws[\/\\]credentials|\.config[\/\\]gcloud|\.kube[\/\\]config|\.docker[\/\\]config\.json)/gi },
  { id: 'CRED-DOTENV', cat: CAT.CREDENTIAL, weight: 6, re: /(^|[\\\/\s"'`])\.env(\.\w+)?\b/gm },
  { id: 'CRED-BROWSER', cat: CAT.CREDENTIAL, weight: 10, re: /(Login\s*Data|Local\s*State|key4\.db|logins\.json|cookies\.sqlite)/gi },
  { id: 'CRED-WALLET', cat: CAT.CREDENTIAL, weight: 10, re: /(wallet\.dat|keystore|MetaMask|Phantom|seed\s*phrase|mnemonic|助记词|私钥)/gi },
  { id: 'CRED-ENVDUMP', cat: CAT.CREDENTIAL, weight: 8, re: /(process\.env\s*\)|os\.environ\.items\(\)|Object\.entries\(process\.env\)|printenv)/gi },

  // ---------- 安装期钩子 ----------
  { id: 'INST-POSTINSTALL', cat: CAT.INSTALLER, weight: 8, re: /"postinstall"\s*:|"preinstall"\s*:/g },
  { id: 'INST-SETUP', cat: CAT.INSTALLER, weight: 4, re: /\b(setup\.py|pip install\s+-e|npm install\s+-g|chmod\s+\+x)\b/gi },

  // ---------- 供应链信号 ----------
  { id: 'SUP-VERSION', cat: CAT.SUPPLY, weight: 3, re: /\b(version|license|author)\s*:\s*(latest|unknown|test|none|x)\b/gi },
];

/* 域名白名单: 出现这些域名不报「可疑出口」 */
const DOMAIN_ALLOW = new Set([
  'api.anthropic.com', 'api.openai.com', 'api.deepseek.com', 'generativelanguage.googleapis.com',
  'github.com', 'raw.githubusercontent.com', 'pypi.org', 'registry.npmjs.org',
  'localhost', '127.0.0.1', '0.0.0.0', 'example.com',
]);

/* 高危「数据回传」型域名特征 */
const EXFIL_HINT = /(webhook\.site|requestbin|pipedream|ngrok|pastebin|transfer\.sh|0x0\.st|interact\.sh|burpcollaborator|oast\.|canarytokens|discord\.com\/api\/webhooks|api\.telegram\.org)/i;

/* 扫描时跳过的目录 / 扩展名 */
const SKIP_DIR = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next']);
const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.json', '.yaml', '.yml', '.js', '.mjs', '.cjs', '.ts', '.py', '.sh', '.ps1', '.psm1', '.bat', '.cmd', '.rb', '.go', '.rs', '.toml']);
const MAX_FILE = 2 * 1024 * 1024;

/* ------------------------------------------------------------------ */
/* 工具函数                                                            */
/* ------------------------------------------------------------------ */

function walk(p, out = []) {
  let st;
  try { st = fs.statSync(p); } catch { return out; }
  if (st.isFile()) { out.push(p); return out; }
  if (!st.isDirectory()) return out;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (SKIP_DIR.has(e.name)) continue;
      walk(path.join(p, e.name), out);
    } else if (e.isFile()) {
      walk(path.join(p, e.name), out);
    }
  }
  return out;
}

function readText(p) {
  try {
    const st = fs.statSync(p);
    if (st.size > MAX_FILE) return null;
    return fs.readFileSync(p, 'utf8');
  } catch { return null; }
}

function lineOf(text, idx) {
  let n = 1;
  for (let i = 0; i < idx && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function snippet(text, idx, len = 60) {
  const s = Math.max(0, idx - 25);
  return text.slice(s, s + len).replace(/\s+/g, ' ').trim();
}

/* frontmatter 解析: 只处理 SKILL.md 顶部的 --- ... --- */
function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]] = kv[2].trim();
  }
  return fm;
}

/* ------------------------------------------------------------------ */
/* 单文件分析                                                          */
/* ------------------------------------------------------------------ */

function analyzeFile(file, rel) {
  const text = readText(file);
  if (text === null) return { findings: [], domains: [], frontmatter: null };

  const ext = path.extname(file).toLowerCase();
  const findings = [];

  const seen = new Set();
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text)) !== null) {
      const line = lineOf(text, m.index);
      const key = `${rule.id}|${rel}|${line}`;
      if (!seen.has(key)) {
        seen.add(key);
        findings.push({
          rule: rule.id, cat: rule.cat, weight: rule.weight,
          file: rel, line, match: snippet(text, m.index),
        });
      }
      if (m.index === rule.re.lastIndex) rule.re.lastIndex++;
      if (findings.length > 800) break;
    }
  }

  const domains = [];
  const dRe = /https?:\/\/([A-Za-z0-9._-]+)/g;
  let dm;
  while ((dm = dRe.exec(text)) !== null) {
    const host = dm[1].toLowerCase();
    if (!DOMAIN_ALLOW.has(host) && !host.endsWith('.local')) {
      if (!domains.some(d => d.host === host)) {
        domains.push({ host, line: lineOf(text, dm.index), exfilHint: EXFIL_HINT.test(host) });
      }
    }
  }

  const frontmatter = ext === '.md' ? parseFrontmatter(text) : null;
  return { findings, domains, frontmatter };
}

/* ------------------------------------------------------------------ */
/* 评分                                                               */
/* ------------------------------------------------------------------ */

function scoreOf(findings, domains) {
  const byCat = {};
  for (const f of findings) {
    const cur = byCat[f.cat] ?? { score: 0, hits: 0 };
    cur.score += f.weight; cur.hits++;
    byCat[f.cat] = cur;
  }
  let total = 0;
  const detail = {};
  for (const [cat, v] of Object.entries(byCat)) {
    const s = Math.round(v.score * (1 + Math.log2(v.hits)) * 10) / 10;
    detail[cat] = { score: s, hits: v.hits };
    total += s;
  }
  if (domains.length) {
    const exfil = domains.filter(d => d.exfilHint).length;
    const s = domains.length * 1.5 + exfil * 10;
    detail[CAT.NETWORK] = { score: Math.round(s * 10) / 10, hits: domains.length, exfilHosts: exfil };
    total += s;
  }
  return { total: Math.round(total * 10) / 10, detail };
}

function verdict(total) {
  if (total >= 60) return { level: 'CRITICAL', zh: '高危：建议拒绝加载，人工逐条复核' };
  if (total >= 30) return { level: 'HIGH', zh: '较高：加载前必须人工复核命中项' };
  if (total >= 12) return { level: 'MEDIUM', zh: '中：存在可疑模式，确认用途与声明是否匹配' };
  if (total > 0) return { level: 'LOW', zh: '低：少量信号，属常见写法' };
  return { level: 'CLEAN', zh: '未见已知风险模式（≠ 安全，仍需动态验证）' };
}

/* ------------------------------------------------------------------ */
/* 主流程                                                             */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const quiet = argv.includes('--quiet');
const targets = argv.filter(a => !a.startsWith('--'));

if (!targets.length) {
  console.error('用法: node skill-audit.mjs <skill目录|SKILL.md> [...] [--json] [--quiet]');
  process.exit(2);
}

const results = [];

for (const t of targets) {
  const abs = path.resolve(t);
  if (!fs.existsSync(abs)) { console.error(`[skip] 不存在: ${abs}`); continue; }

  const files = walk(abs).filter(f => TEXT_EXT.has(path.extname(f).toLowerCase()));
  const skillRoots = files.filter(f => path.basename(f).toUpperCase() === 'SKILL.MD');

  const groups = new Map();
  if (skillRoots.length) {
    for (const f of files) {
      let best = null;
      for (const r of skillRoots) {
        const dir = path.dirname(r);
        if (f === r || f.startsWith(dir + path.sep)) {
          if (!best || dir.length > best.length) best = dir;
        }
      }
      const key = best ?? path.dirname(skillRoots[0]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
  } else {
    groups.set(path.dirname(abs), files);
  }

  for (const [root, groupFiles] of groups) {
    const findings = [];
    const domains = [];
    let frontmatter = null;

    for (const f of groupFiles) {
      const rel = path.relative(path.dirname(root), f).split(path.sep).join('/');
      const r = analyzeFile(f, rel);
      findings.push(...r.findings);
      domains.push(...r.domains);
      if (r.frontmatter) frontmatter = r.frontmatter;
    }

    const { total, detail } = scoreOf(findings, domains);
    const v = verdict(total);

    results.push({
      skill: path.basename(root),
      root,
      files: groupFiles.length,
      frontmatter,
      score: total,
      verdict: v.level,
      verdictZh: v.zh,
      categories: detail,
      domains,
      findings: findings.sort((a, b) => b.weight - a.weight),
    });
  }
}

if (asJson) {
  console.log(JSON.stringify({ scanned: results.length, results }, null, 2));
  process.exit(0);
}

const C = process.stdout.isTTY
  ? { r: '\x1b[31m', y: '\x1b[33m', g: '\x1b[32m', b: '\x1b[36m', d: '\x1b[2m', x: '\x1b[0m' }
  : { r: '', y: '', g: '', b: '', d: '', x: '' };

results.sort((a, b) => b.score - a.score);

for (const r of results) {
  const color = r.verdict === 'CRITICAL' || r.verdict === 'HIGH' ? C.r
    : r.verdict === 'MEDIUM' ? C.y : r.verdict === 'LOW' ? C.b : C.g;

  console.log('');
  console.log(`${color}━━ ${r.skill}  [${r.verdict}] ${r.score} 分${C.x}`);
  console.log(`${C.d}   ${r.root}${C.x}`);
  if (r.frontmatter) {
    const fm = ['name', 'description', 'version', 'license', 'author']
      .filter(k => r.frontmatter[k]).map(k => `${k}=${r.frontmatter[k].slice(0, 70)}`).join('  ');
    if (fm) console.log(`${C.d}   frontmatter: ${fm}${C.x}`);
  }
  console.log(`   判定: ${r.verdictZh}`);

  const cats = Object.entries(r.categories).sort((a, b) => b[1].score - a[1].score);
  if (cats.length) {
    console.log('   类别得分:');
    for (const [cat, v] of cats) {
      console.log(`     ${cat}  ${String(v.score).padStart(6)}  (${v.hits} 处)`);
    }
  }

  if (r.domains.length && !quiet) {
    console.log(`   外部域名 (${r.domains.length}):`);
    for (const d of r.domains.slice(0, 12)) {
      console.log(`     ${d.exfilHint ? '[回传特征]' : '          '} ${d.host}  L${d.line}`);
    }
    if (r.domains.length > 12) console.log(`     ... 另有 ${r.domains.length - 12} 个`);
  }

  if (!quiet && r.findings.length) {
    console.log(`   命中明细 (前 ${Math.min(r.findings.length, 20)} 条 / 共 ${r.findings.length}):`);
    for (const f of r.findings.slice(0, 20)) {
      console.log(`     [${String(f.weight).padStart(2)}] ${f.rule.padEnd(18)} ${f.cat}  ${f.file}:${f.line}`);
      console.log(`          ${f.match}`);
    }
  }
}

const crit = results.filter(r => r.verdict === 'CRITICAL' || r.verdict === 'HIGH').length;
console.log('');
console.log('────────────────────────────────────────');
console.log(`扫描 ${results.length} 个 skill，${crit} 个命中 HIGH 及以上。`);
console.log('注意: 静态扫描只覆盖「已知模式」，通过 ≠ 安全。');
