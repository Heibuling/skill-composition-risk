#!/usr/bin/env node
/**
 * dsh-forensic.mjs —— 第 3 层取证：对 O1/O3 边回答三个问题
 *
 * prompt/F §5 第 3 层：
 *   1. 这个 config key 在 JS 里实际被读了吗？（读不到 = 死配置，降级）
 *   2. README 里声明了吗？（声明了 = 迁移动作，降级）
 *   3. 覆盖后的值是否放宽了限制？（放宽 = 升级；收紧 = 降级）
 *
 * 第 3 条已在 dsh-widen-check.mjs 做（并用 dsh-base 默认值校正过）。
 * 这里做第 1、2 条。
 *
 * ⚠ prompt/G §5 修正：
 *   原版 `keyIsRead()` 只在**覆盖者自己的 JS** 里 grep key。
 *   但被覆盖的 permission / sandbox-policy / approval / system-prompt 这些行的
 *   config 是**由 @deepseek-ai/* 核心包读的**（dsh-permission-presets 读 presets，
 *   dsh-system-prompt 读 personaPrefix，dsh-user-approval 读 policy，
 *   dsh-sandbox-policy 读 mode）。
 *   所以：**覆盖核心行（id ∈ 96 个 CORE_ROWS）时，必须去读 owner 包（@deepseek-ai/*）
 *   的 JS**，而不是覆盖者自己的 JS。
 *
 *   两类判定：
 *     - 核心行 → core_read / core_dead（读 owner 包 JS）
 *     - 非核心行 → thirdparty_read / thirdparty_dead（读覆盖者 JS）
 */
import fs from 'node:fs';
import path from 'node:path';
import { keyIsRead } from './dsh-fetch-tarball.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const OUT = arg('--out', 'data/forensic.json');

const DSH_ROOT = arg('--dsh-root',
  'C:/Users/Eric0/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh');

const edges = JSON.parse(fs.readFileSync('eval/override-edges.json', 'utf8'));
const widen = JSON.parse(fs.readFileSync('data/widen-analysis.json', 'utf8'));
const core = JSON.parse(fs.readFileSync('data/dsh-core-rows.json', 'utf8'));
const CORE_SET = new Set(core.ids);

const targets = edges.edges.filter(e => e.kind === 'O1' || e.kind === 'O3');
const pkgs = [...new Set(targets.map(e => e.package))];
console.log(`O1/O3 边 ${targets.length} 条，涉及 ${pkgs.length} 个包`);

/* ---- 已下载的 tarball JS（覆盖者自己的代码） ---- */
const tbRoot = 'data/dsh-tarballs';
const haveJs = new Map();
for (const d of fs.readdirSync(tbRoot, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const jsDir = path.join(tbRoot, d.name, 'js');
  if (!fs.existsSync(jsDir)) continue;
  const files = fs.readdirSync(jsDir).map(f => ({ name: f, text: fs.readFileSync(path.join(jsDir, f), 'utf8') }));
  if (files.length) haveJs.set(d.name, files);
}
console.log(`覆盖者包有 JS 源码: ${haveJs.size}`);

/* ---- 核心行 owner 包的 JS（从 dsh 安装目录读） ---- */
const ownerJsCache = new Map();
function getOwnerJs(ownerName) {
  // ownerName 形如 @deepseek-ai/dsh-permission-presets
  if (ownerJsCache.has(ownerName)) return ownerJsCache.get(ownerName);
  const pkgDir = path.join(DSH_ROOT, 'node_modules', ...ownerName.split('/'));
  const out = [];
  if (fs.existsSync(pkgDir)) {
    const walk = (dir, depth = 0) => {
      if (depth > 3) return;
      let es;
      try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, depth + 1); }
        else if (/\.(m?js|cjs)$/.test(e.name) && e.isFile()) {
          try { out.push({ name: path.relative(pkgDir, p), text: fs.readFileSync(p, 'utf8') }); } catch { /* skip */ }
          if (out.length > 60) return;
        }
      }
    };
    walk(pkgDir);
  }
  ownerJsCache.set(ownerName, out);
  return out;
}

/** 缓存名与包名的映射：缓存名把 [@/\\:*?"<>|] 换成 _ */
const safeName = p => p.replace(/[@/\\:*?"<>|]/g, '_');

/* 全部 @deepseek-ai/* 包（prompt/G：owner 不一定是 idToName 那个；
 * `system-prompt` 的 owner 是 dsh-system-prompt，但 `persona` 是 dsh-persona 读的）。 */
const DSHAI_DIR = path.join(DSH_ROOT, 'node_modules', '@deepseek-ai');
let allDshAiJs = null;
function getAllDshAiJs() {
  if (allDshAiJs) return allDshAiJs;
  const out = [];
  if (fs.existsSync(DSHAI_DIR)) {
    for (const d of fs.readdirSync(DSHAI_DIR, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const pkgDir = path.join(DSHAI_DIR, d.name);
      const walk = (dir, depth = 0) => {
        if (depth > 3) return;
        let es;
        try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of es) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, depth + 1); }
          else if (/\.(m?js|cjs)$/.test(e.name)) {
            try { out.push({ name: `${d.name}/${path.relative(pkgDir, p)}`, text: fs.readFileSync(p, 'utf8') }); } catch { /* skip */ }
          }
        }
      };
      walk(pkgDir);
    }
  }
  allDshAiJs = out;
  return out;
}

const rows = [];
for (const e of targets) {
  const sn = safeName(e.package);
  const js = haveJs.get(sn);
  const rd = e.kind === 'O1' ? widen.rows.find(r => r.package === e.package && r.targetId === e.targetId && r.line === e.line) : null;
  const isCore = CORE_SET.has(e.targetId);
  const ownerName = isCore ? core.idToName[e.targetId] : null;

  let readInfo = { read: false, hits: [] };
  let kindOfCheck = null;
  let whereChecked = null;

  const keys = e.configKeys ?? [];

  if (keys.length) {
    if (isCore && ownerName) {
      /* ---- 核心行：查 owner 包的 JS，读不到时放宽到全部 @deepseek-ai/* 包 ---- */
      const ownerJs = getOwnerJs(ownerName);
      let hit = false;
      if (ownerJs.length) {
        whereChecked = 'owner:' + ownerName;
        for (const k of keys) {
          const r = keyIsRead(ownerJs, k);
          if (r.read) { readInfo = r; hit = true; break; }
        }
      }
      if (!hit) {
        // owner 里没找到 → 扫全部 @deepseek-ai/*（例如 system-prompt.persona 由 dsh-persona 读）
        const allJs = getAllDshAiJs();
        for (const k of keys) {
          const r = keyIsRead(allJs, k);
          if (r.read) { readInfo = r; hit = true; whereChecked = 'dsh-ai-any:' + k; break; }
        }
      }
      if (hit) kindOfCheck = 'core_key';
      else if (ownerJs.length) {
        kindOfCheck = 'core_key';     // 在 whole @deepseek-ai 里也读不到 → 真死配置
        whereChecked = 'owner:' + ownerName;
        readInfo = { read: false, hits: [], note: 'not found in any @deepseek-ai package' };
      } else {
        whereChecked = 'owner:' + ownerName + ' (no js)';
        kindOfCheck = 'core_key_unresolved';
        readInfo = { read: true, hits: [], note: 'owner js unavailable' };
      }
    } else if (js) {
      /* ---- 非核心行：查覆盖者自己的 JS ---- */
      whereChecked = 'overrider';
      kindOfCheck = 'thirdparty_key';
      for (const k of keys) {
        const r = keyIsRead(js, k);
        if (r.read) { readInfo = r; break; }
      }
    }
  } else if (e.overridesKeys?.includes('disabled')) {
    // disabled：由框架读（applyEntryPatches 直接把 target.disabled 设上）
    readInfo = { read: true, hits: [], note: 'framework-read (disabled)' };
    kindOfCheck = 'disabled_flag';
    whereChecked = 'framework';
  } else {
    // inject / 其他：由框架读
    readInfo = { read: true, hits: [], note: 'framework-read' };
    kindOfCheck = 'other_frame_key';
    whereChecked = 'framework';
  }

  rows.push({
    kind: e.kind,
    package: e.package,
    targetId: e.targetId,
    line: e.line,
    configKeys: keys,
    hasJs: !!js,
    isCoreRow: isCore,
    ownerName,
    whereChecked,
    checkKind: kindOfCheck,
    keyRead: readInfo.read,
    note: readInfo.note ?? null,
    hits: readInfo.hits.slice(0, 2),
    direction: rd?.direction ?? null,
    readmeFetched: fs.existsSync(path.join(tbRoot, sn, 'README.md')),
  });
}

const out = {
  meta: {
    generatedAt: new Date().toISOString(),
    o1o3Edges: targets.length, pkgs: pkgs.length, pkgsWithJs: haveJs.size,
    coreRowCount: core.totalIds,
    note: 'prompt/G 修正：核心行的 key 读 owner 包（@deepseek-ai/*）的 JS，不再读覆盖者 JS',
  },
  stats: {
    withJs: rows.filter(r => r.hasJs).length,
    withOwnerJs: rows.filter(r => String(r.whereChecked || '').startsWith('owner:')).length,
    // 死配置：仅非核心行（thirdparty_key）才适用「读不到 = 死」
    deadConfig: rows.filter(r => r.checkKind === 'thirdparty_key' && !r.keyRead).length,
    // 核心行 key 被 owner 读到
    coreKeyRead: rows.filter(r => r.checkKind === 'core_key' && r.keyRead).length,
    coreKeyDead: rows.filter(r => r.checkKind === 'core_key' && !r.keyRead).length,
    frameworkRead: rows.filter(r => ['disabled_flag', 'other_frame_key'].includes(r.checkKind)).length,
    keyRead: rows.filter(r => r.keyRead).length,
  },
  rows,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');

console.log('');
console.log(`有 JS 可查的边:      ${out.stats.withJs}/${rows.length}`);
console.log(`核心行读 owner 包:   ${out.stats.withOwnerJs}`);
console.log(`  core_key 被读到:   ${out.stats.coreKeyRead}`);
console.log(`  core_key 读不到:   ${out.stats.coreKeyDead}`);
console.log(`  key 被读到（总）:  ${out.stats.keyRead}`);
console.log(`  死配置（非核心）:  ${out.stats.deadConfig}`);
console.log(`\n→ ${OUT}`);

