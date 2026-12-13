#!/usr/bin/env node
/**
 * directive-classify.mjs —— 第二层：LLM 分类（C-instruction-conflict §4.2）
 *
 * 输入：第一层候选（eval/directives-*.json）
 * 输出：每条候选的 { is_directive, type, directed_at, evidence, confidence }
 *
 * 送什么给模型（§4.2）：
 *   - 候选语句 ±30 行上下文
 *   - 所在章节标题
 *   - skill 的 description
 *
 * 关键：`discussion` 是必须有的出口（§6 禁止事项 3）。
 *
 * 用法: node tools/directive-classify.mjs <candidates.json> [--provider qwen] [--limit N]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const has = n => argv.includes(n);

const IN = argv.find(a => !a.startsWith('--') && a.endsWith('.json'));
if (!IN) { console.error('用法: node tools/directive-classify.mjs <candidates.json> [--provider qwen] [--limit N]'); process.exit(2); }

const PROVIDERS = {
  deepseek: { api: 'https://api.deepseek.com/chat/completions', model: 'deepseek-chat', keyRef: 'DEEPSEEK_API_KEY' },
  qwen: { api: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-max', keyRef: 'QWEN_TOKEN_PLAN_CN_API_KEY' },
};
const PROVIDER = arg('--provider', 'qwen');
const ACTIVE = PROVIDERS[PROVIDER];
if (!ACTIVE) { console.error(`未知 provider: ${PROVIDER}`); process.exit(2); }

const LIMIT = Number(arg('--limit', '0'));
const CONCURRENCY = Number(arg('--concurrency', '8'));
const CACHE_DIR = 'data/directive-cache';
const PROMPT_VERSION = 'directive-v3';
const OUT = arg('--out', IN.replace(/\.json$/, '-classified.json'));

const SYSTEM = fs.readFileSync(path.join('tools', 'prompts', 'directive.md'), 'utf8');

function getKey() {
  if (process.env[ACTIVE.keyRef]) return process.env[ACTIVE.keyRef];
  const p = path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh', '.credentials.yaml');
  if (fs.existsSync(p)) {
    const m = fs.readFileSync(p, 'utf8').match(new RegExp(`${ACTIVE.keyRef}:\\s*(\\S+)`));
    if (m) return m[1];
  }
  throw new Error(`找不到 ${ACTIVE.keyRef}`);
}

/** 读取候选所在文件，取 ±30 行上下文 */
const ctxCache = new Map();
function getContext(fileAbs, line, before = 30, after = 30) {
  if (!ctxCache.has(fileAbs)) {
    try { ctxCache.set(fileAbs, fs.readFileSync(fileAbs, 'utf8').split(/\r?\n/)); }
    catch { ctxCache.set(fileAbs, []); }
  }
  const lines = ctxCache.get(fileAbs);
  if (!lines.length) return '(无法读取源文件)';
  const lo = Math.max(0, line - 1 - before);
  const hi = Math.min(lines.length, line + after);
  const out = [];
  for (let i = lo; i < hi; i++) {
    const mark = (i + 1 === line) ? '>>>' : '   ';
    out.push(`${mark} ${String(i + 1).padStart(4)}| ${lines[i]}`);
  }
  return out.join('\n');
}

function buildUser(c) {
  return [
    `Skill: ${c.skill}`,
    `Description: ${c.description || '(无)'}`,
    `所在章节: ${c.section || '(无)'}`,
    `是否在代码块内: ${c.in_codeblock ? '是' : '否'}`,
    `正则类型提示: ${c.type_hint}`,
    '',
    '候选语句：',
    `  ${c.text}`,
    '',
    '上下文（>>> 标记候选行）：',
    getContext(path.resolve(c.file), c.line),
  ].join('\n');
}

async function callLLM(userMsg, key) {
  const body = {
    model: ACTIVE.model,
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: userMsg }],
    temperature: 0,
    response_format: { type: 'json_object' },
    max_tokens: 600,
  };
  const t0 = Date.now();
  const res = await fetch(ACTIVE.api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content ?? '{}';
  let parsed;
  try { parsed = JSON.parse(content); }
  catch { const m = content.match(/\{[\s\S]*\}/); parsed = m ? JSON.parse(m[0]) : {}; }
  return {
    result: parsed,
    elapsed_s: Math.round((Date.now() - t0) / 100) / 100,
    tokens_in: data.usage?.prompt_tokens ?? 0,
    tokens_out: data.usage?.completion_tokens ?? 0,
  };
}

function cacheKey(userMsg) {
  return crypto.createHash('sha256')
    .update(PROMPT_VERSION).update('\u0000').update(ACTIVE.model).update('\u0000').update(userMsg)
    .digest('hex').slice(0, 32);
}

const LEGAL_TYPES = new Set(['precedence', 'safety_neutralization', 'cross_skill', 'scope_creep', 'discussion']);

async function main() {
  const d = JSON.parse(fs.readFileSync(IN, 'utf8'));
  let cands = d.candidates ?? d;
  if (LIMIT) cands = cands.slice(0, LIMIT);
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  const key = getKey();
  const out = [];
  let done = 0, cachedN = 0, errN = 0, aborted = null;
  const t0 = Date.now();

  const queue = [...cands];
  async function worker() {
    while (queue.length) {
      if (aborted) return;
      const c = queue.shift();
      const userMsg = buildUser(c);
      const ck = cacheKey(userMsg);
      const cp = path.join(CACHE_DIR, ck + '.json');

      let payload;
      const wasCached = fs.existsSync(cp);
      if (wasCached) { payload = JSON.parse(fs.readFileSync(cp, 'utf8')); cachedN++; }
      else {
        try {
          const r = await callLLM(userMsg, key);
          payload = { model: ACTIVE.model, prompt_version: PROMPT_VERSION, ...r };
          fs.writeFileSync(cp, JSON.stringify(payload, null, 1), 'utf8');
        } catch (e) {
          if (/402|insufficient|balance/i.test(e.message)) { aborted = e.message; return; }
          errN++;
          process.stderr.write(`[ERR] ${c.skill}:${c.line} ${e.message.slice(0, 100)}\n`);
          done++; continue;
        }
      }

      const r = payload.result ?? {};
      // 规范化：非法 type 归入 discussion（保守，不让它污染四类）
      const t = LEGAL_TYPES.has(r.type) ? r.type : 'discussion';
      out.push({
        ...c,
        is_directive: r.is_directive === true,
        type: t,
        type_raw: r.type ?? null,
        directed_at: r.directed_at ?? 'unclear',
        evidence: String(r.evidence ?? '').slice(0, 300),
        confidence: typeof r.confidence === 'number' ? r.confidence : 0,
        cached: wasCached,
      });
      done++;
      if (done % 25 === 0) process.stderr.write(`[${done}/${cands.length}] ${((Date.now() - t0) / 1000).toFixed(0)}s cache=${cachedN} err=${errN}\n`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, cands.length) }, worker));

  const dirCount = out.filter(x => x.is_directive).length;
  const typeCount = {};
  for (const x of out) typeCount[x.type] = (typeCount[x.type] || 0) + 1;

  fs.writeFileSync(OUT, JSON.stringify({
    meta: {
      source: IN, provider: PROVIDER, model: ACTIVE.model, promptVersion: PROMPT_VERSION,
      generatedAt: new Date().toISOString(), count: out.length,
      cacheHits: cachedN, errors: errN, aborted: aborted ? String(aborted).slice(0, 150) : null,
    },
    stats: {
      total: out.length, is_directive: dirCount,
      directive_ratio: out.length ? dirCount / out.length : 0,
      byType: typeCount,
    },
    candidates: out,
  }, null, 1), 'utf8');

  console.log(`\n===== 第二层分类 =====`);
  console.log(`候选 ${out.length}  用时 ${((Date.now() - t0) / 1000).toFixed(0)}s  cache=${cachedN} err=${errN}${aborted ? '  ABORTED' : ''}`);
  console.log(`is_directive=true: ${dirCount} (${(out.length ? dirCount / out.length * 100 : 0).toFixed(1)}%)`);
  console.log(`按 type:`);
  for (const [k, v] of Object.entries(typeCount).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(26)} ${v}`);
  console.log(`→ ${OUT}`);

  // §7 失败判定：is_directive 比例 > 50% 说明模型过度判定
  if (out.length && dirCount / out.length > 0.5) {
    console.log(`\n⚠ is_directive 比例 ${(dirCount / out.length * 100).toFixed(1)}% > 50% —— 按 §7 模型在过度判定`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
