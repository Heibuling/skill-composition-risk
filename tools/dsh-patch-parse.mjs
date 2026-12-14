#!/usr/bin/env node
/**
 * dsh-patch-parse.mjs —— YAML → { own_ids, ops[], errors[] }
 *
 * 核心是把一个 cordis.patch.yml 拆成「本插件自己插入的行」与「对别人的操作」。
 *
 * 关键语义（对照 dsh-app-boot/lib/index.js:61-110 的 applyEntryPatches）：
 *   - insert 无 id  → 顶层 push，插入的条目成为 own_ids
 *   - insert 带 id  → 往那个 group 里 push
 *   - 非 insert 必须有 id，否则框架 warn 并跳过
 *   - name 可选：给了且不匹配 → 框架跳过；不给 → 静默覆盖
 *
 * 用法: node tools/dsh-patch-parse.mjs <patchFile> [--json]
 * 也可作为模块 import { parsePatch } from './dsh-patch-parse.mjs'
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

let YAML = null;
function loadYaml(dshRoot) {
  if (YAML) return YAML;
  const cands = [
    path.join(dshRoot, 'node_modules', 'yaml'),
    'yaml',
    'js-yaml',
  ];
  for (const p of cands) {
    try { YAML = require(p); return YAML; } catch { /* next */ }
  }
  throw new Error('找不到 yaml 库');
}

export const DEFAULT_DSH_ROOT =
  'C:/Users/Eric0/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh';

/**
 * @param {string} text  patch 文件原文
 * @param {object} opts  { dshRoot, pkg } pkg 用于把 insert 的 id 归为 own_ids
 * @returns {{own_ids:string[], ops:object[], errors:object[], entryCount:number}}
 */
export function parsePatch(text, opts = {}) {
  const dshRoot = opts.dshRoot ?? DEFAULT_DSH_ROOT;
  const y = loadYaml(dshRoot);

  const errors = [];
  let doc;
  try {
    doc = y.parse(text, { logLevel: 'silent' });
  } catch (e) {
    return { own_ids: [], ops: [], errors: [{ kind: 'yaml_parse', message: String(e.message).slice(0, 200) }], entryCount: 0 };
  }

  if (!Array.isArray(doc)) {
    // 有些 patch 可能是单个对象或空文件
    if (doc == null) return { own_ids: [], ops: [], errors: [], entryCount: 0 };
    if (typeof doc === 'object') doc = [doc];
    else return { own_ids: [], ops: [], errors: [{ kind: 'not_a_list', message: typeof doc }], entryCount: 0 };
  }

  const own_ids = [];
  const ops = [];
  let entryCount = 0;
  let lineHint = 1;

  doc.forEach((entry, idx) => {
    entryCount++;
    if (!entry || typeof entry !== 'object') {
      errors.push({ kind: 'non_object_entry', index: idx });
      return;
    }

    // ---- insert 分支 ----
    if (Array.isArray(entry.insert)) {
      const insIds = [];
      for (const sub of entry.insert) {
        if (sub && typeof sub === 'object' && sub.id) {
          insIds.push(sub.id);
          own_ids.push(sub.id);
        }
      }
      ops.push({
        kind: entry.id ? 'insert_into_group' : 'insert_top',
        targetGroupId: entry.id ?? null,
        insertedIds: insIds,
        index: idx,
      });
      // insert 带 id 但目标不在本插件内 → 是对外部 group 的操作，单独记
      if (entry.id) {
        ops[ops.length - 1].isExternalGroup = true;
      }
      return;
    }

    // ---- 非 insert 分支 ----
    if (!entry.id) {
      errors.push({ kind: 'missing_id', index: idx });
      return;
    }

    const { id, name, ...overrides } = entry;
    const keys = Object.keys(overrides);
    const hasDisabled = Object.prototype.hasOwnProperty.call(overrides, 'disabled');
    const hasConfig = Object.prototype.hasOwnProperty.call(overrides, 'config');
    const hasInject = Object.prototype.hasOwnProperty.call(overrides, 'inject');

    ops.push({
      kind: 'override',
      targetId: id,
      nameProvided: name ?? null,
      overridesKeys: keys,
      hasDisabled,
      hasConfig,
      hasInject,
      disabledValue: hasDisabled ? overrides.disabled : undefined,
      configKeys: hasConfig && overrides.config && typeof overrides.config === 'object'
        ? Object.keys(overrides.config) : [],
      index: idx,
    });
  });

  return { own_ids: [...new Set(own_ids)], ops, errors, entryCount };
}

/** 从 patch 文本里粗定位某个 id 出现的行号（YAML 解析器不给行号，做一次文本反查） */
export function findLineOfId(text, id, occurrence = 0) {
  const lines = text.split(/\r?\n/);
  const re = new RegExp(`^\\s*-?\\s*id\\s*:\\s*['"]?${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]?\\s*$`);
  let hit = 0;
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) {
      if (hit === occurrence) return i + 1;
      hit++;
    }
  }
  return null;
}

/* ---------------- CLI ---------------- */
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const argv = process.argv.slice(2);
  const file = argv.find(a => !a.startsWith('--'));
  if (!file) { console.error('用法: node tools/dsh-patch-parse.mjs <patchFile> [--json]'); process.exit(2); }
  const text = fs.readFileSync(file, 'utf8');
  const r = parsePatch(text);
  if (argv.includes('--json')) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
  console.log(`文件: ${file}`);
  console.log(`条目数: ${r.entryCount}`);
  console.log(`own_ids (${r.own_ids.length}): ${r.own_ids.join(', ') || '(无)'}`);
  console.log(`errors: ${r.errors.length}`);
  for (const e of r.errors) console.log('  ' + JSON.stringify(e));
  console.log('\n--- ops ---');
  for (const o of r.ops) {
    if (o.kind === 'override') {
      console.log(`  [override] id=${o.targetId} name=${o.nameProvided ?? '(无)'} keys=[${o.overridesKeys.join(',')}]`);
    } else {
      console.log(`  [${o.kind}] group=${o.targetGroupId ?? '-'} inserted=[${o.insertedIds.join(',')}]`);
    }
  }
}
