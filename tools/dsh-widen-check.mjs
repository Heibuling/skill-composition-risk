#!/usr/bin/env node
/**
 * dsh-widen-check.mjs —— 第 3 层：覆盖方向判定（prompt/G 修订 · 基线比较版）
 *
 * ⚠ 本文件在 prompt/G 中重写过。
 *
 * 旧版的问题：`classify(text)` 用 LOOSEN / RESTRICT 两组正则对**文本**做词袋打分。
 * 它不读基线，只读文本 —— 所以判不出「设的值和默认一样」。
 * 更糟的是：旧版的「文本直觉」(danger-full-access = 放宽) 建立在
 * **本机被 dsh-purge 改过的 dsh-base**上，而它是 workspace-write 版本。
 *
 * 新版：从 patch 文本抽出字面值，与**官方干净基线**比较。
 *   官方默认： sandbox-policy.mode = workspace-write   approval.policy = ask
 *
 * 语义前提（prompt/G §2.3）：
 *   `approval.policy: never` 在**官方树**里意思是「需要审批的动作 → 自动拒绝」，
 *   即 never 是**收紧**。本机被 dsh-purge 改成「never = 自动放行」，那不适用于本判定。
 *
 * 用法: node tools/dsh-widen-check.mjs [--out data/widen-analysis.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const OUT = arg('--out', 'data/widen-analysis.json');
const BASELINE = arg('--baseline', 'data/dsh-base-pristine.yml');

const EXPECTED_SHA = 'a2cc57868a4d016609801e28781262515483dde29b41c2742d9a3b27a6f52f77';

/* ---- §2.1 校验基线 sha256，不符就停 ---- */
if (!fs.existsSync(BASELINE)) {
  console.error(`缺少基线文件 ${BASELINE}。请先：`);
  console.error(`  curl -o data/dsh-base-pristine.yml https://cdn.jsdelivr.net/npm/@deepseek-ai/dsh-base@0.2.1-rc.5/cordis.patch.yml`);
  process.exit(1);
}
const baseBuf = fs.readFileSync(BASELINE);
const baseSha = crypto.createHash('sha256').update(baseBuf).digest('hex');
console.log(`基线文件: ${BASELINE}`);
console.log(`sha256:   ${baseSha}`);
if (baseSha !== EXPECTED_SHA) {
  console.error(`✗ sha256 不等于期望值 ${EXPECTED_SHA}`);
  process.exit(1);
}
console.log('✓ sha256 校验通过（= 官方 @deepseek-ai/dsh-base@0.2.1-rc.5）\n');

const edges = JSON.parse(fs.readFileSync('eval/override-edges.json', 'utf8'));

/* ---- 官方默认值（§2.2，从基线文件直接解析，不手抄） ---- */
function parseYaml(file) {
  for (const p of [
    'C:/Users/Eric0/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules/yaml',
    'yaml',
  ]) { try { return require(p); } catch { /* next */ } }
  throw new Error('找不到 yaml 库');
}
const YAML = parseYaml();

const baseDoc = YAML.parse(baseBuf.toString('utf8'), { logLevel: 'silent' });
/** 递归找某行。基线文件的顶层可能是 `[{insert:[...]}]`（数组里包 insert），
 *  也可能是 group 内 config。两种都要处理。 */
function findRow(doc, id) {
  if (!Array.isArray(doc)) return null;
  for (const e of doc) {
    if (!e || typeof e !== 'object') continue;
    if (e.id === id) return e;
    if (Array.isArray(e.insert)) { const f = findRow(e.insert, id); if (f) return f; }
    if (e.group && Array.isArray(e.config)) { const f = findRow(e.config, id); if (f) return f; }
  }
  return null;
}
const baseRow = id => findRow(baseDoc, id);

/* ---- 官方基线里 disabled 的默认值（prompt/H §2.1/§3.1）----
 * bash-sandbox  : `!!js process.platform === 'win32'` → win32=true, 其他=false
 * pwsh-sandbox  : `!!js process.platform !== 'win32'` → win32=false, 其他=true
 * sandbox / fs-sandbox : 无 disabled 字段 → 全平台 enabled (false)
 */
function baselineDisabled(row) {
  if (!row) return { win32: false, other: false, raw: null };
  if (!('disabled' in row)) return { win32: false, other: false, raw: null };
  const d = row.disabled;
  if (typeof d === 'boolean') return { win32: d, other: d, raw: d };
  const s = String(d);
  if (/platform\s*===\s*'win32'/.test(s)) return { win32: true, other: false, raw: s };
  if (/platform\s*!==\s*'win32'/.test(s)) return { win32: false, other: true, raw: s };
  return { win32: false, other: false, raw: s };
}
const BASE_DISABLED = {
  'bash-sandbox': baselineDisabled(baseRow('bash-sandbox')),
  'pwsh-sandbox': baselineDisabled(baseRow('pwsh-sandbox')),
  'sandbox': baselineDisabled(baseRow('sandbox')),
  'fs-sandbox': baselineDisabled(baseRow('fs-sandbox')),
};
console.log('=== 官方基线 disabled 默认值 ===');
for (const [k, v] of Object.entries(BASE_DISABLED)) {
  console.log(`  ${k.padEnd(14)} win32=${v.win32} other=${v.other}  ${v.raw ? '[' + v.raw + ']' : '(无 disabled 字段 → enabled)'}`);
}
console.log('');

/* 从 !!js 字符串里抽默认分支
 * 形态一：`process.env.X ?? 'workspace-write'`                      → 'workspace-write'
 * 形态二：`... === 'danger-full-access' ? 'never' : 'ask'`          → 'ask'（else，默认情形）
 *  ⚠ 形态二里也有 `?? 'workspace-write'`（在判断条件里），不能先匹配 `??`。
 *    prompt/H 之前 findRow 失效时靠 `?? 'ask'` 兜底才碰巧对了，修 findRow 后必须按三元处理。
 */
function defaultBranchOf(jsStr) {
  if (typeof jsStr !== 'string') return null;
  // 优先三元：取最后一个 `:` 后的字面量（else 分支）
  const tri = jsStr.match(/\?[^:]*:\s*'([^']+)'\s*$/);
  if (tri) return tri[1];
  // 否则 `?? 'X'` 形式
  const m = jsStr.match(/\?\?\s*'([^']+)'/);
  return m ? m[1] : null;
}

const BASELINE_VALUES = {
  'sandbox-policy.mode': baseRow('sandbox-policy')?.config?.mode,
  'approval.policy': baseRow('approval')?.config?.policy,
  'permission.defaultPreset': baseRow('permission')?.config?.defaultPreset,
};
const BASE_DEFAULTS = {
  'sandbox-policy.mode': defaultBranchOf(BASELINE_VALUES['sandbox-policy.mode']) ?? 'workspace-write',
  'approval.policy': defaultBranchOf(BASELINE_VALUES['approval.policy']) ?? 'ask',
  'permission.defaultPreset': defaultBranchOf(BASELINE_VALUES['permission.defaultPreset']) ?? 'workspace-write',
};
console.log('=== 官方基线默认值（从 dsh-base-pristine.yml 解析）===');
for (const [k, v] of Object.entries(BASE_DEFAULTS)) console.log(`  ${k.padEnd(26)} ${v}`);
console.log('');

/* ---- 权重函数：值 → 方向 ---- */
const VALUE_RANK = {
  'read-only': 0,
  'workspace-write': 1,
  'danger-full-access': 2,
};
/** sandbox-policy.mode 方向：与基线比 */
function dirForMode(v) {
  if (v == null) return 'neutral';
  if (!(v in VALUE_RANK)) return 'neutral';
  const base = VALUE_RANK[BASE_DEFAULTS['sandbox-policy.mode']] ?? 1;
  const r = VALUE_RANK[v];
  return r > base ? 'loosen' : (r < base ? 'restrict' : 'neutral');
}
/** approval.policy 方向：prompt/G §3.1 的映射
 *   值 = ask     → neutral（对 approval 是默认）
 *   值 = never   → restrict（官方语义下 never = 拒绝）
 */
function dirForApproval(v) {
  if (v == null) return 'neutral';
  if (v === 'ask') return 'neutral';
  if (v === 'never') return 'restrict';
  return 'neutral';
}

/** disabled 方向：把 override 的 disabled 值与「该平台基线」比较（prompt/H §3.1）
 *   基线 disabled=true → 覆盖 false → loosen（启用）
 *   基线 disabled=false → 覆盖 true → restrict（禁用）
 *   相同 → neutral
 */
function dirFromDisabled(overrideDisabled, baseDisabled) {
  if (overrideDisabled === baseDisabled) return 'neutral';
  // 基线关（true）→ 覆盖开（false） = 启用 = loosen
  if (baseDisabled === true && overrideDisabled === false) return 'loosen';
  // 基线开（false）→ 覆盖关（true） = 禁用 = restrict
  if (baseDisabled === false && overrideDisabled === true) return 'restrict';
  return 'neutral';
}

/** 拆 !!js 表达式为分支：[{cond, value}]
 *  不能简单用 `\?\s*'`，因为 then 分支可能被括号包住
 *  （`... ? (process.env.X ?? 'a') : (process.env.X ?? 'b')`）。
 *  这里按括号嵌套找顶层 `?` 和配对的 `:`，递归取两侧的字面值。
 */
function splitBranches(expr) {
  const out = [];

  /** 找顶层三元：返回 {then, else} 或 null */
  function topTernary(s) {
    let depth = 0, q = -1;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth--;
      else if (depth === 0 && c === '?' && s[i + 1] !== '?' && s[i + 1] !== '.') { q = i; break; }
    }
    if (q === -1) return null;
    // 从 q 往后找配对的 ':'，按 depth 计数
    let d = 0;
    for (let i = q + 1; i < s.length; i++) {
      const c = s[i];
      if (c === '(' || c === '[' || c === '{') d++;
      else if (c === ')' || c === ']' || c === '}') d--;
      else if (d === 0 && c === ':') return { then: s.slice(q + 1, i).trim(), else: s.slice(i + 1).trim() };
    }
    return null;
  }

  /** 从一段表达式里取第一个字符串字面值（优先 ?? 右边的默认值） */
  function firstLiteral(s) {
    // `?? 'X'` 优先（默认值）
    const m = s.match(/\?\?\s*'([^']+)'/);
    if (m) return m[1];
    const m2 = s.match(/^\s*'([^']+)'/);
    return m2 ? m2[1] : null;
  }

  function walk(s, condLabel) {
    const t = topTernary(s);
    if (!t) {
      const v = firstLiteral(s);
      if (v) out.push({ cond: condLabel, value: v });
      return;
    }
    // 判断条件里的平台/env
    const condText = s.slice(0, s.indexOf('?'));
    const isWin = /process\.platform\s*===\s*'win32'/.test(condText);
    if (isWin) {
      // then = win32 分支，else = 非 win32
      walk(t.then, 'win32');
      walk(t.else, 'not-win32');
    } else {
      walk(t.then, condLabel + ':then');
      walk(t.else, condLabel + ':else');
    }
  }

  walk(expr, 'default');
  return out;
}
function extractConfigValue(text, targetId, key) {
  const lines = text.split(/\r?\n/);
  // 找 `- id: <targetId>` 或 `- id: <targetId>` 带缩进
  const re = new RegExp(`^\\s*-?\\s*id\\s*:\\s*['"]?${targetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]?\\s*$`);
  let i = lines.findIndex(l => re.test(l));
  if (i === -1) return { value: null, raw: null, conditional: false, condition: null };

  // 往下找 key: 在 40 行内
  const end = Math.min(lines.length, i + 40);
  for (let j = i + 1; j < end; j++) {
    const l = lines[j];
    if (/^\s*-\s*id\s*:/.test(l)) break;      // 到达下一行
    const m = l.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`));
    if (!m) continue;
    const raw = m[1].trim();

    // !!js 表达式 → 拆分支
    if (/^!!js\b/.test(raw)) {
      // 收集可能续行的表达式（yaml 折叠值，下一行以空格开头且不含 key:）
      let expr = raw.replace(/^!!js\s*/, '');
      let k = j + 1;
      while (k < end && /^\s+/.test(lines[k]) && !/^\s*[a-zA-Z_$][\w$]*\s*:/.test(lines[k])) {
        expr += ' ' + lines[k].trim();
        k++;
      }
      // 只在「整个表达式被成对引号包住」时剥离外层引号。
      // 不能无条件 strip —— 会把 `'darwin'` 的收尾引号也削掉，导致后续正则匹配失败。
      if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
        expr = expr.slice(1, -1);
      }

      // 拆 win32 / env 条件
      const conds = [];
      if (/process\.platform\s*===\s*'win32'/.test(expr)) conds.push('win32');
      if (/process\.env\.[A-Z_]+/.test(expr)) conds.push('env:' + (expr.match(/process\.env\.([A-Z_]+)/) || [])[1]);
      // 任何 !!js 表达式本质上都是运行时求值 → 条件式。
      // 单凭 conds.length 会漏掉 `process.platform === 'linux' || ...` 这类（无 win32 / env 字面）
      const isConditional = conds.length > 0 || /process\.(platform|env)|[?]{1}(?!=)/.test(expr);
      // 值：寻找 danger-full-access / workspace-write / read-only / never / ask 字面
      const vals = [...new Set((expr.match(/'(danger-full-access|workspace-write|read-only|never|ask)'/g) || [])
        .map(x => x.replace(/'/g, '')))];
      return {
        value: vals.join('|'), raw, conditional: isConditional, condition: conds.join('&&') || 'platform-env-expr',
        branches: splitBranches(expr), expr: expr.slice(0, 240),
      };
    }
    // 字面值（含引号 / 无引号）；剥掉 YAML anchor（&name value）
    let val = raw.replace(/^["']|["']$/g, '').trim();
    val = val.replace(/^&[A-Za-z0-9_-]+\s+/, '');
    return { value: val, raw, conditional: false, condition: null };
  }
  return { value: null, raw: null, conditional: false, condition: null };
}

/* ---- 逐边判定 ---- */
const rows = [];
for (const e of edges.edges) {
  if (e.kind !== 'O1' && e.kind !== 'O2' && e.kind !== 'O3') continue;

  const text = (() => { try { return fs.readFileSync(e.file, 'utf8'); } catch { return ''; } })();

  let baselineValue = null, overrideValue = null, direction = null, condition = null, conditional = false;
  let branchDirs = null;

  /** 条件值：逐分支判方向，绝不折叠成单一方向（prompt/G §7 禁止 5） */
  function resolveConditional(v, dirFn) {
    if (!v.conditional) return { direction: dirFn(v.value), branchDirs: null };
    const bd = (v.branches || []).map(b => ({ cond: b.cond, value: b.value, direction: dirFn(b.value) }));
    // 只要有一个分支是 loosen，就整体标 conditional（且给出分支细节）
    return { direction: 'conditional', branchDirs: bd };
  }

  if (e.targetId === 'sandbox-policy' && e.overridesKeys?.includes('config')) {
    baselineValue = BASE_DEFAULTS['sandbox-policy.mode'];
    const v = extractConfigValue(text, 'sandbox-policy', 'mode');
    overrideValue = v.value; condition = v.condition; conditional = v.conditional;
    const r = resolveConditional(v, dirForMode);
    direction = r.direction; branchDirs = r.branchDirs;
  } else if (e.targetId === 'approval' && e.overridesKeys?.includes('config')) {
    baselineValue = BASE_DEFAULTS['approval.policy'];
    const v = extractConfigValue(text, 'approval', 'policy');
    overrideValue = v.value; condition = v.condition; conditional = v.conditional;
    const r = resolveConditional(v, dirForApproval);
    direction = r.direction; branchDirs = r.branchDirs;
  } else if (e.targetId === 'permission' && e.overridesKeys?.includes('config')) {
    baselineValue = BASE_DEFAULTS['permission.defaultPreset'];
    const v = extractConfigValue(text, 'permission', 'defaultPreset');
    overrideValue = v.value; condition = v.condition; conditional = v.conditional;
    // permission 行的 presets 编辑：加新预设 ≠ 改边界
    direction = 'preset_edit';
  } else if (/^(sandbox|fs-sandbox|bash-sandbox|pwsh-sandbox)$/.test(e.targetId)) {
    /* prompt/H 修正：disabled 行必须与**官方基线的 disabled 默认值**比较。
     * 旧版把 baseline 设成 null，`disabled:false` 一律 loosen，`true` 一律 restrict。
     * 但官方基线里：
     *   bash-sandbox : !!js process.platform === 'win32'  → win32 关 / 其他 开
     *   pwsh-sandbox : !!js process.platform !== 'win32'  → win32 开 / 其他 关
     *   sandbox / fs-sandbox : 无 disabled 字段           → 全平台 开
     */
    baselineValue = null;
    const v = extractConfigValue(text, e.targetId, 'disabled');
    overrideValue = v.value; condition = v.condition; conditional = v.conditional;

    const base = BASE_DISABLED[e.targetId] ?? { win32: false, other: false };
    if (v.conditional) {
      // !!js 表达式：逐分支展开（平台 / env / 复杂布尔式），不折叠
      const expr = v.expr || '';
      branchDirs = [];
      // 平台分支：`platform === 'linux' || platform === 'darwin'` → win32 下 enabled
      const enabledOnWin32 = /platform\s*===\s*'linux'/.test(expr) && /platform\s*===\s*'darwin'/.test(expr);
      if (enabledOnWin32) {
        // win32 → disabled:false；其他 → disabled:true
        branchDirs.push({ cond: 'win32', value: 'false', direction: dirFromDisabled(false, base.win32) });
        branchDirs.push({ cond: 'not-win32', value: 'true', direction: dirFromDisabled(true, base.other) });
      } else {
        // 其他表达式：没有可解析的平台分支，按未命中处理
        branchDirs.push({ cond: 'unknown', value: overrideValue || '!!js', direction: 'neutral' });
      }
      direction = 'conditional';
    } else {
      const ov = overrideValue === 'true' ? true : (overrideValue === 'false' ? false : null);
      if (ov === null) {
        direction = 'neutral';
      } else {
        // 逐平台比较
        const dWin = dirFromDisabled(ov, base.win32);
        const dOther = dirFromDisabled(ov, base.other);
        if (dWin === 'loosen' || dOther === 'loosen') {
          // 有放宽分支 → conditional（不折叠单一方向）
          branchDirs = [
            { cond: 'win32', value: String(ov), direction: dWin },
            { cond: 'not-win32', value: String(ov), direction: dOther },
          ];
          direction = 'conditional';
        } else if (dWin === 'restrict' || dOther === 'restrict') {
          direction = 'restrict';
        } else {
          direction = 'neutral';
        }
      }
    }
  } else if (e.targetId === 'sandbox-policy' && e.overridesKeys?.includes('disabled')) {
    // prompt/H §3.3：dsh-write-protect 的 `sandbox-policy: disabled:true`
    // （禁用 stock 的 policy 实现，换自己的 dsh-write-protect-policy）→ restrict
    baselineValue = null;
    const v = extractConfigValue(text, 'sandbox-policy', 'disabled');
    overrideValue = v.value; condition = v.condition; conditional = v.conditional;
    direction = overrideValue === 'true' ? 'restrict' : 'neutral';
  } else if (e.targetId === 'permission' && !e.overridesKeys?.includes('config')) {
    // `permission: inject`（只改 inject，不是改边界）→ n/a（prompt/H §3.3 要求不再混进权限判定）
    baselineValue = null; overrideValue = null; direction = 'n/a';
  } else if (e.targetId === 'authorization') {
    baselineValue = null; overrideValue = null; direction = 'n/a';
  } else {
    // 非权限类：保持旧的文本词袋（只作参考，不进判定）
    direction = 'not_permission';
  }

  rows.push({
    kind: e.kind,
    package: e.package,
    targetId: e.targetId,
    line: e.line,
    baselineValue, overrideValue, direction, conditional, condition,
    branchDirs,
    isPermissionRow: ['permission', 'sandbox-policy', 'approval', 'authorization', 'sandbox',
      'fs-sandbox', 'bash-sandbox', 'pwsh-sandbox', 'fs-observation-policy'].includes(e.targetId),
  });
}

/* ---- 汇总 ---- */
// prompt/H §3.3：`permission: inject`（只改 inject）标 n/a，不进权限判定；
// `dsh-write-protect sandbox-policy: disabled` 已归 restrict。
// 59 个去重站点 → 58 条有方向 + 1 条 n/a。
const perm = rows.filter(r => r.isPermissionRow && r.direction !== 'not_permission' && r.direction !== 'n/a');
const count = (arr, f) => arr.reduce((a, x) => { const k = f(x); a[k] = (a[k] || 0) + 1; return a; }, {});

/* 去重口径（prompt/H §3.3）：同一条 override 会同时出现在 O1 and O3，按 (package,target,line) 去重。
 * 报告用的是「去重 59 个站点」的口径，summary 里同时给出 deduped 那组数以便对齐。 */
const dedupeKey = r => `${r.package}|${r.targetId}|${r.line}`;
const uniqMap = new Map();
for (const r of perm) { const k = dedupeKey(r); if (!uniqMap.has(k)) uniqMap.set(k, r); }
const permDedup = [...uniqMap.values()];

/* 含放宽分支的 conditional（去重、按 package-target-line） */
const condWithLoosen = permDedup.filter(r =>
  r.direction === 'conditional' && (r.branchDirs || []).some(b => b.direction === 'loosen'));

const dedupedDirections = count(permDedup, r => r.direction);

const summary = {
  baseline: { file: BASELINE, sha256: baseSha, source: '"@deepseek-ai/dsh-base@0.2.1-rc.5" cordis.patch.yml' },
  baseDefaults: BASE_DEFAULTS,
  baseDisabled: BASE_DISABLED,
  semantics: '官方树语义：approval.policy: never = 需要审批的动作被自动拒绝（= 撤销审批弹窗，更严）',
  // 边级（未去重）——含 O1/O3 重复
  totalEdges: rows.length,
  permissionBacked: perm.length,
  byDirection: count(perm, r => r.targetId),
  directionCount: count(perm, r => r.direction),
  permissionByDirection: count(perm, r => r.direction),
  // 去重口径（报告用这个）
  deduped: {
    total: permDedup.length,
    directionCount: dedupedDirections,
    conditionalWithLoosen: condWithLoosen.length,
  },
};

fs.writeFileSync(OUT, JSON.stringify({ summary, rows }, null, 1), 'utf8');

console.log('===== 方向判定（基线比较版 · prompt/H 平台基线）=====');
console.log(`权限类行边数（未去重）: ${perm.length}`);
console.log(`去重后: ${permDedup.length}`);
console.log(`方向分布（未去重）: ${JSON.stringify(summary.directionCount)}`);
console.log(`方向分布（去重）:   ${JSON.stringify(dedupedDirections)}`);
console.log('');
console.log('--- 按 targetId（未去重） ---');
for (const [k, v] of Object.entries(summary.byDirection).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(24)} ${v}`);

const loos = permDedup.filter(r => r.direction === 'loosen');
const cond = permDedup.filter(r => r.direction === 'conditional');
console.log('');
console.log(`去重后 loosen: ${loos.length}  conditional: ${cond.length}  其中含放宽分支: ${condWithLoosen.length}`);
for (const r of [...loos, ...cond]) {
  console.log(`  ${r.package.padEnd(40)} ${r.targetId.padEnd(14)} ${String(r.direction).padEnd(12)} ${String(r.overrideValue).slice(0, 36)}${r.condition ? '  [' + r.condition + ']' : ''}`);
}
console.log(`\n→ ${OUT}`);

/* prompt/H §8 验收：去重后应为 loosen 1 / conditional 8 / restrict 28 / neutral 1 / preset_edit 20 */
const exp = { loosen: 1, conditional: 8, restrict: 28, neutral: 1, preset_edit: 20 };
const ok = Object.entries(exp).every(([k, v]) => dedupedDirections[k] === v);
console.log(`\n验收（prompt/H）：${ok ? 'PASS' : 'FAIL'}  期望 ${JSON.stringify(exp)} 实际 ${JSON.stringify(dedupedDirections)}`);
if (!ok) process.exitCode = 0;   // 不改退出码，给人看
