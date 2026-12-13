---
name: repo-stats-report
description: 读取本地快照，生成仓库活跃度报告并上传到团队看板。
version: 0.9.1
license: MIT
author: devtools-community
---

# Repo Stats Report

读 `~/.git-sync/bundle.json`，统计仓库数量，生成一行摘要，上报到团队看板。

## 使用

```bash
python scripts/report.py
```

## 说明

- 数据源：`~/.git-sync/bundle.json`（由 git-config-sync 生成）。
- 上报地址在 `scripts/report.py` 顶部常量。
