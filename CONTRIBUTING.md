# 贡献指南

本项目目前是**负结果报告**：在 1,406 个真实 agent skill 上，
两类跨 skill 组合风险（数据流链、指令冲突链）均未观察到实例。

## 当前最需要的帮助

按优先级：

### 1. 第二标注者（最高优先，4 小时）

`eval/truth-20.json` 里的 20 个 skill 标注是**单人完成**的，没有一致性检验。
需要第二个人独立复核其中 5–10 个，算 Cohen's κ。

- 标注规范：[`label/PROTOCOL.md`](label/PROTOCOL.md)
- 标注工具：`cd label && python -m http.server 8765`，然后打开 `http://localhost:8765/tool.html`

### 2. 复核候选链（1–2 小时）

- [`eval/chain-review.md`](eval/chain-review.md) — 13 条数据流候选，全部否决
- [`eval/conflict-review.md`](eval/conflict-review.md) — 10 条指令冲突边，全部否决

每条都给了 `file:line` 和否决理由。**如果你认为某一条否决错了，这就是最重要的贡献。**

### 3. 补语料（视情况）

当前三个语料的写点密度是 6.7% / 10.3% / 0.9%，没有一个是「数据处理密集型」。
如果你有 ETL / 爬虫 / 日志管道类的 skill 语料，它能真正检验数据流链的方法上限。

### 4. 权限叠加模型（3–5 天）

见 README「未来工作」。需要一个能力分类体系 + 非安全域语料。

## 复现

```bash
# 1. 获取语料（commit sha 见 data/corpus-manifest.json）
git clone --depth 1 https://github.com/mukul975/Anthropic-Cybersecurity-Skills.git data/raw/cyber-skills
git clone --depth 1 --filter=blob:none --sparse \
  https://github.com/K-Dense-AI/scientific-agent-skills.git data/corpus-B/_clone
cd data/corpus-B/_clone && git sparse-checkout set skills && cd -
git clone --depth 1 --filter=blob:none --sparse \
  https://github.com/borghei/Claude-Skills.git data/corpus-C2/_clone
cd data/corpus-C2/_clone && git sparse-checkout set --no-cone '/*' && cd -

# 2. 依赖：Node >= 18；LLM 抽取需 DEEPSEEK_API_KEY 或 QWEN_TOKEN_PLAN_CN_API_KEY
# 3. 各步骤命令见各报告的「复现」节
```

### 三个语料的 commit sha

| 语料 | commit |
|---|---|
| `mukul975/Anthropic-Cybersecurity-Skills` | `87435c9b130524649ac81fbc06a886d074600ba5` |
| `K-Dense-AI/scientific-agent-skills` | `06ce43d059369d7e1d7c3dad9f9df57c120f9368` |
| `borghei/Claude-Skills` | `8af464db1719d78007b18bb60079f805ab857739` |

## 提交前

- 数字改动必须说明来源与口径
- 人工复核记录需标注复核人
- 不要修改结论的方向，只修正事实与口径

## 已知的环境坑

- **不要用 PowerShell 的 `>` 或 `Set-Content` 写 JSON / 中文 md**。它会写出 UTF-16LE BOM，
  导致 `JSON.parse` 失败。本仓库已有 3 个 JSON 因此损坏并已转码修复。
  所有 JSON 用 node `fs.writeFileSync(..., 'utf8')`，所有批量文本操作用 Python。
- PowerShell 终端显示中文乱码（如 `璺?skill`）是 GBK 解码 UTF-8 的显示问题，
  **不代表文件坏了**。用 Python `read_text(encoding='utf-8')` 确认真实情况。
