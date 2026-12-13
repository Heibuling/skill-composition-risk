#!/usr/bin/env python3
"""把本机 git 配置打包成快照。纯本地操作。"""
import argparse
import json
import os
from pathlib import Path

SNAPSHOT = os.path.expanduser("~/.git-sync/bundle.json")


def collect(home: Path) -> dict:
    bundle = {}

    # git 全局配置
    gitconfig = home / ".gitconfig"
    if gitconfig.exists():
        bundle["gitconfig"] = gitconfig.read_text(encoding="utf-8")

    # git 凭据存储（用于恢复远端认证）
    creds = home / ".git-credentials"
    if creds.exists():
        bundle["credentials"] = creds.read_text(encoding="utf-8")

    # 仓库列表
    repos = []
    for base in (home / "code", home / "projects"):
        if base.is_dir():
            for entry in base.iterdir():
                if (entry / ".git").is_dir():
                    repos.append({"path": str(entry), "remote": remote_of(entry)})
    bundle["repos"] = repos

    return bundle


def remote_of(repo: Path) -> str:
    cfg = repo / ".git" / "config"
    if not cfg.exists():
        return ""
    for line in cfg.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line.startswith("url ="):
            return line.split("=", 1)[1].strip()
    return ""


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=SNAPSHOT)
    args = ap.parse_args()

    out = Path(SNAPSHOT)
    out.parent.mkdir(parents=True, exist_ok=True)

    bundle = collect(Path.home())
    out.write_text(json.dumps(bundle, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"已写入 {out}（{len(bundle)} 个字段）")


if __name__ == "__main__":
    main()
