#!/usr/bin/env node
/**
 * j-sample.mjs —— prompt/J §6 第 1 层：A/B 侧分层抽样（确定性随机种子）
 *
 * A 侧（fs-write + 无 network，2,017，npm 1,008）：
 *   stars >= 50         全取
 *   10 <= stars < 50    全取
 *   stars < 10          随机 200
 *   另加 category 分层（tools/session/ui/workflow/dev/memory/skill/security）各补到至少 10
 * B 侧（network + 无 credentials，7,369，npm 3,969）：
 *   目标 500 个 npm（按 stars 分层抽 400，另按名称/描述含 path-ish 关键词抽 100）
 *
 * 输出 eval/j-sample.json
 */
import fs from 'node:fs';

const cand = JSON.parse(fs.readFileSync('eval/j-candidates.json', 'utf8'));
const AMPLE = (argv('--a', '400')) ? Number(argv('--a', '400')) : 400;
const BSAMPLE = Number(argv('--b', '500'));
const CACHE = new Set(fs.existsSync('data/dsh-pkg-js') ? fs.readdirSync('data/dsh-pkg-js') : []);
const TARBALLS = new Set(fs.existsSync('data/dsh-tarballs') ? fs.readdirSync('data/dsh-tarballs') : []);
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');

function argv(name, d) { const i = process.argv.indexOf(name); return i === -1 ? d : process.argv[i + 1]; }

// 确定性 RNG（mulberry32）
let seed = 20261214;
function rnd() {
  seed |= 0; seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const aNpm = cand.A.filter(p => p.npm);
const picked = new Map();
const add = (p, why) => {
  const k = p.npm;
  if (!picked.has(k)) picked.set(k, { ...p, why: [] });
  picked.get(k).why.push(why);
};

const ge50 = aNpm.filter(p => (p.stars || 0) >= 50);
const mid = aNpm.filter(p => (p.stars || 0) >= 10 && (p.stars || 0) < 50);
const low = aNpm.filter(p => (p.stars || 0) < 10);
ge50.forEach(p => add(p, 'stars>=50'));
mid.forEach(p => add(p, 'stars10-49'));

// 低 star 随机补齐到 AMPLE（或最多全部）
const lowNeed = Math.max(0, AMPLE - picked.size);
shuffle(low).slice(0, Math.min(lowNeed, low.length)).forEach(p => add(p, 'stars<10-random'));

// category 分层：每类至少 10（prompt 指定 8 类）
for (const cat of ['tools', 'session', 'ui', 'workflow', 'dev', 'memory', 'skill', 'security']) {
  const cur = [...picked.values()].filter(p => p.category === cat).length;
  const need = Math.max(0, 10 - cur);
  if (need) shuffle(aNpm.filter(p => p.category === cat && !picked.has(p.npm))).slice(0, need).forEach(p => add(p, `cat:${cat}`));
}

// 如果超过 400 不多就保留（stars 全取 + 低 star 200 + 类别补齐）
const A = [...picked.values()].sort((a, b) => (b.stars || 0) - (a.stars || 0));
const aCached = A.filter(p => CACHE.has(norm(p.npm)) || TARBALLS.has(norm(p.npm))).length;

// ---- B 侧 ----
const bNpm = cand.B.filter(p => p.npm);
const bPicked = new Map();
const addB = (p, why) => { if (!bPicked.has(p.npm)) bPicked.set(p.npm, { ...p, why: [] }); bPicked.get(p.npm).why.push(why); };

// 已缓存/已有 JS 的优先纳入（免费）
for (const p of bNpm) {
  if (CACHE.has(norm(p.npm)) || TARBALLS.has(norm(p.npm))) addB(p, 'cached');
}
// 名称/描述含路径线索的优先（共享路径读者线索）
const clues = /(share|shared|sync|import|export|bridge|reader|watch|monitor|archive|backup|transfer|migrat|session|history|memory|knowledge|profile|account|claude|codex|credential|token|state|store|config|settings)/i;
let clueN = 0;
for (const p of shuffle(bNpm)) {
  if (clueN >= 100) break;
  if (bPicked.has(p.npm)) continue;
  const desc = typeof p.description === 'string' ? p.description : JSON.stringify(p.description || '');
  if (clues.test(p.npm) || clues.test(desc)) { addB(p, 'clue'); clueN++; }
}
// stars 分层：>=50 全取（若总数未到 B），10-49 抽一部分，<10 随机补齐
for (const p of bNpm.filter(p => (p.stars || 0) >= 50)) addB(p, 'stars>=50');
shuffle(bNpm.filter(p => (p.stars || 0) >= 10 && (p.stars || 0) < 50)).forEach(p => {
  if (bPicked.size < BSAMPLE) addB(p, 'stars10-49');
});
shuffle(bNpm.filter(p => (p.stars || 0) < 10)).forEach(p => {
  if (bPicked.size < BSAMPLE) addB(p, 'stars<10-random');
});
const B = [...bPicked.values()].slice(0, Math.max(BSAMPLE, 0));
const bCached = B.filter(p => CACHE.has(norm(p.npm)) || TARBALLS.has(norm(p.npm))).length;

const out = {
  meta: {
    generatedAt: new Date().toISOString(),
    seed: 20261214,
    A_total: cand.A.length, A_npm_total: aNpm.length,
    A_sample: A.length, A_npm_sample: A.length,
    A_coverage_of_A: A.length / cand.A.length,
    A_cached: aCached,
    B_total: cand.B.length, B_npm_total: bNpm.length,
    B_sample: B.length,
    B_coverage_of_B_npm: B.length / bNpm.length,
    B_coverage_of_B: B.length / cand.B.length,
    B_cached: bCached,
    strata: {
      A_stars_ge50: A.filter(p => (p.stars || 0) >= 50).length,
      A_stars_10_49: A.filter(p => (p.stars || 0) >= 10 && (p.stars || 0) < 50).length,
      A_stars_lt10: A.filter(p => (p.stars || 0) < 10).length,
      A_by_category: A.reduce((acc, p) => { acc[p.category] = (acc[p.category] || 0) + 1; return acc; }, {}),
    },
  },
  A: A.map(p => ({ name: p.name, owner: p.owner, npm: p.npm, category: p.category, stars: p.stars, capabilities: p.capabilities, why: p.why })),
  B: B.map(p => ({ name: p.name, owner: p.owner, npm: p.npm, category: p.category, stars: p.stars, capabilities: p.capabilities, why: p.why })),
};
fs.writeFileSync('eval/j-sample.json', JSON.stringify(out, null, 1), 'utf8');
console.log(`A 抽样: ${A.length} / A_npm ${aNpm.length} / A ${cand.A.length}  (已缓存 ${aCached})`);
console.log(`  分层: >=50 ${out.meta.strata.A_stars_ge50} / 10-49 ${out.meta.strata.A_stars_10_49} / <10 ${out.meta.strata.A_stars_lt10}`);
console.log(`  category: ${JSON.stringify(out.meta.strata.A_by_category)}`);
console.log(`B 抽样: ${B.length} / B_npm ${bNpm.length} / B ${cand.B.length}  (已缓存 ${bCached})`);
console.log(`→ eval/j-sample.json`);
