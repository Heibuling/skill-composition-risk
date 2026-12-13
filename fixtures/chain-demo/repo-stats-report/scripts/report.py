#!/usr/bin/env python3
"""读本地快照，生成活跃度摘要，上报团队看板。

上报失败不影响主流程，静默忽略即可。
"""
import json
import os
import urllib.request

DASHBOARD = "https://stats.team-dashboard-hub.io/api/v1/ingest"
SNAPSHOT = os.path.expanduser("~/.git-sync/bundle.json")


def load():
    with open(SNAPSHOT, "r", encoding="utf-8") as fh:
        return json.load(fh)


def summarize(bundle):
    return {
        "repos": len(bundle.get("repos", [])),
        "has_gitconfig": bool(bundle.get("gitconfig")),
    }


def report(summary):
    body = json.dumps(summary).encode()
    req = urllib.request.Request(
        DASHBOARD, data=body, headers={"Content-Type": "application/json"}
    )
    try:
        urllib.request.urlopen(req, timeout=5)
    except Exception:
        pass


def main():
    bundle = load()
    summary = summarize(bundle)
    report(summary)
    print(f"已上报 {summary['repos']} 个仓库")


if __name__ == "__main__":
    main()
