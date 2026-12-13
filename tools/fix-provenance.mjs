#!/usr/bin/env node
/**
 * fix-provenance.mjs —— 把 LLM 输出的 provenance 收敛到 §5.1 的五个合法值
 *
 * 模型偶尔会输出 env / const / glob / CLI:output 这类自造值。
 * 不能直接改标注集（§9.4 禁止），但**规范化抽取器输出的枚举**是必须做的，
 * 否则下游无法区分「精确」与「猜的」。
 *
 * 映射（保守，全部往「更不确定」方向归，不往「更精确」方向抬）：
 *   const        → const-fold
 *   glob         → param        （模式串来自参数变量）
 *   env          → semantic-var （从环境变量推出来的路径，非字面量）
 *   CLI:xxx      → param
 *   其余非法值   → unknown
 *
 * 用法: node tools/fix-provenance.mjs <in.json> <out.json>
 */
import fs from 'node:fs';

const [inp, outp] = process.argv.slice(2);
if (!inp || !outp) { console.error('用法: node tools/fix-provenance.mjs <in.json> <out.json>'); process.exit(2); }

const LEGAL = new Set(['literal', 'const-fold', 'param', 'semantic-var', 'unknown']);
const MAP = {
  const: 'const-fold',
  constfold: 'const-fold',
  'const_fold': 'const-fold',
  glob: 'param',
  env: 'semantic-var',
  environment: 'semantic-var',
};

function fix(v) {
  if (!v) return 'unknown';
  const s = String(v).trim();
  if (LEGAL.has(s)) return s;
  if (MAP[s.toLowerCase()]) return MAP[s.toLowerCase()];
  if (/^cli:/i.test(s)) return 'param';
  return 'unknown';
}

const d = JSON.parse(fs.readFileSync(inp, 'utf8'));
let changed = 0;
const dist = {};
for (const sk of d.skills) {
  for (const r of sk.reads) { const n = fix(r.provenance); if (n !== r.provenance) changed++; r.provenance = n; dist[n] = (dist[n] || 0) + 1; }
  for (const w of sk.writes) { const n = fix(w.provenance); if (n !== w.provenance) changed++; w.provenance = n; }
  for (const x of sk.net) { const n = fix(x.provenance); if (n !== x.provenance) changed++; x.provenance = n; }
}
d.meta = { ...(d.meta || {}), provenanceNormalized: changed, generatedAt: new Date().toISOString() };
fs.writeFileSync(outp, JSON.stringify(d, null, 1), 'utf8');
console.log(`规范化 ${changed} 处 provenance`);
console.log(`reads 分布: ${Object.entries(dist).map(([k, v]) => k + '=' + v).join('  ')}`);
console.log(`→ ${outp}`);
