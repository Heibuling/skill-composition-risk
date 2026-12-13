#!/usr/bin/env node
/**
 * rerun-on-sample20.mjs —— 只在 20 个标注 skill 上重跑抽取（§9.2 的「重测一次」）
 *
 * 为什么只跑 20 个：§9.3 要求在同一评测集上量，不在全量上烧钱。
 * 20 次调用成本可忽略，且能直接和 m3-report 的基线比。
 *
 * 用法: node tools/rerun-on-sample20.mjs [--with-const] [--provider qwen]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const argv = process.argv.slice(2);
const withConst = argv.includes('--with-const');
const provider = (() => { const i = argv.indexOf('--provider'); return i === -1 ? 'qwen' : argv[i + 1]; })();

const truth = JSON.parse(fs.readFileSync('eval/truth-20.json', 'utf8'));
delete truth._meta;
const skills = Object.keys(truth);

const out = withConst
  ? `data/signatures-sample20-${provider}-const.json`
  : `data/signatures-sample20-${provider}.json`;

console.log(`重测 ${skills.length} 个标注 skill  provider=${provider}  const=${withConst}`);

let ok = 0, fail = 0;
for (const [i, sk] of skills.entries()) {
  const args = ['tools/extract-llm.mjs',
    '--provider', provider,
    '--skill', `data/raw/cyber-skills/skills/${sk}`,
    '--out', `data/.tmp-single-${i}.json`,
  ];
  if (withConst) args.push('--with-const');
  try {
    execFileSync(process.execPath, args, { stdio: 'pipe' });
    ok++;
  } catch (e) {
    fail++;
    console.error(`  [FAIL] ${sk}: ${String(e.stderr ?? e.message).slice(0, 120)}`);
  }
  process.stdout.write(`\r  ${i + 1}/${skills.length}  ok=${ok} fail=${fail}`);
}
console.log('');

/* 合并 */
const merged = [];
for (let i = 0; i < skills.length; i++) {
  const p = `data/.tmp-single-${i}.json`;
  if (!fs.existsSync(p)) continue;
  const d = JSON.parse(fs.readFileSync(p, 'utf8'));
  merged.push(...d.skills);
  fs.unlinkSync(p);
}

fs.writeFileSync(out, JSON.stringify({
  meta: {
    provider, count: merged.length, withConst,
    promptVersion: (merged[0]?.meta?.prompt_version) ?? '?',
    generatedAt: new Date().toISOString(),
  },
  skills: merged,
}, null, 1), 'utf8');

const r = merged.reduce((a, s) => a + s.reads.length, 0);
const w = merged.reduce((a, s) => a + s.writes.length, 0);
const n = merged.reduce((a, s) => a + s.net.length, 0);
console.log(`合并 ${merged.length} 条  reads=${r} writes=${w} net=${n}`);
console.log(`→ ${out}`);
