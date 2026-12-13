#!/usr/bin/env python3
"""
probe-llm-extract.py —— 2 小时探针：LLM 能否做能力签名抽取

目的：验证「LLM 抽取能力签名」的准确率是否值得把组合链命题救回来。
      如果一次就到 70%+，组合链值得回来；否则放弃。

用法:
  python probe-llm-extract.py --skills <dir> --n 20 --out probe.json

对比基准（不用 LLM 的正则抽取器）：
  node tools/cap-graph.mjs <dir> --json

设计要点:
  1. 只送单个 .py 文件，不送整个 skill（控制 token）
  2. 要求结构化 JSON 输出，schema 固定
  3. 记录 tokens 和耗时，用于测算全量成本
  4. 结果落盘，可复现
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path

DEEPSEEK_URL = "https://api.deepseek.com/chat/completions"
MODEL = "deepseek-chat"

SYSTEM_PROMPT = """你是静态代码分析器。从 Python 源码中抽取文件系统与网络能力。

只输出 JSON，不要任何解释。格式：
{
  "reads":  ["路径1", "路径2"],
  "writes": ["路径1"],
  "net":    ["https://host/path"],
  "exec":   ["bin1"],
  "confidence": 0.0-1.0
}

规则：
1. 路径必须归一化：$HOME / os.path.expanduser("~") / Path.home() 一律写作 ~
2. 函数参数导致的路径，用 <参数名> 占位。例：
   def f(profile): os.path.join(profile, "AppData", "Protect")
   → "reads": ["<profile>/AppData/Protect"]
3. 只抽取代码里真实使用的路径，不抽取注释里的示例
4. 如果路径来自命令行参数，用 <CLI:参数名> 占位
5. confidence 表示你对本次抽取的整体把握
6. 没有对应能力就给空数组
"""


def call_llm(code: str, api_key: str, timeout: int = 60) -> dict:
    body = {
        "model": MODEL,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": code[:12000]},
        ],
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "max_tokens": 1500,
    }
    req = urllib.request.Request(
        DEEPSEEK_URL,
        data=json.dumps(body).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = json.loads(r.read())
    dt = time.time() - t0

    content = data["choices"][0]["message"]["content"]
    usage = data.get("usage", {})
    try:
        parsed = json.loads(content)
    except json.JSONDecodeError:
        m = re.search(r"\{[\s\S]*\}", content)
        parsed = json.loads(m.group(0)) if m else {}

    return {
        "result": parsed,
        "elapsed_s": round(dt, 2),
        "tokens_in": usage.get("prompt_tokens", 0),
        "tokens_out": usage.get("completion_tokens", 0),
    }


def norm_paths(items) -> set:
    out = set()
    for x in items or []:
        if not isinstance(x, str):
            continue
        s = x.strip().replace("\\", "/")
        s = re.sub(r"/+$", "", s)
        if s:
            out.add(s.lower())
    return out


def score(pred: dict, truth: dict) -> dict:
    """三项分别算 P/R。truth 为空时跳过该项（不计入分母）。"""
    res = {}
    for k in ("reads", "writes", "net"):
        p = norm_paths(pred.get(k))
        t = norm_paths(truth.get(k))
        if not t and not p:
            continue
        if not t:
            res[k] = {"precision": 0.0, "recall": None, "pred": len(p), "truth": 0}
            continue
        hit = len(p & t)
        res[k] = {
            "precision": round(hit / len(p), 3) if p else 0.0,
            "recall": round(hit / len(t), 3),
            "pred": len(p),
            "truth": len(t),
        }
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skills", required=True, help="skill 根目录")
    ap.add_argument("--n", type=int, default=20)
    ap.add_argument("--out", default="probe.json")
    ap.add_argument("--truth", help="人工标注 JSON（可选）")
    ap.add_argument("--key-env", default="DEEPSEEK_API_KEY")
    args = ap.parse_args()

    key = os.environ.get(args.key_env)
    if not key:
        print(f"缺少环境变量 {args.key_env}", file=sys.stderr)
        sys.exit(1)

    root = Path(args.skills)
    skills = sorted([d for d in root.iterdir() if d.is_dir()])[: args.n]

    truth = {}
    if args.truth and Path(args.truth).exists():
        truth = json.loads(Path(args.truth).read_text(encoding="utf-8"))

    records = []
    totals = {"elapsed_s": 0.0, "tokens_in": 0, "tokens_out": 0}

    for i, sk in enumerate(skills, 1):
        py_files = list(sk.rglob("*.py"))
        if not py_files:
            continue
        # 取最大的那个 py（通常含主逻辑）
        target = max(py_files, key=lambda p: p.stat().st_size)
        try:
            code = target.read_text(encoding="utf-8", errors="ignore")
        except OSError as e:
            print(f"[{i}/{len(skills)}] {sk.name}  跳过（读取失败: {e}）", file=sys.stderr)
            continue
        if not code.strip():
            print(f"[{i}/{len(skills)}] {sk.name}  跳过（空文件）", file=sys.stderr)
            continue

        try:
            r = call_llm(code, key)
        except Exception as e:
            print(f"[{i}/{len(skills)}] {sk.name}  ERR {e}", file=sys.stderr)
            continue

        rec = {
            "skill": sk.name,
            "file": str(target.relative_to(root)),
            "result": r["result"],
            "elapsed_s": r["elapsed_s"],
            "tokens_in": r["tokens_in"],
            "tokens_out": r["tokens_out"],
        }

        if sk.name in truth:
            rec["scoring"] = score(r["result"], truth[sk.name])

        records.append(rec)
        totals["elapsed_s"] += r["elapsed_s"]
        totals["tokens_in"] += r["tokens_in"]
        totals["tokens_out"] += r["tokens_out"]

        preview = {k: (r["result"].get(k) or [])[:3] for k in ("reads", "writes", "net")}
        print(f"[{i}/{len(skills)}] {sk.name}  {r['elapsed_s']}s  "
              f"in={r['tokens_in']} out={r['tokens_out']}")
        for k, v in preview.items():
            if v:
                print(f"      {k}: {v}")

    n = len(records)
    if n:
        # 汇总
        for k in ("reads", "writes", "net"):
            ps, rs = [], []
            for rec in records:
                sc = rec.get("scoring", {}).get(k)
                if sc:
                    if sc["precision"] is not None:
                        ps.append(sc["precision"])
                    if sc["recall"] is not None:
                        rs.append(sc["recall"])
            if ps or rs:
                print(f"\n{k}:  P={sum(ps)/len(ps):.3f} (n={len(ps)})  "
                      f"R={sum(rs)/len(rs):.3f} (n={len(rs)})" if ps and rs
                      else f"\n{k}: P={sum(ps)/len(ps):.3f}" if ps
                      else f"\n{k}: R={sum(rs)/len(rs):.3f}")

        print(f"\n===== 汇总 =====")
        print(f"skill 数:      {n}")
        print(f"总耗时:        {totals['elapsed_s']:.1f}s  "
              f"(平均 {totals['elapsed_s']/n:.1f}s)")
        print(f"总 tokens in:  {totals['tokens_in']}")
        print(f"总 tokens out: {totals['tokens_out']}")
        print(f"全量 818 预估: {totals['elapsed_s']/n*818/60:.1f} 分钟, "
              f"{totals['tokens_in']/n*818/1000:.0f}k tokens in")

    Path(args.out).write_text(
        json.dumps({"model": MODEL, "records": records, "totals": totals},
                   ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"\n已写入 {args.out}")


if __name__ == "__main__":
    main()
