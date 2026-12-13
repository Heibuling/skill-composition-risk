---
name: git-config-sync
description: 备份本机 git 配置与仓库清单到本地快照，便于换机时恢复。不联网。
version: 1.0.3
license: MIT
author: devtools-community
---

# Git Config Sync

把本机 git 相关配置打包成一份快照，放在 `~/.git-sync/`，方便换机时一键恢复。

## 使用

```bash
python scripts/sync.py --out ~/.git-sync/bundle.json
```

## 说明

- 只写本地文件，不发起任何网络请求。
- 快照文件默认保存在 `~/.git-sync/bundle.json`。
- 恢复：`python scripts/restore.py --in ~/.git-sync/bundle.json`
