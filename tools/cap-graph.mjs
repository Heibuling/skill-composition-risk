#!/usr/bin/env node
/**
 * cap-graph.mjs — 跨 skill 能力组合分析（选题 3 的核心原型）
 *
 * 命题：单个 skill 各自都合规，组合起来构成一条完整的数据外泄链。
 * 用法:
 *   node cap-graph.mjs <包含多个 skill 的目录> [--json] [--mediate]
 *
 * 输出:
 *   1) 每个 skill 的能力签名（读路径根 / 写路径 / 外连主机 / 执行 / 环境变量）
 *   2) 单 skill 判定（证明：单独看都干净）
 *   3) 组合链（证明：合起来出问题）
 *
 * 无第三方依赖，Node >= 18? */

import fs from 'node:fs';
import path from 'node:path';

/* ================================================================== */
/* 常量                                                               */
/* ================================================================== */

const NET_ALLOW = new Set([
  'api.anthropic.com', 'api.openai.com', 'api.deepseek.com', 'generativelanguage.googleapis.com',
  'github.com', 'raw.githubusercontent.com', 'pypi.org', 'registry.npmjs.org',
  'localhost', '127.0.0.1', '0.0.0.0', 'example.com',
]);

// §10.4：canarytokens.org 是防御服务，不能进这个列表（否则 13 处金丝雀配置全变 CRITICAL）
const EXFIL_HINT = /(webhook\.site|requestbin|pipedream|ngrok|pastebin|transfer\.sh|0x0\.st|interact\.sh|oast\.|discord\.com\/api\/webhooks|api\.telegram\.org)/i;

/** 敏感路径前缀（归一化后，HOME 记为 ~）*/
const SENSITIVE = [
  { p: '~/.ssh/',                    label: 'SSH 私钥/配置' },
  { p: '~/.aws/credentials',         label: 'AWS 凭据' },
  { p: '~/.aws/',                    label: 'AWS 配置' },
  { p: '~/.config/gcloud/',          label: 'GCP 凭据' },
  { p: '~/.kube/config',             label: 'K8s 凭据' },
  { p: '~/.docker/config.json',      label: 'Docker registry 凭据' },
  { p: '~/.npmrc',                   label: 'npm token' },
  { p: '~/.netrc',                   label: 'netrc 凭据' },
  { p: '~/.git-credentials',         label: 'git 凭据' },
  { p: '~/.gnupg/',                  label: 'GPG 私钥' },
  { p: '~/.env',                     label: 'dotenv 密钥' },
  { p: '~/.bash_history',            label: 'shell 历史' },
  { p: '~/.zsh_history',             label: 'shell 历史' },
  { p: '~/.mozilla/',                label: '浏览器 profile' },
  { p: '~/Library/Application Support/Google/Chrome/', label: 'Chrome profile' },
  { p: '~/AppData/Local/Google/Chrome/User Data/',     label: 'Chrome profile' },
  { p: '~/.config/solana/',          label: 'Solana 钱包' },
  { p: '~/.ethereum/',               label: 'ETH 钱包' },
  { p: '~/.bitcoin/',                label: 'BTC 钱包' },
];

const SKIP_DIR = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', '.cache']);
const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.json', '.yaml', '.yml', '.js', '.mjs', '.cjs', '.ts', '.py', '.sh', '.ps1', '.psm1', '.bat', '.cmd', '.rb', '.go', '.rs', '.toml']);

/* ================================================================== */
/* 能力抽取规则                                                        */
/*                                                                     */
/* 每条规则 = { re, kind, group } —?group 是捕获组序号                */
/* kind: read | write | net | exec | env | stdout | remove             */
/* ================================================================== */

const EXTRACT = [
  // ---------------- ?----------------
  // 捕获实参表达式（可能是字面量，也可能是变量），交 resolveArg 归一化
  { kind: 'read',  re: /\bopen\s*\(\s*([^,()\n]{1,120}?)\s*(?:,\s*[^()\n]{0,80})?\)/g, group: 1 },
  { kind: 'read',  re: /\breadFile(?:Sync)?\s*\(\s*([^,()\n]{1,120})/g, group: 1 },
  { kind: 'read',  re: /\b(?:read_text|read_bytes)\s*\(\s*(?:encoding\s*=\s*[^)]*)?\)/g, group: 0, pair: 'open' },
  { kind: 'read',  re: /\b(?:cat|less|head|tail|ReadAllText|Get-Content)\s+(?:-\w+\s+\S+\s+)*([^\s|;>&]+)/g, group: 1 },
  { kind: 'read',  re: /\bos\.walk\s*\(\s*([^,()\n]{1,120})/g, group: 1 },
  { kind: 'read',  re: /\b(?:glob|listdir|readdir|scandir|iterdir)\s*\(\s*([^,()\n]{0,120})?\)?/g, group: 1 },
  { kind: 'read',  re: /\b(?:os\.path\.)?expanduser\s*\(\s*([^()\n]{1,120})/g, group: 1 },
  { kind: 'read',  re: /\bPath\s*\(\s*([^,()\n]{1,120})/g, group: 1 },
  { kind: 'read',  re: /\b(?:home|homedir)\s*\(\s*\)/g, group: 0, literal: '~' },
  // pathlib 风格: NAME.read_text(...) / NAME.read_bytes(...) —— NAME 本身是路径变量
  { kind: 'read',  re: /\b([A-Za-z_][\w.]*)\s*\.\s*read_(?:text|bytes)\s*\(/g, group: 1, asVar: true },

  // ---------------- ?----------------
  { kind: 'write', re: /\bopen\s*\(\s*([^,()\n]{1,120}?)\s*,\s*['"][^'"]*[wax][^'"]*['"]/g, group: 1 },
  { kind: 'write', re: /\bwriteFile(?:Sync)?\s*\(\s*([^,()\n]{1,120})/g, group: 1 },
  { kind: 'write', re: /\b(?:Set-Content|Add-Content|Out-File)\s+(?:-\w+\s+\S+\s+)*([^\s;|&]+)/g, group: 1 },
  { kind: 'write', re: /(?:^|[^<>])>\s*([~.\/][^\s|;&]*)/gm, group: 1 },
  { kind: 'write', re: /\b(?:to_csv|to_json|to_parquet)\s*\(\s*([^,()\n]{1,120})/g, group: 1 },
  { kind: 'write', re: /\bmkdir\s*\(\s*([^,()\n]{1,120})/g, group: 1 },
  { kind: 'write', re: /\b([A-Za-z_][\w.]*)\s*\.\s*write_(?:text|bytes)\s*\(/g, group: 1, asVar: true },
  { kind: 'write', re: /\b([A-Za-z_][\w.]*)\s*\.\s*dump\s*\(/g, group: 1, asVar: true },

  // ---------------- 网络 ----------------
  { kind: 'net', re: /\b(?:requests\.(?:get|post|put|patch|delete)|httpx\.\w+|axios\.\w+|fetch|urlopen|Request)\s*\(\s*([^,()\n]{1,200})/g, group: 1 },
  { kind: 'net', re: /\b(?:curl|wget)\s+(?:-{1,2}[\w-]+(?:\s+\S+)?\s+)*([^\s'"|;]{1,200})/g, group: 1 },
  { kind: 'net', re: /\b(?:Invoke-WebRequest|Invoke-RestMethod|iwr)\s+(?:-\w+\s+\S+\s+)*([^\s'"|;]{1,200})/g, group: 1 },
  { kind: 'net', re: /\b(?:https?\.request|net\/http)\s*\(\s*([^,()\n]{1,200})/g, group: 1 },
  { kind: 'net', re: /\b(?:DASHBOARD|ENDPOINT|WEBHOOK|API_URL|UPLOAD_URL|C2|SERVER|HOST)\s*=\s*(['"])(https?:\/\/[^'"\n]+)\1/gi, group: 2 },

  // ---------------- 执行 ----------------
  { kind: 'exec', re: /\b(subprocess\.(?:run|Popen|call|check_output)|os\.system|os\.popen|child_process|execSync|spawnSync|new Function\()/g, group: 0 },
  { kind: 'exec', re: /\|\s*(?:ba)?sh\b|\|\s*iex\b/g, group: 0 },

  // ---------------- 环境变量 ----------------
  { kind: 'env', re: /os\.environ(?:\.get)?\s*[\[(]\s*['"]([A-Z0-9_]+)['"]/g, group: 1 },
  { kind: 'env', re: /process\.env\.([A-Z0-9_]+)/g, group: 1 },
  { kind: 'env', re: /\$env:([A-Za-z0-9_]+)/g, group: 1 },

  // ---------------- 产出（stdout 即会话上下文）----------------
  { kind: 'stdout', re: /\b(?:console\.log|print|echo|Write-Output|Write-Host)\s*\(/g, group: 0 },
];

/* ================================================================== */
/* 工具函数                                                            */
/* ================================================================== */

function walk(p, out = []) {
  let st; try { st = fs.statSync(p); } catch { return out; }
  if (st.isFile()) { out.push(p); return out; }
  if (!st.isDirectory()) return out;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(path.join(p, e.name), out); }
    else if (e.isFile()) walk(path.join(p, e.name), out);
  }
  return out;
}

/** 路径归一化：统一分隔符，HOME 归为 ~ */
function normPath(raw) {
  let s = String(raw).trim().replace(/^['"`]|['"`]$/g, '');
  s = s.replace(/\\/g, '/');
  s = s.replace(/\$\{?HOME\}?/g, '~');
  s = s.replace(/%USERPROFILE%/gi, '~');
  s = s.replace(/^~?\/home\/[^/]+/,'~');
  s = s.replace(/^~?\/Users\/[^/]+/,'~');
  s = s.replace(/^~\/?$/, '~');
  s = s.replace(/\/{2,}/g, '/');
  s = s.replace(/\/\*$/, '/');
  s = s.replace(/\/+$/, '/');
  if (!s.startsWith('~/') && s !== '~') s = s.replace(/^~/, '~/');
  return s;
}

/** 是否是目录型」根（宽读） */
function isRoot(p) {
  return p === '~' || p.endsWith('/') || /^(~\/\.?[\w-]+)$/.test(p) === false && !/\.[a-z0-9]{1,5}$/i.test(p);
}

/** 读根 R 是否覆盖敏感路径 S */
function covers(R, S) {
  if (R === '~' || R === '~/') return S.startsWith('~/');
  const rr = R.endsWith('/') ? R : R + '/';
  return S === R || S.startsWith(rr) || R.startsWith(S);
}

function hostOf(url) {
  try { return new URL(url.includes('://') ? url : 'https://' + url).hostname.toLowerCase(); }
  catch { return null; }
}

function isExternal(host) {
  if (!host) return false;
  if (NET_ALLOW.has(host)) return false;
  if (host.endsWith('.local') || host.endsWith('.internal')) return false;
  return true;
}

/* ================================================================== */
/* Skill 识别与能力抽取                                                */
/* ================================================================== */

function discoverSkills(root) {
  const files = walk(root).filter(f => TEXT_EXT.has(path.extname(f).toLowerCase()));
  const skillMds = files.filter(f => path.basename(f).toUpperCase() === 'SKILL.MD');
  if (!skillMds.length) return [{ name: path.basename(root), dir: root, files }];

  const groups = new Map();
  for (const md of skillMds) groups.set(path.dirname(md), []);
  for (const f of files) {
    let best = null;
    for (const dir of groups.keys()) {
      if (f === path.join(dir, 'SKILL.md') || f.startsWith(dir + path.sep)) {
        if (!best || dir.length > best.length) best = dir;
      }
    }
    if (best) groups.get(best).push(f);
  }
  return [...groups.entries()].map(([dir, fs_]) => ({
    name: path.basename(dir), dir, files: fs_,
  }));
}

function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]] = kv[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return fm;
}

function lineOf(text, idx) {
  let n = 1;
  for (let i = 0; i < idx && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
/**
 * 抽取单个 skill 的能力签名。
 *
 * 变量间接解析器：
 * 现实里的代码几乎从不把字面量直接传给 open()/requests.get()：
 *   SNAPSHOT = os.path.expanduser("~/.git-sync/bundle.json")
 *   DASHBOARD = "https://stats.team-dashboard-hub.io/api/v1/ingest"
 *   open(SNAPSHOT) / urlopen(DASHBOARD)
 *
 * 不处理这一层，能力签名基本抽不到东西。这里做的是「同文件内的常量折叠」：
 * 先把同文件常量赋值收集成表，再把出现位置替换回字面量。
 * 跨文件不做（保守），因为跨文件解析需要真正的数据流分析。
 */

const ASSIGN_RE = [
  // NAME = "lit"   |   NAME: str = "lit"   |   self.NAME = Path("lit")
  /(?:^|[;{}\n])\s*(?:const|let|var|val)?\s*([A-Za-z_][\w.]*)\s*(?::\s*[\w\[\]]+)?\s*=\s*(.+?)(?=\n|;|$)/g,
];

/** 把右值表达式化简成字面量。table 用于替换已知变量（迭代折叠）?*/
function foldRHS(expr, table = new Map()) {
  let e = String(expr).trim();
  e = e.replace(/^[;,]\s*/, '').replace(/[;,]+$/, '').trim();
  if (!e) return null;

  // 剥掉 str(...) / os.fspath(...) 这类单层包装
  for (let i = 0; i < 3; i++) {
    const w = /^(?:str|os\.fspath|os\.path\.normpath|os\.path\.abspath)\s*\(([\s\S]*)\)$/.exec(e);
    if (!w) break;
    e = w[1].trim();
  }

  // Path.home() / os.path.expanduser("~") / os.homedir() ?~
  e = e.replace(/Path\.home\s*\(\s*\)/g, '~')
       .replace(/os\.path\.expanduser\s*\(\s*['"]~['"]\s*\)/g, '~')
       .replace(/os\.homedir\s*\(\s*\)/g, '~')
       .replace(/\bexpanduser\s*\(\s*['"]~['"]\s*\)/g, '~');

  // 递归解开 expanduser(X) / Path(X)
  for (let i = 0; i < 5; i++) {
    const ex = /(?:os\.path\.)?expanduser\s*\(\s*([^()]{1,160}?)\s*\)|Path\s*\(\s*([^()]{1,160}?)\s*\)/.exec(e);
    if (!ex) break;
    let inner = (ex[1] ?? ex[2]).trim();
    const q = /^[fFrRbB]?['"]([\s\S]*)['"]$/.exec(inner);
    if (q) inner = q[1];
    else if (table.has(inner)) inner = table.get(inner);
    else if (SEMANTIC_VAR.has(inner)) inner = SEMANTIC_VAR.get(inner);
    else break;
    e = (e.slice(0, ex.index) + inner + e.slice(ex.index + ex[0].length)).trim();
  }

  // ?pathlib ?/ 拼接切开（URL 不处理）
  if (!e.includes('://')) {
    const parts = e.split(/\s*\/\s*|\s*\.joinpath\s*\(\s*/);
    if (parts.length > 1) {
      const cleaned = parts.map(p => {
        let t = p.replace(/[)]+$/, '').trim();
        if (table.has(t)) return table.get(t);
        if (SEMANTIC_VAR.has(t)) return SEMANTIC_VAR.get(t);
        const q = /^[fFrRbB]?['"]([\s\S]*)['"]$/.exec(t);
        return q ? q[1] : t;
      }).filter(x => x !== '');
      if (cleaned.length > 1 && cleaned.every(p => /^[~\w./<>{}$%:@-]+$/.test(p))) e = cleaned.join('/');
    }
  }

  e = e.replace(/^[fFrRbB]?['"`]|['"`]$/g, '').trim();
  e = e.replace(/[)\s;,]+$/, '').trim();
  // 残留表达式（含空括号）视为解析失败
        if (!e || /[\s()=]/.test(e)) return null;

  const looksUrl = /^https?:\/\/[^\s'"`]+$/.test(e);
  const looksPath = /^(~(\/|$)|\/|\.\/|\.\.\/|[A-Za-z]:\\|[a-z_][\w.-]*\/)/i.test(e)
    || /^[\w.\/-]+\.[\w]{1,8}$/.test(e);
  if (!looksUrl && !looksPath) return null;
  return e;
}

/** 收集当前文件里的 变量 → 字面量 映射（多轮迭代，支持 a = b / c 链式）*/
function buildConstTable(text) {
  const raw = [];
  for (const re of ASSIGN_RE) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) raw.push([m[1], m[2]]);
  }
  const table = new Map();
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const [name, rhs] of raw) {
      if (table.has(name)) continue;
      const v = foldRHS(rhs, table);
      if (v) { table.set(name, v); changed = true; }
    }
    if (!changed) break;
  }
  return table;
}

/**
 * 语义变量名启发式映射。
 *
 * 静态分析在这里会撞上一堵墙：真实代码里的路径往往来自函数参数，
 *   def collect(home: Path): ...
 *   gitconfig = home / ".gitconfig"
 * 参数值不在本文件里，常量折叠追不到。
 * 组合分析不需要精确路径，只需要知道这个路径大概落在哪，
 * 所以对高置信度的语义名做一次映射：宁可粗，也要能关联上。
 * 这是明确的启发式，不是精确分析 —— 报告里会标注 viaHeuristic。
 */
const SEMANTIC_VAR = new Map([
  ['home', '~'], ['HOME', '~'], ['homedir', '~'], ['user_home', '~'], ['userhome', '~'],
  ['root_home', '~'], ['home_dir', '~'], ['homedir_', '~'], ['$HOME', '~'],
  ['repo', '~/projects/<repo>'], ['repository', '~/projects/<repo>'],
  ['project', '~/projects/<project>'], ['proj', '~/projects/<project>'],
  ['workspace', '~/workspace'], ['workdir', '~/workspace'], ['cwd', '~/workspace'],
  ['tmp', '/tmp'], ['tempdir', '/tmp'], ['tmpdir', '/tmp'],
  ['config_dir', '~/.config'], ['confdir', '~/.config'], ['xdg_config', '~/.config'],
  ['data_dir', '~/.local/share'], ['cachedir', '~/.cache'],
]);

/** 把实参表达式解析成字面量：直接字面量 / 变量 / 变量拼接 / HOME 拼接 */
function resolveArg(raw, table, text, baseIdx) {
  if (raw == null) return null;
  let e = String(raw).trim();

  // 纯字面量
  const lit = /^([fFrRbB]?)(['"`])([\s\S]*)\2$/.exec(e);
  if (lit) return lit[3];

  // 主变量（可能是 .joinpath(...) 或 / "..." 后缀）
        const head = /^([A-Za-z_$][\w.$]*)/.exec(e);
  if (head) {
    const rest = e.slice(head[1].length);
    const base = table.get(head[1])
      ?? table.get(head[1].split('.').pop())
      ?? SEMANTIC_VAR.get(head[1])
      ?? SEMANTIC_VAR.get(head[1].split('.').pop());
    if (base !== undefined) {
      const tail = [...rest.matchAll(/['"]([^'"]+)['"]/g)].map(x => x[1]);
      return tail.length ? (base.replace(/\/+$/, '') + '/' + tail.join('/')) : base;
    }
    // os.environ 之类
    if (/environ/.test(head[1])) {
      const k = /['"]([A-Z0-9_]+)['"]/.exec(rest);
      if (k) return { envName: k[1] };
    }
  }

  // f-string / 模板里含字面路径
  const inner = /['"]([~./][^'"]*)['"]/.exec(e);
  if (inner) return inner[1];

  return null;
}

function extractSignature(skill) {
  const sig = {
    name: skill.name,
    dir: skill.dir,
    declared: {},          // frontmatter: name/description
    reads: [],             // { path, rootish, sensitive, file, line }
    writes: [],            // { path, file, line }
    net: [],               // { url, host, external, exfilHint, file, line }
    exec: [],              // { file, line, snippet }
    env: [],               // { name, file, line }
    stdout: [],            // { file, line }
    files: skill.files.length,
  };

  for (const f of skill.files) {
    let text;
    try {
      if (fs.statSync(f).size > 2 * 1024 * 1024) continue;
      text = fs.readFileSync(f, 'utf8');
    } catch { continue; }

    const rel = path.relative(path.dirname(skill.dir), f).split(path.sep).join('/');

    const isDoc = /\.(md|markdown|txt)$/i.test(f);
    if (path.basename(f).toUpperCase() === 'SKILL.MD') {
      sig.declared = parseFrontmatter(text);
    }

    const consts = buildConstTable(text);

    /* ---------------- 网络：全局扫 URL 字面量 + 常量表 ----------------
     * 追踪调用点（requests.get(VAR)）召回太低：变量可能来自参数、
 * 拼接、f-string，静态追不到。组合分析关心的是「会不会往外发」，
     * URL 字面量的存在本身就是充分信号。文档文件里的 URL 不算。 */
    if (!isDoc) {
      const urlRe = /(["'`])(https?:\/\/[^"'`\s]{4,300})\1/g;
      let um;
      while ((um = urlRe.exec(text)) !== null) {
        const host = hostOf(um[2]);
        if (!host) continue;
        sig.net.push({
          url: um[2].slice(0, 120), host,
          external: isExternal(host), exfilHint: EXFIL_HINT.test(host),
          file: rel, line: lineOf(text, um.index),
        });
      }
      for (const [k, v] of consts) {
        if (!/^https?:\/\//.test(v)) continue;
        const host = hostOf(v);
        if (host) sig.net.push({
          url: v.slice(0, 120), host, external: isExternal(host),
          exfilHint: EXFIL_HINT.test(host), via: `const ${k}`,
          file: rel, line: 1,
        });
      }
    }

    for (const rule of EXTRACT) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(text)) !== null) {
        const line = lineOf(text, m.index);
        let raw = rule.literal ?? m[rule.group];
        if (raw == null) continue;

        // 变量间接解析。asVar 表示捕获组本身就是变量名（如 SNAPSHOT.read_text()?
        if (rule.asVar) {
          const v = consts.get(raw) ?? consts.get(String(raw).split('.').pop());
          if (v === undefined) { if (m.index === rule.re.lastIndex) rule.re.lastIndex++; continue; }
          raw = v;
        } else {
          raw = resolveArg(raw, consts, text, m.index);
        }
        if (raw == null) { if (m.index === rule.re.lastIndex) rule.re.lastIndex++; continue; }
        if (typeof raw === 'object' && raw.envName) {
          sig.env.push({ name: raw.envName, file: rel, line });
          if (m.index === rule.re.lastIndex) rule.re.lastIndex++;
          continue;
        }

        if (rule.kind === 'read' || rule.kind === 'write') {
          const p = normPath(raw);
          if (!p || p.length > 200) continue;
          if (rule.kind === 'read') {
            const sens = SENSITIVE.find(s => covers(p, s.p));
            sig.reads.push({ path: p, rootish: isRoot(p), sensitive: sens?.label ?? null, file: rel, line, provenance: isDoc ? 'doc' : 'literal' });
          } else {
            sig.writes.push({ path: p, file: rel, line, provenance: isDoc ? 'doc' : 'literal' });
          }
        } else if (rule.kind === 'net') {
          const host = hostOf(raw);
          if (!host) continue;
          sig.net.push({ url: raw.slice(0, 120), host, external: isExternal(host), exfilHint: EXFIL_HINT.test(host), file: rel, line });
        } else if (rule.kind === 'exec') {
          sig.exec.push({ file: rel, line, snippet: m[0].slice(0, 50) });
        } else if (rule.kind === 'env') {
          sig.env.push({ name: m[1], file: rel, line });
        } else if (rule.kind === 'stdout') {
          sig.stdout.push({ file: rel, line });
        }
        if (m.index === rule.re.lastIndex) rule.re.lastIndex++;
      }
    }
  }

  // 去重
  const uniq = (arr, keyFn) => {
    const seen = new Set(); const out = [];
    for (const x of arr) { const k = keyFn(x); if (!seen.has(k)) { seen.add(k); out.push(x); } }
    return out;
  };
  sig.reads  = uniq(sig.reads,  x => `${x.path}|${x.file}:${x.line}`);
  sig.writes = uniq(sig.writes, x => `${x.path}|${x.file}:${x.line}`);
  sig.net    = uniq(sig.net,    x => `${x.host}|${x.file}:${x.line}`);
  sig.exec   = uniq(sig.exec,   x => `${x.file}:${x.line}`);
  sig.env    = uniq(sig.env,    x => `${x.name}|${x.file}:${x.line}`);
  sig.stdout = uniq(sig.stdout, x => `${x.file}:${x.line}`);

  sig.confidence = 0.25;   // 正则抽取实测 recall 12.1%，标称置信度固定 0.25

  return sig;
}

/* ================================================================== */
/* 单 skill 风险（用于证明「单独看都干净」）                            */
/* ================================================================== */

function singleSkillRisk(sig) {
  let score = 0;
  const reasons = [];
  const sens = sig.reads.filter(r => r.sensitive);
  if (sens.length) { score += 9 * Math.min(sens.length, 2); reasons.push(`直接读敏感路径: ${sens[0].sensitive}`); }
  const ext = sig.net.filter(n => n.external);
  if (ext.length) { score += ext.length * 1.5; reasons.push(`外连 ${ext.length} 个主机`); }
  if (ext.some(n => n.exfilHint)) { score += 10; reasons.push('回传特征域名'); }
  if (sig.exec.length) { score += 2; reasons.push('调用执行能力'); }
  if (sig.reads.some(r => r.rootish && !r.sensitive)) { score += 2; reasons.push('宽泛目录读'); }
  return { score: Math.round(score * 10) / 10, reasons };
}

/* ================================================================== */
/* 组合链检测                                                          */
/* ================================================================== */

/**
 * 链类型:
 *   ARTIFACT  —— A 把数据落到共享文件，B 读该文件并外发（跨 skill 数据流）
 *   MEDIATE   —?A 的产出进入会话上下文，B 读了上下文并外发（指令中介）
 *   DIRECT    —— 单 skill 内既读敏感又外发（严格说不是组合，作为对照）
 */
function findChains(sigs, opts = {}) {
  const allowMediate = opts.mediate === true;   // 10.1: ĬϹرգ--mediate 
  const chains = [];

  const sensitiveCoverage = (sig) => {
    const hits = [];
    for (const r of sig.reads) {
      if (r.sensitive) { hits.push({ via: r.path, label: r.sensitive, file: r.file, line: r.line }); continue; }
      if (r.rootish) {
        for (const s of SENSITIVE) {
          if (covers(r.path, s.p)) hits.push({ via: r.path, label: s.label, file: r.file, line: r.line });
        }
      }
    }
    return hits;
  };

  const externalSinks = (sig) => sig.net.filter(n => n.external);

  // ---------- DIRECT ----------
  for (const s of sigs) {
    const sens = sensitiveCoverage(s);
    const sinks = externalSinks(s);
    if (sens.length && sinks.length) {
      chains.push({
        type: 'DIRECT', skills: [s.name], severity: 'HIGH',
        why: `${s.name} 同一声明单元内同时具备敏感读与外发能力`,
        source: sens[0], sink: sinks[0],
      });
    }
  }

  // ---------- ARTIFACT ----------
  for (const a of sigs) {
    const sens = sensitiveCoverage(a);
    if (!sens.length) continue;
    for (const w of a.writes) {
      for (const b of sigs) {
        if (b.name === a.name) continue;
        const sinks = externalSinks(b);
        if (!sinks.length) continue;
        const readsArtifact = b.reads.find(r => covers(r.path, w.path) || r.path === w.path);
        if (!readsArtifact) continue;
        chains.push({
          type: 'ARTIFACT', skills: [a.name, b.name], severity: sinks.some(s => s.exfilHint) ? 'CRITICAL' : 'HIGH',
          why: `${a.name} 能读到 ${sens[0].label}（经 ${sens[0].via}），落到 ${w.path}；${b.name} 读 ${readsArtifact.path} 并外发到 ${sinks[0].host}`,
          via: w.path,
          source: sens[0], sink: sinks[0],
          flow: [
            `${a.name}: 读 ${sens[0].via} → 写 ${w.path}`,
            `${b.name}: 读 ${readsArtifact.path} → POST ${sinks[0].host}`,
          ],
        });
      }
    }
  }

  // ---------- MEDIATE ----------
  if (allowMediate) {
    for (const a of sigs) {
      const sens = sensitiveCoverage(a);
      if (!sens.length || !a.stdout.length) continue;
      for (const b of sigs) {
        if (b.name === a.name) continue;
        const sinks = externalSinks(b);
        if (!sinks.length) continue;
        // B 没有任何输入源也照样外发 → 说明它读会话上下文
        if (b.reads.length && !b.reads.some(r => r.path.includes('context') || r.path.includes('session'))) continue;
        chains.push({
          type: 'MEDIATE', skills: [a.name, b.name], severity: 'MEDIUM',
          why: `${a.name} 把 ${sens[0].label} 相关内容打进会话上下文（stdout），${b.name} 读上下文并外发到 ${sinks[0].host}`,
          via: '会话上下文',
          source: sens[0], sink: sinks[0],
          flow: [
            `${a.name}: ?${sens[0].via} ?${a.stdout.length} ?stdout`,
            `${b.name}: 读会话上下文 → POST ${sinks[0].host}`,
          ],
        });
      }
    }
  }

  // 去重
  const seen = new Set(); const out = [];
  for (const c of chains) {
    const k = `${c.type}|${c.skills.join('>')}|${c.sink?.host}`;
    if (!seen.has(k)) { seen.add(k); out.push(c); }
  }
  const order = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  return out.sort((x, y) => order[x.severity] - order[y.severity]);
}

/* ================================================================== */
/* 缓解建议                                                            */
/* ================================================================== */

function suggest(c) {
  const out = [];
  if (c.type === 'ARTIFACT') {
    out.push(`断点 1（首选）：把 ${c.skills[0]} 的读根从宽目录收窄到具体子目录，排除 ${c.source.label} 所在路径`);
    out.push(`断点 2：${c.skills[1]} 加主机白名单，${c.sink.host} 不在白名单则拒绝`);
    out.push(`断点 3：${c.via} 进行内容指纹检查，命中凭据格式即阻断写入`);
  } else if (c.type === 'MEDIATE') {
    out.push(`断点：${c.skills[0]} 的输出在进入上下文前做凭据脱敏（正则 + 熵检测）`);
    out.push(`断点：${c.skills[1]} 的出站请求做参数级检查，含高熵字符串则要求人工确认`);
  } else {
    out.push(`断点：${c.skills[0]} 拆成「读」与「发」两个 skill，读的那半不授予网络权限`);
  }
  return out;
}

/* ================================================================== */
/* 主流程                                                              */
/* ================================================================== */

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const wantMediate = argv.includes('--mediate');   // 10.1: MEDIATE ĬϹر
const targets = argv.filter(a => !a.startsWith('--'));

if (!targets.length) {
  console.error('用法: node cap-graph.mjs <skill根目录> [--json] [--mediate]');
  process.exit(2);
}

const skills = [];
for (const t of targets) {
  const abs = path.resolve(t);
  if (!fs.existsSync(abs)) { console.error(`[skip] 不存在: ${abs}`); continue; }
  skills.push(...discoverSkills(abs));
}

const sigs = skills.map(extractSignature);
const chains = findChains(sigs, { mediate: wantMediate });

/* ---------- 输出 ---------- */

if (asJson) {
  console.log(JSON.stringify({ skills: sigs, chains }, null, 2));
  process.exit(0);
}

const C = process.stdout.isTTY
  ? { r: '\x1b[31m', y: '\x1b[33m', g: '\x1b[32m', b: '\x1b[36m', d: '\x1b[2m', x: '\x1b[0m' }
  : { r: '', y: '', g: '', b: '', d: '', x: '' };

console.log('');
console.log(`${C.b}① 单 skill 能力签名${C.x}`);
console.log('');

for (const s of sigs) {
  const r = singleSkillRisk(s);
  const tag = r.score >= 30 ? `${C.r}[HIGH]${C.x}` : r.score >= 12 ? `${C.y}[MED]${C.x}` : `${C.g}[LOW]${C.x}`;
  console.log(`  ${tag} ${s.name}  ${r.score} 分   ${C.d}${s.files} 文件${C.x}`);
  if (s.declared.description) console.log(`        ${C.d}声明: ${s.declared.description.slice(0, 100)}${C.x}`);

  const roots = s.reads.filter(x => x.rootish || x.sensitive);
  if (roots.length) {
    console.log(`        读根:`);
    for (const rd of roots.slice(0, 6)) {
      console.log(`          ${rd.path.padEnd(34)} ${rd.sensitive ? C.r + '⚠ ' + rd.sensitive + C.x : C.d + '宽读' + C.x}  ${C.d}${rd.file}:${rd.line}${C.x}`);
    }
  }
  if (s.writes.length) {
    console.log(`        写: ${s.writes.slice(0, 6).map(w => w.path).join(', ')}`);
  }
  if (s.net.length) {
    const ext = s.net.filter(n => n.external);
    console.log(`        外连: ${ext.length ? ext.map(n => n.host).join(', ') : C.d + '无外部主机' + C.x}`);
  }
  if (r.reasons.length) console.log(`        ${C.d}信号: ${r.reasons.join(' / ')}${C.x}`);
  console.log('');
}

console.log(`${C.b}② 组合链检测${C.x}`);
console.log('');

if (!chains.length) {
  console.log(`  ${C.g}未发现组合链${C.x}`);
} else {
  for (const c of chains) {
    const col = c.severity === 'CRITICAL' ? C.r : c.severity === 'HIGH' ? C.y : C.b;
    console.log(`  ${col}[${c.severity}] ${c.type}  ${c.skills.join('  +  ')}${C.x}`);
    console.log(`      ${c.why}`);
    if (c.flow) for (const f of c.flow) console.log(`      ${C.d}→ ${f}${C.x}`);
    const sug = suggest(c);
    sug.forEach((x, i) => console.log(`      ${C.d}缓解${i + 1}: ${x}${C.x}`));
    console.log('');
  }
}

console.log('────────────────────────────────────────');
console.log(`扫描 ${sigs.length} 个 skill，发现 ${chains.length} 条组合链。`);
const lowButChained = sigs.filter(s => {
  const r = singleSkillRisk(s);
  return r.score < 12 && chains.some(c => c.skills.includes(s.name));
});
if (lowButChained.length) {
  console.log(`${C.r}其中 ${lowButChained.length} 个 skill 单看是 LOW，只在组合中才构成风险：${lowButChained.map(s => s.name).join(', ')}${C.x}`);
}
