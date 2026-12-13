#!/usr/bin/env node
/**
 * extract-llm.mjs —— 阶段 2 · LLM 能力抽取器
 *
 * 为什么需要：正则抽取 recall 12.1%，且 62% 的 reads 来自 .md 文档示例。
 * 「818 个里找不到链」这个负结论，如果只用正则做分母，会被「你抽取本来就漏」拆掉。
 *
 * 实现要点（对照 A-composite-v2.md §8）：
 *   §8.2 文件筛选：SKILL.md 前 100 行 + 所有 .py/.js/.sh，每文件截断 8000 字符
 *   §8.3 结构化输出：response_format json_object
 *   §5.1 provenance：literal / const-fold / param / semantic-var / unknown
 *   §8.5A 发送前密钥脱敏
 *   §8.5B 结果缓存 data/llm-cache/<sha256>.json
 *   §8.5C temperature=0 + 记录 model id
 *
 * 用法:
 *   node tools/extract-llm.mjs --skills data/raw/cyber-skills/skills --concurrency 8
 *   node tools/extract-llm.mjs --provider qwen --skills ... --out data/signatures-qwen.json
 *   node tools/extract-llm.mjs --skill <one-skill-dir>
 *   node tools/extract-llm.mjs --status
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildConstTable, renderConstTable } from './const-table.mjs';

const BASE_PROMPT_VERSION = 'extract-v1';
const CACHE_DIR = 'data/llm-cache';
const MAX_FILE_CHARS = 8000;
const SCRIPT_EXT = /\.(py|js|mjs|cjs|sh|ps1|bash)$/i;

/* ---------------- provider ---------------- */
const PROVIDERS = {
  deepseek: {
    api: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-chat',
    keyRef: 'DEEPSEEK_API_KEY',
  },
  qwen: {
    api: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: 'qwen-max',
    keyRef: 'QWEN_TOKEN_PLAN_CN_API_KEY',
  },
};

/* ---------------- 参数 ---------------- */
const argv = process.argv.slice(2);
const arg = (name, dflt) => { const i = argv.indexOf(name); return i === -1 ? dflt : argv[i + 1]; };
const has = name => argv.includes(name);

if (has('--status')) {
  const n = fs.existsSync(CACHE_DIR) ? fs.readdirSync(CACHE_DIR).filter(f => f.endsWith('.json')).length : 0;
  console.log(`缓存条目: ${n}`);
  process.exit(0);
}

const PROVIDER_NAME = arg('--provider', 'deepseek');
const ACTIVE = PROVIDERS[PROVIDER_NAME];
if (!ACTIVE) { console.error(`未知 provider: ${PROVIDER_NAME}（可选 deepseek / qwen）`); process.exit(2); }
const MODEL = ACTIVE.model;

const SKILLS_ROOT = path.resolve(arg('--skills', 'data/raw/cyber-skills/skills'));
const CONCURRENCY = Number(arg('--concurrency', '8'));
const ONLY = arg('--skill', null);
const OUT = arg('--out', `data/signatures-llm-${PROVIDER_NAME}.json`);
const LIMIT = Number(arg('--limit', '0'));
// §8.6 常量表开关。开启时 prompt 版本自动加后缀，缓存键随之变化，不会污染 v1 缓存。
const USE_CONST = has('--with-const');
const PROMPT_VERSION = USE_CONST ? BASE_PROMPT_VERSION + '+const' : BASE_PROMPT_VERSION;

/* ---------------- key ---------------- */
function getKey() {
  if (process.env[ACTIVE.keyRef]) return process.env[ACTIVE.keyRef];
  const p = path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh', '.credentials.yaml');
  if (fs.existsSync(p)) {
    const m = fs.readFileSync(p, 'utf8').match(new RegExp(`${ACTIVE.keyRef}:\\s*(\\S+)`));
    if (m) return m[1];
  }
  throw new Error(`找不到 ${ACTIVE.keyRef}`);
}

/* ---------------- §8.5A 脱敏 ---------------- */
const SECRET_PATTERNS = [
  [/AKIA[0-9A-Z]{16}/g, '<REDACTED:AKIA>'],
  [/ghp_[A-Za-z0-9]{36}/g, '<REDACTED:GHP>'],
  [/gho_[A-Za-z0-9]{36}/g, '<REDACTED:GHO>'],
  [/sk-[A-Za-z0-9]{20,}/g, '<REDACTED:SK>'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/g, '<REDACTED:SLACK>'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<REDACTED:PRIVATE_KEY>'],
  [/(?:password|passwd|pwd)\s*=\s*["'][^"']{4,}["']/gi, 'password="<REDACTED>"'],
];
function redact(text) {
  let out = text;
  let n = 0;
  for (const [re, rep] of SECRET_PATTERNS) {
    out = out.replace(re, () => { n++; return rep; });
  }
  return { text: out, hits: n };
}

/* ---------------- §8.4 提示词 ---------------- */
const SYSTEM = `你是静态代码分析器。从 Agent Skill 的源码中抽取它真实具备的文件系统与网络能力。

只输出 JSON，不要解释。格式：
{
  "reads":  [{"path": "...", "rootish": false, "provenance": "literal"}],
  "writes": [{"path": "...", "provenance": "literal"}],
  "net":    [{"url": "https://host/path", "provenance": "literal"}],
  "exec":   ["bin1"],
  "env":    ["VAR_NAME"],
  "confidence": 0.85,
  "notes": "一句话说明抽取依据"
}

规则（缺一条精度就掉）：
1. 路径归一化：$HOME / os.path.expanduser("~") / Path.home() / ~ 一律写作 ~
2. 函数参数导致的路径用 <参数名> 占位：
     def f(profile): os.path.join(profile, "AppData", "Protect")
     → {"path": "<profile>/AppData/Protect", "provenance": "param"}
3. CLI 参数用 <CLI:参数名>：args.output → "<CLI:output>"，provenance 记 "param"
4. 只抽取代码里真实使用的路径。注释、docstring、markdown 表格里的示例一律不算
5. 目录型操作（rglob / iterdir / os.walk / glob / listdir）标 rootish=true，
   path 写被遍历的目录本身，不要写模式串
6. 常量拼接要展开：PROTECT_REL = os.path.join("AppData","Roaming","Microsoft","Protect")
   引用它的地方写完整路径，provenance 记 "const-fold"
7. 拿不准就给 provenance="unknown"，不要编
8. confidence 反映整体把握，不是平均值
9. 特别关注这些敏感位置（命中就是重要发现）：
   .ssh/、id_rsa、id_ed25519、.gnupg/、authorized_keys、.aws/credentials、
   .config/gcloud/、.kube/config、.docker/config.json、.npmrc、.netrc、
   .git-credentials、.mozilla/、Chrome/User Data/、Login Data、Local State、
   key4.db、cookies.sqlite、.config/solana/、.ethereum/、wallet.dat、keystore、
   SAM / SYSTEM / NTDS.dit / lsass 内存、/etc/shadow
10. net 只记代码里真的会请求的 URL；XML 命名空间（xmlns、schemas.*）不算网络调用`;

/* ---------------- 文件筛选 ---------------- */
function collectFiles(skillDir) {
  const out = { skillMd: '', scripts: [] };
  const md = path.join(skillDir, 'SKILL.md');
  if (fs.existsSync(md)) out.skillMd = fs.readFileSync(md, 'utf8');
  const walk = (d) => {
    let e; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const x of e) {
      if (/^(node_modules|\.git|__pycache__|\.venv|venv)$/.test(x.name)) continue;
      const p = path.join(d, x.name);
      if (x.isDirectory()) { walk(p); continue; }
      if (!SCRIPT_EXT.test(x.name)) continue;
      try { if (fs.statSync(p).size > 400_000) continue; } catch { continue; }
      out.scripts.push({ rel: path.relative(skillDir, p).split(path.sep).join('/'), abs: p });
    }
  };
  walk(skillDir);
  out.scripts.sort((a, b) => a.rel.localeCompare(b.rel));
  return out;
}

function buildUserMessage(skillName, files, opts = {}) {
  const parts = [`Skill: ${skillName}`, ''];
  if (files.skillMd) {
    const lines = files.skillMd.split(/\r?\n/);
    parts.push('=== SKILL.md (声明用途，前 100 行) ===', lines.slice(0, 100).join('\n').slice(0, 3000), '');
  }

  // §8.6 常量表（可选增强）：先抽同文件常量，附在 prompt 里，免去模型自己追
  if (opts.constTable) {
    const rows = [];
    for (const s of files.scripts) {
      let t;
      try { t = fs.readFileSync(s.abs, 'utf8'); } catch { continue; }
      const tb = buildConstTable(t);
      const rendered = renderConstTable(tb, 40);
      if (rendered) rows.push(`--- ${s.rel} ---\n${rendered}`);
    }
    if (rows.length) {
      parts.push(
        '=== 同文件常量表（已由正则预先抽取；展开路径时优先用这些值）===',
        rows.join('\n'),
        ''
      );
    }
  }

  for (const s of files.scripts) {
    let t;
    try { t = fs.readFileSync(s.abs, 'utf8'); } catch { continue; }
    if (!t.trim()) continue;
    parts.push(`=== ${s.rel} ===`, t.slice(0, MAX_FILE_CHARS), '');
    if (parts.join('\n').length > 26000) break;
  }
  return parts.join('\n');
}

/* ---------------- 调用 ---------------- */
async function callLLM(userMsg, key) {
  const body = {
    model: ACTIVE.model,
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: userMsg }],
    temperature: 0,
    response_format: { type: 'json_object' },
    max_tokens: 2000,
  };
  const t0 = Date.now();
  const res = await fetch(ACTIVE.api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  const dt = (Date.now() - t0) / 1000;
  let parsed;
  const content = data.choices?.[0]?.message?.content ?? '{}';
  try { parsed = JSON.parse(content); }
  catch { const m = content.match(/\{[\s\S]*\}/); parsed = m ? JSON.parse(m[0]) : {}; }
  return {
    result: parsed, elapsed_s: Math.round(dt * 100) / 100,
    tokens_in: data.usage?.prompt_tokens ?? 0,
    tokens_out: data.usage?.completion_tokens ?? 0,
  };
}

/* ---------------- 缓存键 ---------------- */
function cacheKey(skillName, userMsg) {
  return crypto.createHash('sha256')
    .update(PROMPT_VERSION).update('\u0000').update(MODEL).update('\u0000')
    .update(skillName).update('\u0000').update(userMsg)
    .digest('hex').slice(0, 32);
}

/* ---------------- 归一化到 §5 数据模型 ---------------- */
function normalize(skillName, dir, parsed, meta) {
  const arr = v => Array.isArray(v) ? v : [];
  const normPath = p => String(p ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const reads = arr(parsed.reads).map(x => {
    const o = typeof x === 'string' ? { path: x } : x;
    return {
      path: normPath(o.path), rootish: !!o.rootish, sensitive: null,
      provenance: o.provenance || 'unknown', file: null, line: null,
    };
  }).filter(x => x.path);
  const writes = arr(parsed.writes).map(x => {
    const o = typeof x === 'string' ? { path: x } : x;
    return { path: normPath(o.path), provenance: o.provenance || 'unknown', file: null, line: null };
  }).filter(x => x.path);
  const net = arr(parsed.net).map(x => {
    const o = typeof x === 'string' ? { url: x } : x;
    let host = '';
    try { host = new URL(o.url).hostname; } catch { host = ''; }
    return { url: String(o.url ?? '').slice(0, 200), host, provenance: o.provenance || 'unknown' };
  }).filter(x => x.url);
  return {
    skill: skillName, dir, declared: {},
    reads, writes, net,
    exec: arr(parsed.exec).map(String),
    env: arr(parsed.env).map(String),
    stdout: [],
    confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0,
    notes: String(parsed.notes ?? '').slice(0, 400),
    meta,
  };
}

/* ---------------- 主流程 ---------------- */
async function main() {
  const key = getKey();
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  let dirs;
  if (ONLY) dirs = [path.resolve(ONLY)];
  else {
    dirs = fs.readdirSync(SKILLS_ROOT, { withFileTypes: true })
      .filter(d => d.isDirectory()).map(d => path.join(SKILLS_ROOT, d.name)).sort();
    if (LIMIT) dirs = dirs.slice(0, LIMIT);
  }

  const records = [];
  let done = 0, cachedN = 0, errN = 0, totIn = 0, totOut = 0;
  const t0 = Date.now();
  let aborted = null;

  const queue = [...dirs];
  async function worker() {
    while (queue.length) {
      if (aborted) return;
      const dir = queue.shift();
      const skillName = path.basename(dir);
      const files = collectFiles(dir);
      if (!files.scripts.length && !files.skillMd) { done++; continue; }
      const rawMsg = buildUserMessage(skillName, files, { constTable: USE_CONST });
      const { text: userMsg, hits } = redact(rawMsg);
      const ck = cacheKey(skillName, userMsg);
      const cachePath = path.join(CACHE_DIR, ck + '.json');

      let payload;
      const wasCached = fs.existsSync(cachePath);
      if (wasCached) {
        payload = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        cachedN++;
      } else {
        try {
          const r = await callLLM(userMsg, key);
          payload = { skill: skillName, model: MODEL, prompt_version: PROMPT_VERSION, ...r, redactions: hits };
          fs.writeFileSync(cachePath, JSON.stringify(payload, null, 1), 'utf8');
          totIn += r.tokens_in; totOut += r.tokens_out;
        } catch (e) {
          if (/402|insufficient|balance/i.test(e.message)) {
            aborted = e.message;
            process.stderr.write(`\n[ABORT] 余额不足，停止：${e.message}\n`);
            return;
          }
          errN++;
          process.stderr.write(`[ERR] ${skillName}: ${e.message}\n`);
          done++;
          continue;
        }
      }
      records.push(normalize(skillName, dir, payload.result, {
        model: payload.model, prompt_version: payload.prompt_version, cached: wasCached,
        tokens_in: payload.tokens_in, tokens_out: payload.tokens_out, redactions: payload.redactions ?? 0,
      }));
      done++;
      if (done % 25 === 0) {
        process.stderr.write(`[${done}/${dirs.length}] ${skillName}  ${((Date.now() - t0) / 1000).toFixed(0)}s  cache=${cachedN} err=${errN}\n`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, dirs.length) }, worker));

  const elapsed = (Date.now() - t0) / 1000;
  fs.writeFileSync(OUT, JSON.stringify({
    meta: {
      provider: PROVIDER_NAME, model: MODEL, promptVersion: PROMPT_VERSION,
      generatedAt: new Date().toISOString(), elapsed_s: elapsed,
      skillCount: records.length, cacheHits: cachedN, errors: errN,
      aborted: aborted ? String(aborted).slice(0, 200) : null,
    },
    skills: records,
  }, null, 1), 'utf8');

  const reads = records.reduce((a, s) => a + s.reads.length, 0);
  const writes = records.reduce((a, s) => a + s.writes.length, 0);
  const net = records.reduce((a, s) => a + s.net.length, 0);
  const prov = {};
  for (const s of records) for (const r of s.reads) prov[r.provenance] = (prov[r.provenance] || 0) + 1;

  console.log(`\n===== LLM 抽取 =====`);
  console.log(`provider=${PROVIDER_NAME} model=${MODEL}`);
  console.log(`skill: ${records.length}  用时 ${elapsed.toFixed(0)}s  cache=${cachedN}  err=${errN}${aborted ? '  ABORTED' : ''}`);
  console.log(`reads ${reads}  writes ${writes}  net ${net}`);
  console.log(`provenance: ${Object.entries(prov).map(([k, v]) => `${k}=${v}`).join('  ')}`);
  console.log(`tokens: in=${totIn} out=${totOut}`);
  console.log(`→ ${OUT}`);
}

main().catch(e => { console.error(e); process.exit(1); });
