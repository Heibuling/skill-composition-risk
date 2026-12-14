#!/usr/bin/env node
/**
 * dsh-core-rows.mjs —— 从 dsh-base/cordis.patch.yml 解析核心行 id（不手抄）
 *
 * prompt/F §4 O1 要求：CORE_ROWS 必须从 dsh-base 直接解析，不要手抄。
 * 手抄的错误率在 96 个 id 这种规模上不可接受。
 *
 * 用法: node tools/dsh-core-rows.mjs [--json] [--out <file>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };

const DSH_ROOT = arg('--dsh-root',
  'C:/Users/Eric0/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh');

function loadYaml() {
  for (const p of [
    path.join(DSH_ROOT, 'node_modules', 'yaml'),
    'yaml',
  ]) {
    try { return require(p); } catch { /* next */ }
  }
  throw new Error('找不到 yaml 库。请在 DSH 安装目录下运行，或用 --dsh-root 指定。');
}
const YAML = loadYaml();

/** 递归收集条目里的 id，区分顶层行与 group 内子行的层级 */
function collectIds(entries, out, depth = 0) {
  for (const e of entries ?? []) {
    if (e && typeof e === 'object') {
      if (e.id) out.push({ id: e.id, name: e.name ?? null, depth, group: !!e.group });
      if (e.group && Array.isArray(e.config)) collectIds(e.config, out, depth + 1);
      // 有些行用 insert 嵌套
      if (Array.isArray(e.insert)) collectIds(e.insert, out, depth + 1);
    }
  }
  return out;
}

const basePatch = path.join(DSH_ROOT, 'node_modules', '@deepseek-ai', 'dsh-base', 'cordis.patch.yml');
if (!fs.existsSync(basePatch)) {
  console.error(`找不到 ${basePatch}`);
  process.exit(1);
}

const raw = fs.readFileSync(basePatch, 'utf8');
let parsed;
try {
  // !!js 标签不影响结构解析，静默处理告警
  parsed = YAML.parse(raw, { logLevel: 'silent' });
} catch (e) {
  console.error('YAML 解析失败:', e.message);
  process.exit(1);
}

const flat = collectIds(parsed, []);
const ids = [...new Set(flat.map(x => x.id))].sort();

/* §2.2 列出的 14 个高危子集，用于交叉核对解析结果 */
const HIGH_RISK = [
  'permission', 'approval', 'sandbox', 'sandbox-policy', 'authorization',
  'fs-observation-policy', 'fs-sandbox', 'bash-sandbox', 'pwsh-sandbox',
  'tools', 'system-prompt', 'agent-instructions', 'skill', 'agent-loop',
];
const missingHighRisk = HIGH_RISK.filter(x => !ids.includes(x));

/** id → owner package name（prompt/G §5 第 3 层需要：核心行的 config 由 owner 包读） */
const idToName = {};
for (const x of flat) if (x.id && x.name) idToName[x.id] = x.name;

const result = {
  source: basePatch,
  totalIds: ids.length,
  ids,
  idToName,
  highRiskSubset: HIGH_RISK,
  highRiskFound: HIGH_RISK.filter(x => ids.includes(x)),
  highRiskMissing: missingHighRisk,
  entriesWithName: flat.filter(x => x.name).length,
  rawBytes: raw.length,
};

const outFile = arg('--out', null);
if (outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(result, null, 1), 'utf8');
}

if (asJson) { console.log(JSON.stringify(result, null, 1)); process.exit(0); }

console.log('===== dsh-base 核心行 id =====');
console.log(`源文件: ${basePatch}`);
console.log(`总字节: ${result.rawBytes}`);
console.log(`解析到的 id 总数: ${result.totalIds}`);
console.log(`其中带 name 字段: ${result.entriesWithName}`);
console.log('');
console.log(`§2.2 高危子集 ${HIGH_RISK.length} 个，找到 ${result.highRiskFound.length} 个`);
if (missingHighRisk.length) {
  console.log(`⚠ 未找到: ${missingHighRisk.join(', ')}`);
} else {
  console.log('✓ 14 个高危行全部在解析结果里');
}
console.log('');
console.log('--- 前 40 个 id ---');
for (const id of ids.slice(0, 40)) console.log('  ' + id);
if (ids.length > 40) console.log(`  … 共 ${ids.length} 个`);
if (outFile) console.log(`\n→ ${outFile}`);
