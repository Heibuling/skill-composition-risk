#!/usr/bin/env node
/**
 * dsh-plugin-corpus.mjs —— prompt/J §4.2：从 plugins.json 出 A/B 侧候选表
 *
 * A 新：fs-write 且无 network                                      → 2,017（npm 1,008）
 * B   ：network 且无 credentials                                    → 7,369（npm 3,969）
 * B2  ：B 中同时有 fs-read（可选子集）                               → 6,511（npm 3,552）
 * D1  ：同一插件 credentials + network（对照，不是本任务结论）       → 1,324
 */
import fs from 'node:fs';

const argv = process.argv.slice(2);
const OUT = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'eval/j-candidates.json';
const raw = JSON.parse(fs.readFileSync('data/dsh-market/plugins.json', 'utf8'));
const ps = raw.plugins ?? raw;

const capOf = p => new Set(Array.isArray(p.capabilities) ? p.capabilities : []);
const has = (p, ...c) => c.every(x => capOf(p).has(x));
const no = (p, ...c) => c.every(x => !capOf(p).has(x));

const norm = p => ({
  name: p.name,
  owner: p.owner,
  category: p.category,
  url: p.url,
  npm: p.npm ?? null,
  version: p.version ?? null,
  stars: p.stars ?? 0,
  capabilities: p.capabilities ?? [],
  install: p.install ?? '',
  description: typeof p.description === 'string' ? p.description.slice(0, 200) : null,
});

const A = ps.filter(p => has(p, 'fs-write') && no(p, 'network')).map(norm);
const A_cred = ps.filter(p => has(p, 'fs-write', 'credentials') && no(p, 'network')).map(norm);
const B = ps.filter(p => has(p, 'network') && no(p, 'credentials')).map(norm);
const B2 = ps.filter(p => has(p, 'network', 'fs-read') && no(p, 'credentials')).map(norm);
const D1 = ps.filter(p => has(p, 'credentials') && has(p, 'network')).map(norm);

const npmOf = l => l.filter(p => p.npm).length;
const byCat = l => l.reduce((a, p) => { const k = p.category || '(none)'; a[k] = (a[k] || 0) + 1; return a; }, {});

const out = {
  meta: {
    source: 'data/dsh-market/plugins.json',
    generatedAt: new Date().toISOString(),
    total: ps.length,
    definition: {
      A: "has('fs-write') && !has('network')",
      A_with_credentials: "has('fs-write','credentials') && !has('network')",
      B: "has('network') && !has('credentials')",
      B2: "has('network','fs-read') && !has('credentials')",
      D1: "has('credentials') && has('network')",
    },
  },
  counts: {
    total: ps.length,
    A: A.length, A_npm: npmOf(A), A_github: A.length - npmOf(A),
    A_with_credentials: A_cred.length, A_with_credentials_npm: npmOf(A_cred),
    B: B.length, B_npm: npmOf(B), B_github: B.length - npmOf(B),
    B2: B2.length, B2_npm: npmOf(B2),
    D1: D1.length,
    pairs: A.length * B.length,
    A_by_category: byCat(A),
  },
  A: A.sort((a, b) => b.stars - a.stars),
  B,
  B2,
  D1,
};

fs.mkdirSync('eval', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');

console.log('===== A/B 侧候选（prompt/J §4.2）=====');
console.log(`总插件: ${ps.length}`);
console.log(`A 新（fs-write + 无 network）:            ${A.length}  (npm ${npmOf(A)} / github ${A.length - npmOf(A)})`);
console.log(`— 其中也含 credentials:                   ${A_cred.length}  (npm ${npmOf(A_cred)})`);
console.log(`B 侧（network + 无 credentials）:        ${B.length}  (npm ${npmOf(B)} / github ${B.length - npmOf(B)})`);
console.log(`— B2（B 里也含 fs-read）:                 ${B2.length}  (npm ${npmOf(B2)})`);
console.log(`D1 对照（credentials + network 同插件）: ${D1.length}`);
console.log(`A × B = ${A.length * B.length}`);
console.log('');
console.log('--- A 侧 category 分布 ---');
for (const [k, v] of Object.entries(byCat(A)).sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(3)}  ${k}`);
console.log('');
console.log('--- A 侧 top 10（按 stars）---');
for (const p of A.slice(0, 10)) {
  console.log(`  ${String(p.stars).padStart(4)}  ${String(p.name).slice(0, 32).padEnd(33)} ${String(p.category).padEnd(11)} ${p.capabilities.join(',')}`);
}
console.log(`\n→ ${OUT}`);
