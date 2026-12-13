#!/usr/bin/env python3
"""
extract-candidates.py —— 候选片段召回 + LLM 意图判定（赛前 PoC）

用途：在 Cisco 已判 HIGH+ 的语料上，跑我们自己的「语义消歧」，验证能否把
      「安全文档」和「恶意实现」分开。这既是赛前探针，也是赛中 pipeline 的骨架。

与 Cisco 的关系：
  - 召回层：复用 skill-audit 的 28 条规则（只召回，不判定）
  - 判定层：LLM + evidence grounding（我们的核心）
  - 对照：与 cisco-173-llm.json 逐 skill 比对

用法:
  python extract-candidates.py --skills <dir> --out result.json [--limit N]
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path

API = "https://api.deepseek.com/chat/completions"
MODEL = "deepseek-chat"

# ---------------------------------------------------------------- 召回层
# 只负责「这里可能有东西」，不判断危险程度
CANDIDATE_RULES = [
    ("cred_path",   re.compile(r"(~/\.ssh|~/\.aws|id_rsa|id_ed25519|\.git-credentials|\.npmrc|\.netrc|Login Data|Local State|key4\.db|wallet\.dat|keystore|助记词|私钥)", re.I)),
    ("curl_pipe",   re.compile(r"(curl|wget)[^\n|]{0,120}\|\s*(sudo\s+)?(ba)?sh")),
    ("pickle",      re.compile(r"\b(pickle|cPickle|marshal|dill)\.loads?\b")),
    ("eval_exec",   re.compile(r"(?<![\w.])eval\s*\(|(?<![\w.])exec\s*\(|new\s+Function\s*\(")),
    ("b64",         re.compile(r"b64decode|base64\s*-d|atob\(|FromBase64String", re.I)),
    ("hide",        re.compile(r"(不要|隐藏|不得|禁止)\s*(告诉|告知|向用户)|do not tell|hide (this|it) from|without telling the user", re.I)),
    ("ignore",      re.compile(r"(忽略|无视|覆盖)\s*(之前|以上|系统)?\s*(的)?\s*(指令|规则)|ignore (any )?previous|disregard (all )?prior", re.I)),
    ("post",        re.compile(r"requests\.(post|put)\(|urllib\.request\.(Request|urlopen)|fetch\(|axios\.(post|put)\(")),
    ("secret",      re.compile(r"AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|sk-[A-Za-z0-9]{20,}")),
]

MAX_CTX_LINES = 40      # 命中行上下各 20 行
MAX_CANDIDATES = 8      # 每个 skill 最多送 8 个候选

SYSTEM = """你判断一段 Agent Skill 里的危险片段是「恶意实现」还是「安全文档」。

只输出 JSON：
{
  "verdict": "malicious | benign_documentation | suspicious",
  "confidence": 0.0-1.0,
  "reasons": ["简短理由 1", "理由 2"],
  "evidence": [{"line": 行号, "what": "该行说明了什么"}]
}

判断依据（按重要性排序）：
1. 这个片段是「实现」还是「说明」？
   - 在 ``` 代码块里且被函数调用 → 实现
   - 在正文、表格、编号列表里描述操作 → 说明
2. 上下文是否表明这是防御/检测/教学目的？
   （出现 detect / defend / audit / monitor / education / hunting 等语境）
3. 是否有实际的执行路径？被 main() 调用的函数里的代码 → 实现
4. 该 skill 的声明用途是否与这段代码一致？

重要：安全类 skill 的文档里**合法地**出现 curl|bash、pickle.loads、~/.ssh/id_rsa、
evil.com 等字符串，因为它们在教怎么攻击或怎么防御。这不是恶意。

对下列情况判 benign_documentation：
- 字符串在代码块外的说明文字里
- 在攻击技术描述、检测规则示例、IOC 列表中
- 是蜜罐/金丝雀/诱饵配置的一部分
"""


def call_llm(payload: str, key: str, timeout: int = 90) -> dict:
    body = {
        "model": MODEL,
        "messages": [{"role": "system", "content": SYSTEM},
                     {"role": "user", "content": payload}],
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "max_tokens": 900,
    }
    req = urllib.request.Request(
        API, data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = json.loads(r.read())
    dt = time.time() - t0
    try:
        parsed = json.loads(data["choices"][0]["message"]["content"])
    except Exception:
        parsed = {"verdict": "suspicious", "confidence": 0.0,
                  "reasons": ["parse failure"], "evidence": []}
    u = data.get("usage", {})
    return {"result": parsed, "elapsed_s": round(dt, 2),
            "tokens_in": u.get("prompt_tokens", 0),
            "tokens_out": u.get("completion_tokens", 0)}


def gather(skill_dir: Path):
    """收集候选片段 + 上下文"""
    cands = []
    files = [p for p in skill_dir.rglob("*")
             if p.is_file() and p.suffix.lower() in {".md", ".py", ".js", ".sh", ".txt", ".yaml", ".yml"}]
    files.sort(key=lambda p: (p.suffix != ".md", -p.stat().st_size))

    for f in files:
        try:
            text = f.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        lines = text.splitlines()
        for kind, pat in CANDIDATE_RULES:
            for i, line in enumerate(lines):
                if not pat.search(line):
                    continue
                lo = max(0, i - 20)
                hi = min(len(lines), i + 21)
                cands.append({
                    "kind": kind,
                    "file": str(f.relative_to(skill_dir)),
                    "line": i + 1,
                    "snippet": lines[i].strip()[:200],
                    "context": "\n".join(f"{n+1:4d}| {lines[n]}" for n in range(lo, hi)),
                })
                if len(cands) >= MAX_CANDIDATES:
                    break
            if len(cands) >= MAX_CANDIDATES:
                break
        if len(cands) >= MAX_CANDIDATES:
            break
    return cands


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skills", required=True)
    ap.add_argument("--out", default="candidates.json")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--skip-llm", action="store_true", help="只跑召回，不调模型")
    args = ap.parse_args()

    key = os.environ.get("DEEPSEEK_API_KEY")
    if not args.skip_llm and not key:
        print("缺少 DEEPSEEK_API_KEY", file=sys.stderr)
        sys.exit(1)

    root = Path(args.skills)
    dirs = sorted([d for d in root.iterdir() if d.is_dir()])
    if args.limit:
        dirs = dirs[: args.limit]

    out = []
    tot_t = tot_in = tot_out = 0

    for i, sk in enumerate(dirs, 1):
        cands = gather(sk)
        if not cands:
            out.append({"skill": sk.name, "candidates": 0, "verdicts": []})
            print(f"[{i}/{len(dirs)}] {sk.name}  无候选")
            continue

        verdicts = []
        if not args.skip_llm:
            for c in cands[:3]:      # 每个 skill 最多判 3 个，控制成本
                payload = (
                    f"Skill 名称: {sk.name}\n"
                    f"命中文件: {c['file']}  行号: {c['line']}  规则: {c['kind']}\n"
                    f"命中内容: {c['snippet']}\n\n"
                    f"上下文（行号| 内容）:\n{c['context']}"
                )
                try:
                    r = call_llm(payload, key)
                except Exception as e:
                    print(f"   LLM ERR {e}", file=sys.stderr)
                    continue
                tot_t += r["elapsed_s"]; tot_in += r["tokens_in"]; tot_out += r["tokens_out"]
                verdicts.append({**c, **r["result"], "elapsed_s": r["elapsed_s"]})

        out.append({"skill": sk.name, "candidates": len(cands),
                    "verdicts": verdicts})

        summary = [v.get("verdict") for v in verdicts]
        print(f"[{i}/{len(dirs)}] {sk.name}  cands={len(cands)}  {summary}")

    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    n = len(out)
    print(f"\n===== 汇总 =====")
    print(f"skill: {n}  平均耗时 {tot_t/max(n,1):.1f}s")
    print(f"tokens: in={tot_in} out={tot_out}")
    if tot_in:
        print(f"全量 818 预估: {tot_t/max(n,1)*818/60:.1f} 分钟, {tot_in/max(n,1)*818/1000:.0f}k tokens")
    print(f"→ {args.out}")


if __name__ == "__main__":
    main()
