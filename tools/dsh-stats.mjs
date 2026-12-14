#!/usr/bin/env node
/**
 * dsh-stats.mjs —— 汇总统计，每个百分比都标分母（prompt/F §7 禁止事项 6）
 *
 * 分母必须说清楚是哪一个：
 *   A. 15,568   全部市场索引条目
 *   B. 12,153   有 capabilities 声明的
 *   C. 8,249    有 npm 字段的（可走 jsDelivr）
 *   D. 8,128    实际取到 patch 的
 *   E. 318      其中含非 insert 操作的
 */
import fs from 'node:fs';

const idx = JSON.parse(fs.readFileSync('eval/plugin-index.json', 'utf8'));
const edgesFile = JSON.parse(fs.readFileSync('eval/override-edges.json', 'utf8'));
const corpus = JSON.parse(fs.readFileSync('eval/patch-corpus.json', 'utf8'));

const D = {
  A_all: idx.stat.parsedCount,
  B_caps: idx.stat.withCapabilities,
  C_npm: idx.stat.withNpm,
  C2_github: idx.stat.withGithub,
  D_fetched: corpus.stats.ok,
  D_requested: corpus.stats.requested,
  D_404: corpus.stats.http404,
  E_nonInsert: edgesFile.stats.withNonInsert,
};

const edges = edgesFile.edges;
const byKind = edgesFile.stats.byKind;

const o1Pkgs = new Set(edges.filter(e => e.kind === 'O1').map(e => e.package));
const anyPkgs = new Set(edges.map(e => e.package));

const pct = (n, d) => d ? +(n / d * 100).toFixed(2) : 0;

console.log('===== 分母链 =====');
console.log(`A 市场索引全部:        ${D.A_all}`);
console.log(`B 有 capabilities:     ${D.B_caps}  (${pct(D.B_caps, D.A_all)}% of A)`);
console.log(`C 有 npm 字段:         ${D.C_npm}  (${pct(D.C_npm, D.A_all)}% of A)`);
console.log(`C2 有 github:          ${D.C2_github}`);
console.log(`D 请求 patch:          ${D.D_requested}`);
console.log(`D 成功取到 patch:      ${D.D_fetched}  (${pct(D.D_fetched, D.D_requested)}% of D_req)`);
console.log(`  404:                 ${D.D_404}`);
console.log(`E 含非 insert:         ${D.E_nonInsert}  (${pct(D.E_nonInsert, D.D_fetched)}% of D)`);
console.log('');
console.log('===== 四类边（分母 = D，8128 个取到 patch 的包）=====');
for (const k of ['O1', 'O2', 'O3', 'O4']) {
  const n = byKind[k] || 0;
  console.log(`  ${k}: ${String(n).padStart(5)} 条边   (${pct(n, D.D_fetched)}% of D)_`);
}
console.log(`  总边数: ${edges.length}`);
console.log(`  有边的包: ${anyPkgs.size}  (${pct(anyPkgs.size, D.D_fetched)}% of D)`);
console.log(`  O1 包: ${o1Pkgs.size}  (${pct(o1Pkgs.size, D.D_fetched)}% of D)`);
console.log('');

/* 按目标 id */
const o1ByTarget = {};
for (const e of edges.filter(x => x.kind === 'O1')) o1ByTarget[e.targetId] = (o1ByTarget[e.targetId] || 0) + 1;
const sorted = Object.entries(o1ByTarget).sort((a, b) => b[1] - a[1]);
console.log('===== O1 覆盖的核心行 top 12 =====');
for (const [k, v] of sorted.slice(0, 12)) console.log(`  ${String(v).padStart(4)}  ${k}`);

/* 名称守卫 */
const o1 = edges.filter(e => e.kind === 'O1');
console.log('');
console.log(`O1 里带 name 守卫: ${o1.filter(e => e.nameGuarded).length}/${o1.length} = ${pct(o1.filter(e => e.nameGuarded).length, o1.length)}%`);
console.log('（有 name 的 override：框架会比对 name，不匹配则 skip；无 name 则静默覆盖）');

/* 各 type 的分母说明文件 */
fs.writeFileSync('eval/f-stats.json', JSON.stringify({
  denominators: D,
  percentages: {
    'B_of_A': pct(D.B_caps, D.A_all) + '%',
    'C_of_A': pct(D.C_npm, D.A_all) + '%',
    'D_of_requested': pct(D.D_fetched, D.D_requested) + '%',
    'E_of_D': pct(D.E_nonInsert, D.D_fetched) + '%',
  },
  edges: { total: edges.length, byKind, o1Pkgs: o1Pkgs.size, anyPkgs: anyPkgs.size },
  o1ByTarget: sorted,
  // ---- prompt/G §6 三处口径补充 ----
  caliber: {
    // ① E_nonInsert 318 vs perPackage 315
    eNonInsertVsPerPackage: {
      e_nonInsert: D.E_nonInsert,
      perPackage_length: edgesFile.perPackage?.length ?? null,
      diff: D.E_nonInsert - (edgesFile.perPackage?.length ?? 0),
      reason: '3 个包的 override 全部指向自己的 own_ids（自己改自己）→ externalRefs 为空 → 不进 perPackage（perPackage 只记有外部引用的包）',
      examples: ['dsh-compact-suite', 'dsh-speak', '/linxin666/dsh-web-all'],
    },
    // ② 2310 是「按类别累计」，O1/O2/O3 间有重叠
    edgeOverlap: {
      o1o2o3_total: 1162,
      dedupe_by_pkg_target_line: 650,
      combos: { 'O1+O2': 355, 'O1+O3': 157, O3_only: 21, O2_only: 106, O1_only: 11 },
      note: '2,310 条是「按类别累计」口径（O4=1148 另计）。去重后不同 (package,target,line) 只有 650 个',
    },
    // ③ tarball 覆盖
    tarballCoverage: {
      dirs_on_disk: 138,
      with_js: 136,
      o1o3_pkgs: 213,
      missing: 213 - 138,
      note: '213 个 O1/O3 包中，138 个 tarball 目录在盘、136 个含 JS；其余 75 个 registry 404',
    },
  },
}, null, 1), 'utf8');

// 打印三处口径补充
console.log('\n===== prompt/G §6 三处口径补充 =====');
console.log(`① E_nonInsert=${D.E_nonInsert}  但 perPackage 只有 ${edgesFile.perPackage?.length}`);
console.log(`   差 ${D.E_nonInsert - (edgesFile.perPackage?.length ?? 0)} —— 3 个包 override 只指向 own_ids`);
console.log(`② 2,310 是按类别累计；O1/O2/O3 去重后不同 (package,target,line) = ${new Set(edges.filter(x => ['O1','O2','O3'].includes(x.kind)).map(x => `${x.package}|${x.targetId}|${x.line}`)).size}`);
console.log(`③ tarball 138 目录 / 136 含 JS，O1/O3 包 213 → 缺 ${213 - 138}`);
console.log('\n→ eval/f-stats.json');
