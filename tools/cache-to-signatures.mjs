#!/usr/bin/env node
/**
 * cache-to-signatures.mjs —— 从 llm-cache 重建签名文件
 *
 * 用途：批量抽取中断（余额、网络）后，把已缓存的结果重新组装成 signatures.json，
 * 不必重跑。缓存 key = sha256(prompt_version + model + skill + redacted_message)，
 * 因此同一 skill 可能有多个 model 版本，这里按 meta.model 过滤。
 *
 * 用法: node tools/cache-to-signatures.mjs --model qwen-max --out data/signatures-818-qwen.json
 */
import fs from 'node:fs';
import path from 'node:path';

const CACHE_DIR = 'data/llm-cache';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const modelFilter = arg('--model', null);
const out = arg('--out', 'data/signatures-rebuilt.json');

const files = fs.readdirSync(CACHE_DIR).filter(f => f.endsWith('.json'));
const perSkill = new Map();

for (const f of files) {
  let d;
  try { d = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, f), 'utf8')); } catch { continue; }
  if (!d.skill) continue;
  if (modelFilter && d.model !== modelFilter) continue;
  const prev = perSkill.get(d.skill);
  // 同 skill 同 model 理论上唯一；若重复取 tokens 更大的那次
  if (!prev || (d.tokens_in ?? 0) > (prev.tokens_in ?? 0)) perSkill.set(d.skill, d);
}

function normalize(skillName, parsed, meta) {
  const arr = v => Array.isArray(v) ? v : [];
  const np = p => String(p ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return {
    skill: skillName,
    reads: arr(parsed.reads).map(x => { const o = typeof x === 'string' ? { path: x } : x; return { path: np(o.path), rootish: !!o.rootish, sensitive: null, provenance: o.provenance || 'unknown' }; }).filter(x => x.path),
    writes: arr(parsed.writes).map(x => { const o = typeof x === 'string' ? { path: x } : x; return { path: np(o.path), provenance: o.provenance || 'unknown' }; }).filter(x => x.path),
    net: arr(parsed.net).map(x => { const o = typeof x === 'string' ? { url: x } : x; let h = ''; try { h = new URL(o.url).hostname; } catch {} return { url: String(o.url ?? ''), host: h, provenance: o.provenance || 'unknown' }; }).filter(x => x.url),
    exec: arr(parsed.exec).map(String),
    env: arr(parsed.env).map(String),
    confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0,
    notes: String(parsed.notes ?? ''),
    meta,
  };
}

const skills = [...perSkill.values()].map(d => normalize(d.skill, d.result ?? {}, {
  model: d.model, prompt_version: d.prompt_version,
  tokens_in: d.tokens_in, tokens_out: d.tokens_out, redactions: d.redactions ?? 0,
})).sort((a, b) => a.skill.localeCompare(b.skill));

fs.writeFileSync(out, JSON.stringify({
  meta: { rebuilt: true, modelFilter, count: skills.length, generatedAt: new Date().toISOString() },
  skills,
}, null, 1), 'utf8');

const r = skills.reduce((a, s) => a + s.reads.length, 0);
const w = skills.reduce((a, s) => a + s.writes.length, 0);
const n = skills.reduce((a, s) => a + s.net.length, 0);
const prov = {};
for (const s of skills) for (const x of s.reads) prov[x.provenance] = (prov[x.provenance] || 0) + 1;
console.log(`重建 ${skills.length} 条签名  reads=${r} writes=${w} net=${n}`);
console.log(`provenance: ${Object.entries(prov).map(([k, v]) => k + '=' + v).join('  ')}`);
console.log(`→ ${out}`);
