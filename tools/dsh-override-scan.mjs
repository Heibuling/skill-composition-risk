#!/usr/bin/env node
/**
 * dsh-override-scan.mjs —— 四类判据建边（prompt/F §4）
 *
 * O1 核心行覆盖：非 insert 的 id ∈ CORE_ROWS
 * O2 外行禁用  ：非 insert，id ∉ own_ids，overrides 含 disabled
 * O3 外行配置  ：非 insert，id ∉ own_ids，含 config 不含 disabled
 * O4 同 id 重复插入：≥2 个不同 package 的 insert 用了同一 id
 *
 * 必须排除（§4 表格）：
 *   - insert 自己的 id
 *   - 给了 name 且与目标 name 匹配的 override（框架设计意图）
 *   - insert 到 group 里
 *   - !!js 求值失败（单独统计为 bug）
 *
 * 用法:
 *   node tools/dsh-override-scan.mjs --profile-dir <dir> [--json]     扫本机已装插件（第 0 层）
 *   node tools/dsh-override-scan.mjs --corpus <patch-corpus.json>     扫全量语料
 */
import fs from 'node:fs';
import path from 'node:path';
import { parsePatch, findLineOfId, DEFAULT_DSH_ROOT } from './dsh-patch-parse.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const asJson = argv.includes('--json');
const OUT = arg('--out', null);

const CORE = JSON.parse(fs.readFileSync(arg('--core', 'data/dsh-core-rows.json'), 'utf8'));
const CORE_SET = new Set(CORE.ids);

/** 从目录收集 {pkg, file, text} —— 第 0 层用
 *  除了 node_modules/<pkg>/cordis.patch.yml，还必须收 profile 层自己的
 *  cordis.patch.yml —— 用户的 insert 写在那里（实测 dsh-purge 的 insert 就在
 *  profile/cordis.patch.yml:916）。不收它，就判断不出「哪些 id 是自己插入的」。
 */
function collectFromProfile(dir) {
  const out = [];
  const profilePatch = path.join(dir, 'cordis.patch.yml');
  if (fs.existsSync(profilePatch)) {
    out.push({ pkg: '(profile)', file: profilePatch, text: fs.readFileSync(profilePatch, 'utf8'), isProfileLayer: true });
  }
  const nm = path.join(dir, 'node_modules');
  if (!fs.existsSync(nm)) return out;
  for (const d of fs.readdirSync(nm, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue;
    const f = path.join(nm, d.name, 'cordis.patch.yml');
    if (fs.existsSync(f)) out.push({ pkg: d.name, file: f, text: fs.readFileSync(f, 'utf8') });
  }
  return out;
}

/** 从语料 JSON 收集 {pkg, file, text} */
function collectFromCorpus(file) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(d) ? d : (d.patches ?? d.corpus ?? []);
  return list
    .filter(x => x && x.text)
    .map(x => ({ pkg: x.pkg ?? x.package ?? x.name, file: x.file ?? x.source ?? x.pkg, text: x.text }));
}

const PKGS = (() => {
  const profileDir = arg('--profile-dir', null);
  const corpus = arg('--corpus', null);
  if (profileDir) return collectFromProfile(profileDir);
  if (corpus) return collectFromCorpus(corpus);
  // 默认扫本机 desktop profile
  return collectFromProfile(path.join(process.env.USERPROFILE || '', '.dsh', 'profiles', 'desktop'));
})();

/* ---------------- 逐包解析 ---------------- */
const parsed = [];
for (const p of PKGS) {
  const r = parsePatch(p.text, { pkg: p.pkg });
  parsed.push({ ...p, ...r });
}

/* §4 排除项的关键补充：
 * 「insert 自己的 id」这个「自己」不限于包内 patch，还包括 profile 层。
 * 实测：profile/cordis.patch.yml:916 用 insert 加了 id=dsh-purge，
 * 随后 :941 又 - id: dsh-purge / disabled: true。
 * 这是「自己 insert、自己禁用」，不是外行禁用 —— 必须排除。
 *
 * 所以这里先建立「全部 patch（含 profile 层）里被 insert 过的 id」集合。
 */
const ALL_INSERTED_IDS = new Set();
for (const p of parsed) {
  for (const op of p.ops) {
    if (op.kind === 'insert_top' || op.kind === 'insert_into_group') {
      for (const id of op.insertedIds) ALL_INSERTED_IDS.add(id);
    }
  }
}

const edges = [];
const profileEdges = [];   // profile 层自身的 override（用户自己的配置，单独统计）
const jsErrors = [];
const stats = {
  packages: parsed.length,
  withParseError: 0,
  withNonInsertOp: 0,
  totalOps: 0,
  totalOverrides: 0,
  totalInserts: 0,
  excludedSelfInsert: 0,
  profileOverrides: 0,
};

for (const p of parsed) {
  if (p.errors.length) stats.withParseError++;
  // profile 层是用户自己的配置，它的 override 不算第三方插件的边。
  // 仍然解析它（用于确定 ALL_INSERTED_IDS），但不为它建边。
  const isProfile = p.isProfileLayer || p.pkg === '(profile)';
  if (isProfile) { stats.profileOverrides += p.ops.filter(o => o.kind === 'override').length; continue; }
  stats.totalOps += p.ops.length;
  const ownSet = new Set(p.own_ids);

  // 统计 §4 排除项
  let hasNonInsert = false;

  for (const op of p.ops) {
    if (op.kind !== 'override') {
      stats.totalInserts++;
      continue;
    }
    hasNonInsert = true;
    stats.totalOverrides++;

    // 「自己」= 本包 patch insert 过  或  任一 patch（含 profile）insert 过同一 id
    const targetInOwn = ownSet.has(op.targetId) || ALL_INSERTED_IDS.has(op.targetId);
    const inCore = CORE_SET.has(op.targetId);
    const line = findLineOfId(p.text, op.targetId) ?? op.index + 1;

    if (targetInOwn) { stats.excludedSelfInsert++; continue; }

    /* ---- O1 核心行覆盖（最高危）
     * 判定：非 insert 的 id ∈ CORE_ROWS，且不是改自己（核心行不可能是 own_id，
     * 但仍显式排除以防同 id 撞名）
     */
    if (inCore && !targetInOwn) {
      edges.push({
        kind: 'O1',
        package: p.pkg,
        file: p.file,
        line,
        targetId: op.targetId,
        overridesKeys: op.overridesKeys,
        hasConfig: op.hasConfig,
        configKeys: op.configKeys,
        nameProvided: op.nameProvided,
        // 框架：name 不匹配会 skip，匹配则静默覆盖 → 无 name 命中概率最高
        nameGuarded: !!op.nameProvided,
      });
    }

    /* ---- O2 外行禁用 ---- */
    if (!targetInOwn && op.hasDisabled) {
      edges.push({
        kind: 'O2',
        package: p.pkg,
        file: p.file,
        line,
        targetId: op.targetId,
        overridesKeys: op.overridesKeys,
        disabledValue: op.disabledValue,
        nameProvided: op.nameProvided,
        nameGuarded: !!op.nameProvided,
        inCore,
      });
    }

    /* ---- O3 外行配置覆盖（不含 disabled） ---- */
    if (!targetInOwn && op.hasConfig && !op.hasDisabled) {
      // §4 排除：给了 name 且与目标 name 匹配 → 框架设计意图
      // 但我们静态分析时不知道目标行的真实 name，只能记录「给了 name」这个事实，
      // 交由 Q5 / 第 3 层判定。这里全部记下，标记 nameGuarded。
      edges.push({
        kind: 'O3',
        package: p.pkg,
        file: p.file,
        line,
        targetId: op.targetId,
        overridesKeys: op.overridesKeys,
        configKeys: op.configKeys,
        nameProvided: op.nameProvided,
        nameGuarded: !!op.nameProvided,
        inCore,
      });
    }

    /* ---- 注意：op.targetId 在本插件 insert 过 → 不算 O2/O3（自己改自己） ----
     * 上面已用 targetInOwn 排除。
     */
  }

  if (hasNonInsert) stats.withNonInsertOp++;

  // !!js 表达式单独统计（§4：是 bug，不是冲突）
  const jsMatches = p.text.match(/!!js\s/g);
  if (jsMatches) jsErrors.push({ package: p.pkg, file: p.file, count: jsMatches.length });
}

/* ---------------- O4 同 id 重复插入 ---------------- */
const insertIndex = new Map();   // id -> [{pkg, file, line}]
for (const p of parsed) {
  for (const op of p.ops) {
    if (op.kind !== 'insert_top' && op.kind !== 'insert_into_group') continue;
    for (const id of op.insertedIds) {
      const line = findLineOfId(p.text, id) ?? op.index + 1;
      if (!insertIndex.has(id)) insertIndex.set(id, []);
      insertIndex.get(id).push({ pkg: p.pkg, file: p.file, line });
    }
  }
}
for (const [id, list] of insertIndex) {
  const pkgs = [...new Set(list.map(x => x.pkg))];
  if (pkgs.length >= 2) {
    for (const x of list) {
      edges.push({
        kind: 'O4',
        package: x.pkg,
        file: x.file,
        line: x.line,
        targetId: id,
        inserters: pkgs,
        inserterCount: pkgs.length,
      });
    }
  }
}

/* ---------------- 汇总 ---------------- */
const byKind = {};
for (const e of edges) byKind[e.kind] = (byKind[e.kind] || 0) + 1;

const result = {
  meta: {
    scannedAt: new Date().toISOString(),
    coreRowsSource: CORE.source,
    coreRowCount: CORE.ids.length,
    packages: stats.packages,
    mode: arg('--profile-dir', null) ? 'profile' : (arg('--corpus', null) ? 'corpus' : 'profile(default)'),
  },
  stats: {
    ...stats,
    edges: edges.length,
    byKind,
    jsExpressions: jsErrors.reduce((a, x) => a + x.count, 0),
    packagesWithJsExpressions: jsErrors.length,
  },
  perPackage: parsed.map(p => ({
    package: p.pkg,
    file: p.file,
    own_ids: p.own_ids,
    opCount: p.ops.length,
    overrideCount: p.ops.filter(o => o.kind === 'override').length,
    errors: p.errors.length,
    // 非 insert 且目标不在 own_ids 里 → 外部引用
    externalRefs: p.ops.filter(o => o.kind === 'override' && !p.own_ids.includes(o.targetId)).map(o => o.targetId),
  })),
  edges,
  jsExpressions: jsErrors,
};

if (OUT) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');
}

if (asJson) { console.log(JSON.stringify(result, null, 1)); process.exit(0); }

console.log('===== DSH 插件覆盖扫描 =====');
console.log(`模式: ${result.meta.mode}`);
console.log(`核心行 id: ${result.meta.coreRowCount}（源 ${CORE.source}）`);
console.log('');
console.log(`扫描包数:        ${stats.packages}`);
console.log(`  解析失败:      ${stats.withParseError}`);
console.log(`  含非 insert:   ${stats.withNonInsertOp}`);
console.log(`总 ops:          ${stats.totalOps}（override ${stats.totalOverrides} / insert ${stats.totalInserts}）`);
console.log(`!!js 表达式:     ${result.stats.jsExpressions}（${result.stats.packagesWithJsExpressions} 个包）`);
console.log('');
console.log('--- 边 ---');
console.log(`总计: ${edges.length}`);
for (const [k, v] of Object.entries(byKind).sort()) console.log(`  ${k}: ${v}`);

console.log('\n--- 逐包 ---');
for (const p of result.perPackage) {
  const ext = p.externalRefs.length;
  console.log(`  ${p.package.padEnd(26)} own=${p.own_ids.length} ops=${p.opCount} override=${p.overrideCount} 外部引用=${ext}${p.errors ? ' err=' + p.errors : ''}`);
  if (ext) console.log(`      外部 id: ${p.externalRefs.join(', ')}`);
}

console.log('\n--- 边明细 ---');
for (const e of edges) {
  console.log(`  [${e.kind}] ${e.package}:${e.line} → ${e.targetId}  keys=[${(e.overridesKeys || []).join(',')}]${e.nameGuarded ? ' (有 name)' : ''}`);
}

if (OUT) console.log(`\n→ ${OUT}`);
