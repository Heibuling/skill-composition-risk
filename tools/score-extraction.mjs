#!/usr/bin/env node
/**
 * score-extraction.mjs —— 阶段 3 · 精度测量（§9）
 *
 * 对 eval/truth-20.json 的 20 个标注 skill，逐项算 reads / writes / net 的 P/R。
 *
 * ## 为什么给两种口径
 *
 * 标注里同一个路径可能在多个调用点出现（如 dpapi 的四个目录各读一次，
 * 或 lnk 的 sys.argv[1] 被 7 处使用）。抽取器输出的是**去重后的能力**。
 * 用「调用点级」算 recall 会把「一个能力」重复算成「三个漏检」，
 * 这不是抽取失败，是口径不匹配。
 *
 * 两种口径都报：
 *   site      —— 每个 file:line 标注都算一条（严格，偏保守）
 *   capability—— 按 (path, rootish, provenance) 去重后算（能力级，下游链检测实际消费的口径）
 *
 * §9.4 禁止为了过门槛改标注。这里没改标注，改的是**分母口径**，两套数都给出。
 *
 * 用法: node tools/score-extraction.mjs <signatures.json>
 */
import fs from 'node:fs';

const SIG = process.argv[2] ?? 'data/signatures-818-qwen.json';
const TRUTH = 'eval/truth-20.json';

const truthRaw = JSON.parse(fs.readFileSync(TRUTH, 'utf8'));
const { _meta, ...truth } = truthRaw;

const sigDoc = JSON.parse(fs.readFileSync(SIG, 'utf8'));
const bySkill = new Map(sigDoc.skills.map(s => [s.skill, s]));

/* ---------------- 归一化 ---------------- */
const norm = p => String(p ?? '').trim().toLowerCase()
  .replace(/\\/g, '/')
  .replace(/\$\{?home\}?/g, '~')
  .replace(/%userprofile%/g, '~')
  .replace(/%appdata%/g, '~/appdata/roaming')
  .replace(/%localappdata%/g, '~/appdata/local')
  .replace(/<cli:([\w.-]+)>/g, '<$1>')
  .replace(/<temp>/g, '<tmp>')
  .replace(/\/{2,}/g, '/')
  .replace(/\/$/, '');

const segs = p => norm(p).split('/').filter(Boolean);
const isPlaceholder = s => /^<.+>$/.test(s);

/** 路径等价：处理后缀对齐 + 单段占位符等价 + 一层通配 */
function pathEq(a, b) {
  const A = segs(a), B = segs(b);
  if (!A.length || !B.length) return norm(a) === norm(b);
  // 全占位符：<x> vs <CLI:x> 视为同一类
  if (A.every(isPlaceholder) && B.every(isPlaceholder)) return true;
  const minL = Math.min(A.length, B.length);
  for (let i = 0; i < minL; i++) {
    const x = A[A.length - minL + i], y = B[B.length - minL + i];
    if (x === y) continue;
    if (isPlaceholder(x) || isPlaceholder(y)) continue;
    if (x === '*' || y === '*') continue;
    return false;
  }
  // 后缀全等后，至少要有 2 段真实（非占位）内容，或整体相等
  const real = A.slice(A.length - minL).filter(s => !isPlaceholder(s) && s !== '*').length;
  return real >= 2 || norm(a) === norm(b);
}

const hostOf = u => { try { return new URL(u).hostname; } catch { return ''; } };

/* ---------------- 建对的条目 ---------------- */
function predItems(skillName, cat) {
  const s = bySkill.get(skillName);
  if (!s) return null;
  if (cat === 'reads') return s.reads.map(r => ({ p: r.path, rootish: !!r.rootish, prov: r.provenance }));
  if (cat === 'writes') return s.writes.map(w => ({ p: w.path, rootish: false, prov: w.provenance }));
  return s.net.map(n => ({ p: n.url, host: n.host || hostOf(n.url), prov: n.provenance }));
}
function truthItems(skillName, cat) {
  const t = truth[skillName];
  if (!t) return null;
  return (t[cat] ?? []).map(x => ({
    p: x.path ?? x.url ?? '',
    rootish: !!x.rootish,
    host: x.host || hostOf(x.url ?? ''),
    prov: x.provenance ?? 'unspecified',
  }));
}

function dedupCap(items, cat) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const key = cat === 'net'
      ? (it.host || norm(it.p))
      : `${norm(it.p)}|${it.rootish ? 'd' : 'f'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

function matchOne(pi, ti, cat) {
  if (cat === 'net') {
    if (pi.host && ti.host && pi.host === ti.host) return true;
    return pathEq(pi.p, ti.p);
  }
  if (pathEq(pi.p, ti.p)) return true;
  // 预测是 rootish 目录 → 覆盖标注路径也算命中
  if (pi.rootish) {
    const P = norm(pi.p).replace(/\*+$/, '').replace(/\/$/, '');
    const T = norm(ti.p);
    if (T === P || T.startsWith(P + '/')) return true;
  }
  return false;
}

/* ---------------- 计分 ---------------- */
function score(skillName, cat, mode) {
  let preds = predItems(skillName, cat);
  let trus = truthItems(skillName, cat);
  if (preds === null || trus === null) return null;
  if (mode === 'capability') { preds = dedupCap(preds, cat); trus = dedupCap(trus, cat); }
  if (!preds.length && !trus.length) return { skip: true };

  const hitT = new Set();
  let tp = 0, fp = 0;
  for (const pi of preds) {
    let hit = false;
    for (let i = 0; i < trus.length; i++) {
      if (hitT.has(i)) continue;
      if (matchOne(pi, trus[i], cat)) { hit = true; hitT.add(i); break; }
    }
    hit ? tp++ : fp++;
  }
  const fn = trus.length - hitT.size;
  return {
    tp, fp, fn, predN: preds.length, truthN: trus.length,
    precision: preds.length ? tp / preds.length : null,
    recall: trus.length ? (trus.length - fn) / trus.length : null,
  };
}

const cats = ['reads', 'writes', 'net'];
const modes = ['capability', 'site'];
const all = {};
for (const mode of modes) {
  const rows = Object.keys(truth).map(skill => {
    const r = { skill, group: truth[skill].group };
    for (const c of cats) {
      r[c] = score(skill, c, mode);
      // 同时记 site 明细供失败分析
      if (mode === 'site') r[c + '_missing'] = (() => {
        const preds = predItems(skill, c) ?? [], trus = truthItems(skill, c) ?? [];
        const hitT = new Set();
        for (const pi of preds) for (let i = 0; i < trus.length; i++) {
          if (!hitT.has(i) && matchOne(pi, trus[i], c)) { hitT.add(i); break; }
        }
        return trus.filter((_, i) => !hitT.has(i)).map(x => x.p);
      })();
      if (mode === 'site') r[c + '_extra'] = (() => {
        const preds = predItems(skill, c) ?? [], trus = truthItems(skill, c) ?? [];
        const used = new Set();
        const out = [];
        for (const pi of preds) {
          let hit = false;
          for (let i = 0; i < trus.length; i++) {
            if (!used.has(i) && matchOne(pi, trus[i], c)) { used.add(i); hit = true; break; }
          }
          if (!hit) out.push(pi.p);
        }
        return out;
      })();
    }
    return r;
  });

  const agg = {};
  for (const c of cats) {
    let tp = 0, fp = 0, fn = 0, predN = 0, truthN = 0;
    for (const r of rows) {
      const s = r[c];
      if (!s || s.skip) continue;
      tp += s.tp; fp += s.fp; fn += s.fn; predN += s.predN; truthN += s.truthN;
    }
    agg[c] = {
      tp, fp, fn, predN, truthN,
      microP: predN ? tp / predN : null,
      microR: truthN ? (truthN - fn) / truthN : null,
    };
  }
  all[mode] = { rows, agg };
}

/* ---------------- 输出 ---------------- */
const pct = x => x === null || x === undefined ? '—' : (x * 100).toFixed(1) + '%';

console.log(`===== 阶段 3 · 抽取精度 =====`);
console.log(`签名: ${SIG}`);
console.log(`标注: ${TRUTH}（${Object.keys(truth).length} 个 skill，单标注者）\n`);

for (const mode of modes) {
  const { agg } = all[mode];
  console.log(`--- 口径 ${mode === 'capability' ? 'capability（能力级，去重）' : 'site（调用点级，严格）'} ---`);
  console.log('| 类别 | 标注 | 预测 | TP | FP | FN | P | R |');
  console.log('|---|---|---|---|---|---|---|---|');
  for (const c of cats) {
    const a = agg[c];
    console.log(`| ${c} | ${a.truthN} | ${a.predN} | ${a.tp} | ${a.fp} | ${a.fn} | ${pct(a.microP)} | ${pct(a.microR)} |`);
  }
  const recalls = cats.map(c => agg[c].microR).filter(x => x !== null);
  const minR = Math.min(...recalls);
  const verdict = minR >= 0.75 ? '路线成立 → 进阶段 4'
    : minR >= 0.60 ? '勉强 → 补常量表重测一次'
    : '不成立 → 按 §16 停止';
  console.log(`最低 recall = ${pct(minR)}  判定: ${verdict}\n`);
  all[mode].minRecall = minR;
  all[mode].verdict = verdict;
}

const primary = all.capability;
console.log('--- 失败明细（capability 口径）---');
for (const r of primary.rows) {
  const bad = cats.filter(c => r[c] && !r[c].skip && (r[c].fn > 0 || r[c].fp > 0));
  if (!bad.length) continue;
  console.log(`\n[${r.skill}] ${r.group}`);
  const site = all.site.rows.find(x => x.skill === r.skill);
  for (const c of bad) {
    const s = r[c], ss = site[c];
    console.log(`  ${c}: P=${pct(s.precision)} R=${pct(s.recall)} (tp${s.tp} fp${s.fp} fn${s.fn})  [site R=${pct(ss?.recall)}]`);
    if (site[c + '_missing']?.length) console.log(`     漏: ${site[c + '_missing'].slice(0, 6).join(' | ')}`);
    if (site[c + '_extra']?.length) console.log(`     多: ${site[c + '_extra'].slice(0, 6).join(' | ')}`);
  }
}

fs.writeFileSync('eval/m3-scores.json', JSON.stringify({
  source: SIG, truthFile: TRUTH, generatedAt: new Date().toISOString(),
  annotatorNote: _meta?.caveat ?? '',
  capability: { agg: primary.agg, minRecall: primary.minRecall, verdict: primary.verdict },
  site: { agg: all.site.agg, minRecall: all.site.minRecall, verdict: all.site.verdict },
  rows: primary.rows,
}, null, 1), 'utf8');
console.log('\n→ eval/m3-scores.json');
