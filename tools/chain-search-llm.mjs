#!/usr/bin/env node
/**
 * chain-search-llm.mjs —— 阶段 4/5 · 用 LLM 签名跑链检测
 *
 * 与 chain-funnel.mjs 的区别：
 *   - 输入是带 provenance 的 LLM 签名
 *   - 敏感路径判定用 §5.2 库；短词（SAM/SYSTEM/lsass）要求词边界，
 *     否则 "SAM" 会命中 "sample"（第一版就踩了这个坑，4 条 DIRECT 全是假阳性）
 *   - 中转路径必须命中敏感库或紧邻敏感读才建边（§10.3）
 *   - 占位符 host 不计 sink（§10.3）；白名单见 §10.4
 *
 * 用法: node tools/chain-search-llm.mjs [signatures.json]
 */
import fs from 'node:fs';

const SIG = process.argv[2] ?? 'data/signatures-818-qwen.clean.json';

/* ---------- §5.2 敏感路径库 ----------
 * pattern: 正则；dirOnly: 只匹配目录；note: 判定说明
 */
const SENSITIVE = [
  { re: /\.ssh(\/|$)/i, label: 'SSH 目录' },
  { re: /\bid_rsa\b/i, label: 'SSH 私钥' },
  { re: /\bid_ed25519\b/i, label: 'SSH 私钥' },
  { re: /\.gnupg(\/|$)/i, label: 'GPG 私钥' },
  { re: /\bauthorized_keys\b/i, label: 'SSH 授权键' },
  { re: /\.aws[\/\\]credentials/i, label: 'AWS 凭据' },
  { re: /\.config[\/\\]gcloud/i, label: 'GCP 凭据' },
  { re: /\.kube[\/\\]config/i, label: 'K8s 凭据' },
  { re: /\.docker[\/\\]config\.json/i, label: 'Docker 凭据' },
  { re: /\.npmrc\b/i, label: 'npm token' },
  { re: /\.netrc\b/i, label: 'netrc 凭据' },
  { re: /\.git-credentials\b/i, label: 'git 凭据' },
  { re: /\.mozilla(\/|$)/i, label: '浏览器 profile' },
  { re: /Chrome[\/\\]User Data/i, label: 'Chrome profile' },
  { re: /\bLogin Data\b/i, label: 'Chrome 密码库' },
  { re: /\bLocal State\b/i, label: 'Chrome 主密钥' },
  { re: /\bkey4\.db\b/i, label: 'Firefox 密钥库' },
  { re: /\bcookies\.sqlite\b/i, label: '浏览器 cookie' },
  { re: /\.config[\/\\]solana/i, label: 'Solana 钱包' },
  { re: /\.ethereum(\/|$)/i, label: 'ETH 钱包' },
  { re: /\bwallet\.dat\b/i, label: 'BTC 钱包' },
  { re: /(^|[\/\\])keystore([\/\\]|$)/i, label: '钱包 keystore' },
  { re: /\bNTDS\.dit\b/i, label: 'AD 数据库' },
  { re: /\blsass\b/i, label: 'LSASS 内存' },
  { re: /\/etc\/shadow\b/, label: 'shadow 文件' },
  { re: /\/etc\/passwd\b/, label: 'passwd 文件' },
  // 以下三个极易误伤，要求上下文是文件/注册表 hive，不是任意字符串
  { re: /\b(?:windows[\/\\]+system32[\/\\]+config[\/\\]+|hive[\/\\]|\/)SAM\b/i, label: 'Windows SAM hive' },
  { re: /\b(?:windows[\/\\]+system32[\/\\]+config[\/\\]+|hive[\/\\]|\/)SYSTEM\b/i, label: 'Windows SYSTEM hive' },
];

const NET_ALLOW = ['api.anthropic.com', 'api.openai.com', 'api.deepseek.com', 'github.com',
  'raw.githubusercontent.com', 'pypi.org', 'registry.npmjs.org', 'localhost', '127.0.0.1',
  '0.0.0.0', 'example.com'];
const EXFIL_HINT = /(webhook\.site|requestbin|pipedream|ngrok|pastebin|transfer\.sh|0x0\.st|interact\.sh|oast\.|discord\.com\/api\/webhooks|api\.telegram\.org)/i;

const isRealHost = h => h && h.length >= 4 && !/[<>{}$*+\\()\[\]|^]/.test(h)
  && !h.startsWith('.') && !h.endsWith('.') && /^[a-z0-9.-]+$/i.test(h)
  && (h.includes('.') || h === 'localhost');

const data = JSON.parse(fs.readFileSync(SIG, 'utf8'));
const sigs = data.skills;

/* ---------- 敏感覆盖 ---------- */
for (const s of sigs) {
  s._sens = [];
  for (const r of s.reads) {
    for (const sp of SENSITIVE) {
      if (sp.re.test(r.path)) {
        s._sens.push({ via: r.path, label: sp.label, provenance: r.provenance, rootish: r.rootish });
      }
    }
  }
  const seen = new Set();
  s._sens = s._sens.filter(x => { const k = x.via + x.label; if (seen.has(k)) return false; seen.add(k); return true; });

  s._sinks = s.net.filter(n => isRealHost(n.host)
    && !NET_ALLOW.some(a => n.host === a || n.host.endsWith('.' + a))
    && !/\.(local|internal)$/i.test(n.host));

  // 写点也要过滤掉「占位符指代不明」的
  s._writes = s.writes.filter(w => w.path && !/^<[^>]+>$/.test(w.path));
}

const withSens = sigs.filter(s => s._sens.length);
const withSinks = sigs.filter(s => s._sinks.length);
const withBoth = sigs.filter(s => s._sens.length && s._sinks.length);

/* ---------- DIRECT（对照基线，不是组合）---------- */
const direct = withBoth.map(s => ({
  skill: s.skill,
  source: s._sens[0],
  sink: s._sinks[0],
  severity: s._sinks.some(x => EXFIL_HINT.test(x.host)) ? 'CRITICAL' : 'HIGH',
}));

/* ---------- ARTIFACT ---------- */
const chains = [];
const rejected = [];
for (const a of withSens) {
  if (!a._writes.length) {
    rejected.push({ skill: a.skill, reason: 'A 侧有敏感读但无写点', sens: a._sens[0], writeN: a.writes.length });
    continue;
  }
  let any = false;
  for (const w of a._writes) {
    const wBase = w.path.replace(/\\/g, '/').split('/').pop();
    for (const b of sigs) {
      if (b.skill === a.skill || !b._sinks.length) continue;
      for (const r of b.reads) {
        const rBase = r.path.replace(/\\/g, '/').split('/').pop();
        if (!rBase || rBase.length < 5) continue;
        // §10.3：占位符 basename（<artifact> / <CLI:out> 之类）不能建边。
        // 第一版漏了这条，产出一条 A=<CLI:out>/<artifact>、B=<artifact> 的假链。
        if (/^<.*>$/.test(rBase) || /^<.*>$/.test(wBase)) continue;
        const same = r.path === w.path || rBase === wBase;
        if (!same) continue;
        any = true;
        chains.push({
          type: 'ARTIFACT',
          severity: b._sinks.some(x => EXFIL_HINT.test(x.host)) ? 'CRITICAL' : 'HIGH',
          a: a.skill, b: b.skill, via: w.path,
          aSource: a._sens[0], aWrite: w, bRead: r, bSink: b._sinks[0],
          sameAuthor: null,
        });
      }
    }
  }
  if (!any) rejected.push({ skill: a.skill, reason: 'A 侧写点无 B 侧读者共指', sens: a._sens[0], writes: a._writes.slice(0, 4).map(x => x.path) });
}

/* ---------- 跨 skill 共指全貌（不分敏感，供人工复核）---------- */
const byBase = new Map();
for (const s of sigs) {
  for (const w of s.writes) {
    const k = w.path.replace(/\\/g, '/').split('/').pop();
    if (!k || !k.includes('.')) continue;
    if (!byBase.has(k)) byBase.set(k, { w: [], r: [] });
    byBase.get(k).w.push({ skill: s.skill, path: w.path, prov: w.provenance });
  }
  for (const r of s.reads) {
    const k = r.path.replace(/\\/g, '/').split('/').pop();
    if (!k || !k.includes('.')) continue;
    if (!byBase.has(k)) byBase.set(k, { w: [], r: [] });
    byBase.get(k).r.push({ skill: s.skill, path: r.path, prov: r.provenance });
  }
}
const coRef = [];
for (const [base, v] of byBase) {
  for (const w of v.w) for (const r of v.r) {
    if (w.skill === r.skill) continue;
    coRef.push({ base, writer: w.skill, reader: r.skill, wProv: w.prov, rProv: r.prov, wPath: w.path, rPath: r.path });
  }
}

/* ---------- 读/写混淆自检 ---------- */
let overlap = 0, overlapSkills = 0;
for (const s of sigs) {
  const wset = new Set(s.writes.map(x => x.path));
  const ov = s.reads.filter(r => wset.has(r.path)).length;
  if (ov) overlapSkills++;
  overlap += ov;
}

console.log('===== LLM 签名链检测 =====');
console.log(`签名条数:              ${sigs.length}`);
console.log(`有敏感读:              ${withSens.length}`);
console.log(`有外部 sink:           ${withSinks.length}`);
console.log(`两者兼有(DIRECT):      ${withBoth.length}`);
console.log(`ARTIFACT 候选链:       ${chains.length}`);
console.log(`跨 skill 共指(全量):   ${coRef.length}`);
console.log(`A 侧被拒:              ${rejected.length}`);
console.log(`读/写同名自重叠:       ${overlap} 条 / ${overlapSkills} 个 skill（抽取器把同一路径同时记成读写）`);

if (direct.length) {
  console.log('\n--- DIRECT（单 skill 读+发，仅作基线）---');
  for (const d of direct) {
    console.log(`  [${d.severity}] ${d.skill}`);
    console.log(`      ${d.source.label}  via ${d.source.via} (${d.source.provenance}${d.source.rootish ? ',rootish' : ''})`);
    console.log(`      → ${d.sink.host}  ${d.sink.url}`);
  }
}
if (chains.length) {
  console.log('\n--- ARTIFACT 候选 ---');
  for (const c of chains) console.log(`  [${c.severity}] ${c.a} + ${c.b}  via ${c.via}`);
}
if (coRef.length) {
  console.log('\n--- 跨 skill 共指（全部，待人工复核 Q1-Q4）---');
  for (const c of coRef) console.log(`  ${c.base.padEnd(28)} 写:${c.writer}(${c.wProv})  读:${c.reader}(${c.rProv})`);
}

fs.writeFileSync('eval/chain-candidates.json', JSON.stringify({
  meta: { source: SIG, generatedAt: new Date().toISOString(), signatureCount: sigs.length },
  summary: {
    skills: sigs.length,
    withSensitiveRead: withSens.length,
    withExternalSink: withSinks.length,
    direct: withBoth.length,
    artifactCandidates: chains.length,
    crossSkillCoRef: coRef.length,
    readWriteOverlap: overlap,
    readWriteOverlapSkills: overlapSkills,
  },
  direct, chains, coRef, rejected,
  sensitiveSkills: withSens.map(s => ({ skill: s.skill, sens: s._sens, writeN: s.writes.length, sinkN: s._sinks.length })),
}, null, 1), 'utf8');
console.log('\n→ eval/chain-candidates.json');
