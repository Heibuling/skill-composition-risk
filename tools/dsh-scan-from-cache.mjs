#!/usr/bin/env node
/**
 * dsh-scan-from-cache.mjs —— 直接从 data/dsh-patches/ 缓存目录建边
 *
 * 比 dsh-override-scan.mjs --corpus 更适合大语料：patch 原文已在磁盘上，
 * 不需要先把它们全塞进一个 JSON（8,000 个 patch 会让文件超过 100 MB）。
 *
 * 用法: node tools/dsh-scan-from-cache.mjs [--out eval/override-edges.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { parsePatch, findLineOfId } from './dsh-patch-parse.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const OUT = arg('--out', 'eval/override-edges.json');
const DIR = arg('--dir', 'data/dsh-patches');

const CORE = JSON.parse(fs.readFileSync('data/dsh-core-rows.json', 'utf8'));
const CORE_SET = new Set(CORE.ids);

const files = fs.readdirSync(DIR).filter(f => f.endsWith('.yml'));
console.log(`缓存 patch: ${files.length}`);

/* 第一遍：解析 + 收集全部 inserted id（用于「自己 vs 外部」判定） */
const parsed = [];
let parseFailed = 0;
for (const f of files) {
  const full = path.join(DIR, f);
  let text;
  try { text = fs.readFileSync(full, 'utf8'); } catch { parseFailed++; continue; }
  const pkg = f.replace(/\.yml$/, '').replace(/_/g, '/');   // 缓存名反解（@scope_name → @scope/name）
  const r = parsePatch(text, { pkg });
  if (r.errors.some(e => e.kind === 'yaml_parse')) parseFailed++;
  parsed.push({ pkg, file: full, text, ...r });
}

const ALL_INSERTED = new Set();
for (const p of parsed) {
  for (const op of p.ops) {
    if (op.kind === 'insert_top' || op.kind === 'insert_into_group') {
      for (const id of op.insertedIds) ALL_INSERTED.add(id);
    }
  }
}
console.log(`解析失败: ${parseFailed}`);
console.log(`全部 inserted id: ${ALL_INSERTED.size}`);

/* 第二遍：建边 */
const edges = [];
const stats = {
  packages: parsed.length,
  parseFailed,
  withNonInsert: 0,
  totalOverrides: 0,
  totalInserts: 0,
  excludedSelf: 0,
  jsExpr: 0,
  pkgsWithJs: 0,
};

for (const p of parsed) {
  const ownSet = new Set(p.own_ids);
  let hasNon = false;

  for (const op of p.ops) {
    if (op.kind !== 'override') { stats.totalInserts++; continue; }
    hasNon = true;
    stats.totalOverrides++;

    const selfInserted = ownSet.has(op.targetId) || ALL_INSERTED.has(op.targetId);
    if (selfInserted) { stats.excludedSelf++; continue; }

    const inCore = CORE_SET.has(op.targetId);
    const line = findLineOfId(p.text, op.targetId) ?? op.index + 1;
    const base = {
      package: p.pkg, file: p.file, line, targetId: op.targetId,
      overridesKeys: op.overridesKeys,
      nameProvided: op.nameProvided,
      nameGuarded: !!op.nameProvided,
    };

    if (inCore) {
      edges.push({ kind: 'O1', ...base, configKeys: op.configKeys, hasConfig: op.hasConfig });
    }
    if (op.hasDisabled) {
      edges.push({ kind: 'O2', ...base, disabledValue: op.disabledValue, inCore });
    }
    if (op.hasConfig && !op.hasDisabled) {
      edges.push({ kind: 'O3', ...base, configKeys: op.configKeys, inCore });
    }
  }

  if (hasNon) stats.withNonInsert++;
  const js = (p.text.match(/!!js\s/g) || []).length;
  if (js) { stats.jsExpr += js; stats.pkgsWithJs++; }
}

/* O4 同 id 重复插入 */
const insMap = new Map();
for (const p of parsed) {
  for (const op of p.ops) {
    if (op.kind !== 'insert_top' && op.kind !== 'insert_into_group') continue;
    for (const id of op.insertedIds) {
      if (!insMap.has(id)) insMap.set(id, []);
      insMap.get(id).push({ pkg: p.pkg, file: p.file, line: findLineOfId(p.text, id) ?? op.index + 1 });
    }
  }
}
for (const [id, list] of insMap) {
  const pkgs = [...new Set(list.map(x => x.pkg))];
  if (pkgs.length >= 2) {
    for (const x of list) {
      edges.push({ kind: 'O4', package: x.pkg, file: x.file, line: x.line, targetId: id, inserters: pkgs, inserterCount: pkgs.length });
    }
  }
}

const byKind = {};
for (const e of edges) byKind[e.kind] = (byKind[e.kind] || 0) + 1;

const result = {
  meta: {
    generatedAt: new Date().toISOString(),
    patchDir: DIR, patchFiles: files.length,
    coreRowsSource: CORE.source, coreRowCount: CORE.ids.length,
    allInsertedIds: ALL_INSERTED.size,
  },
  stats: { ...stats, edges: edges.length, byKind },
  edges,
  perPackage: parsed
    .map(p => ({
      package: p.pkg, own_ids: p.own_ids.length,
      overrides: p.ops.filter(o => o.kind === 'override').length,
      externalRefs: p.ops.filter(o => o.kind === 'override' && !p.own_ids.includes(o.targetId)).map(o => o.targetId),
    }))
    .filter(p => p.externalRefs.length > 0),
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');

console.log('\n===== 四类边 =====');
console.log(`总计: ${edges.length}`);
for (const [k, v] of Object.entries(byKind).sort()) console.log(`  ${k}: ${v}`);
console.log('');
console.log(`包数:           ${stats.packages}`);
console.log(`含非 insert:    ${stats.withNonInsert}`);
console.log(`override 总数:  ${stats.totalOverrides}`);
console.log(`排除自己:       ${stats.excludedSelf}`);
console.log(`!!js 表达式:    ${stats.jsExpr}（${stats.pkgsWithJs} 包）`);
console.log(`\n→ ${OUT}`);
