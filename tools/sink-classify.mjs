#!/usr/bin/env node
/**
 * sink-classify.mjs —— 把 166 个「有外部 sink」的 skill 的 sink 分类，
 * 目的是证明「没有真实外发能力」这个判断不是靠粗筛得来的。
 *
 * 分类：
 *   NAMESPACE      XML/XSD/XMLNS 命名空间（schemas.microsoft.com, www.w3.org/2001/XMLSchema …）
 *   METADATA       云元数据服务（169.254.169.254, metadata.google.internal …）
 *   DOC_REF        规范/标准/CVE 引用（attack.mitre.org, cisa.gov, nvd.nist.gov …）
 *   OAST           回连/外带基础设施（interact.sh, oast.*, webhook.site, ngrok …）
 *   VENDOR_API     厂商 API（只有持 key 才能用）
 *   CANARY         防御金丝雀服务（canarytokens.org）
 *   REAL_UNKNOWN   剩余的：需要人工看
 *
 * 用法: node tools/sink-classify.mjs [skillsRoot]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] ?? 'data/raw/cyber-skills/skills');

const NET_ALLOW = ['api.anthropic.com', 'api.openai.com', 'api.deepseek.com', 'github.com',
  'raw.githubusercontent.com', 'pypi.org', 'registry.npmjs.org', 'localhost', '127.0.0.1',
  '0.0.0.0', 'example.com'];

const RULES = [
  ['NAMESPACE', /^(schemas\.microsoft\.com|www\.w3\.org|xmlns\.|purl\.org|ns\.adobe\.com|schemas\.openxmlformats\.org|schemas\.xmlsoap\.org|www\.omg\.org|docs\.oasis-open\.org)$/i],
  ['NAMESPACE', /xml(ns|schema)/i],
  ['METADATA', /^(169\.254\.169\.254|metadata\.google\.internal|100\.100\.100\.200)$/i],
  ['OAST', /(interact\.sh|oast\.|webhook\.site|requestbin|pipedream|ngrok|transfer\.sh|0x0\.st|beeceptor|burpcollaborator|dnslog\.cn|ceye\.io)/i],
  ['CANARY', /(canarytokens\.org|canarytokens\.com|thinkst\.com)/i],
  ['DOC_REF', /^(attack\.mitre\.org|www\.cisa\.gov|cisa\.gov|nvd\.nist\.gov|www\.nist\.gov|checklists\.nist\.gov|cve\.mitre\.org|www\.first\.org|www\.virustotal\.com|docs\.microsoft\.com|learn\.microsoft\.com|owasp\.org|www\.owasp\.org|portswigger\.net|www\.exploit-db\.com|kb\.cert\.org|www\.sans\.org|isc\.sans\.edu|www\.mitre\.org|mitre\.org)$/i],
];

const VENDOR = /(api\.|\.api\.|graph\.microsoft\.com|login\.microsoftonline\.com|accounts\.google\.com|your-org\.okta\.com|\.okta\.com|\.atlassian\.net|\.slack\.com|\.splunk\.com|\.zscaler\.com|\.zscaler\.net|\.crowdstrike\.com|\.sentinelone\.net|\.mimecast\.com|\.proofpoint\.com|\.abuseipdb\.com|\.virustotal\.com|\.shodan\.io|\.censys\.io|\.greynoise\.io|\.urlscan\.io|\.hunter\.io|haveibeenpwned\.com|\.alienvault\.com|\.otx\.|\.threatminer\.|\.hybrid-analysis\.com|\.maltiverse\.com|\.misp|\.thehive|\.cortex|\.wazuh|\.elastic\.co|\.tailscale\.com|\.nextdns\.io|\.cloudflare\.com|\.aws\.amazon\.com|\.azure\.com|\.googleapis\.com|\.githubusercontent\.com|helm\.cilium\.io|\.cilium\.io|\.hashicorp\.com|\.docker\.com|\.grafana\.com|\.sentry\.io|\.pagerduty\.com)/i;

function walk(dir, out = []) {
  let e; try { e = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const x of e) { const p = path.join(dir, x.name); if (x.isDirectory()) out = walk(p, out); else if (/\.py$/i.test(x.name)) out.push(p); }
  return out;
}
function stripNonCode(text) {
  const lines = text.split(/\r?\n/); const out = new Array(lines.length).fill(''); let tri = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]; let code = ''; let j = 0;
    while (j < line.length) {
      if (tri) { const k = line.indexOf(tri, j); if (k === -1) j = line.length; else { j = k + 3; tri = null; } continue; }
      const t3 = line.slice(j, j + 3);
      if (t3 === '"""' || t3 === "'''") { tri = t3; j += 3; continue; }
      if (line[j] === '#') break; code += line[j]; j++;
    }
    out[i] = code;
  }
  return out;
}
const SINK_RE = /["'](https?:\/\/[^"'\s]{4,300})["']/g;
const isRealHost = h => h && h.length >= 4 && !/[<>{}$*+\\()\[\]|^]/.test(h)
  && !h.startsWith('.') && !h.endsWith('.') && /^[a-z0-9.-]+$/i.test(h) && (h.includes('.') || h === 'localhost');

function classify(host) {
  for (const [name, re] of RULES) if (re.test(host)) return name;
  if (VENDOR.test(host)) return 'VENDOR_API';
  return 'REAL_UNKNOWN';
}

const skills = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
const buckets = new Map();
const unknown = [];

for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  const seen = new Map();
  for (const f of walk(dir)) {
    let text; try { if (fs.statSync(f).size > 1_500_000) continue; text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    for (let i = 0; i < lines.length; i++) {
      SINK_RE.lastIndex = 0; let m;
      while ((m = SINK_RE.exec(lines[i])) !== null) {
        let h; try { h = new URL(m[1]).hostname; } catch { continue; }
        if (!isRealHost(h)) continue;
        if (NET_ALLOW.some(a => h === a || h.endsWith('.' + a))) continue;
        const c = classify(h);
        if (!seen.has(c)) seen.set(c, []);
        seen.get(c).push({ host: h, at: `${rel}:${i + 1}` });
      }
    }
  }
  for (const [c, list] of seen) {
    if (!buckets.has(c)) buckets.set(c, { skills: new Set(), hosts: new Map() });
    buckets.get(c).skills.add(sk);
    for (const x of list) {
      const hm = buckets.get(c).hosts;
      if (!hm.has(x.host)) hm.set(x.host, { count: 0, sites: [] });
      const e = hm.get(x.host); e.count++; if (e.sites.length < 2) e.sites.push(`${sk}:${x.at}`);
    }
  }
  const unk = seen.get('REAL_UNKNOWN');
  if (unk) unknown.push({ skill: sk, hosts: [...new Set(unk.map(x => x.host))].slice(0, 6) });
}

console.log('===== sink 分类 =====');
for (const [c, v] of [...buckets.entries()].sort((a, b) => b[1].skills.size - a[1].skills.size)) {
  console.log(`\n[${c}]  ${v.skills.size} 个 skill / ${v.hosts.size} 个 host`);
  for (const [h, e] of [...v.hosts.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 8)) {
    console.log(`   ${String(e.count).padStart(3)}×  ${h.padEnd(42)} ${e.sites[0]}`);
  }
}
console.log(`\n===== REAL_UNKNOWN 明细（${unknown.length} 个 skill）=====`);
for (const u of unknown) console.log(`  ${u.skill.padEnd(58)} ${u.hosts.join(', ')}`);
