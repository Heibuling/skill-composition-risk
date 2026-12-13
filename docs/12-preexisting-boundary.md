# 赛前 / 赛中边界声明

> **比赛 12/19 开始。** 本文件用于明确区分赛前准备与赛中新写的内容，避免资格风险。
> 提交材料时，这一节必须原样包含。

---

## 时间线

| 区间 | 性质 | 说明 |
|---|---|---|
| 2026-12-13 及之前 | **赛前准备** | 探索、可行性验证、数据集采集、竞品基线 |
| 2026-12-14 ~ 12-18 | **赛前准备** | 环境搭建、探针实验、方案定型 |
| **2026-12-19 起** | **比赛期** | 正式开发、实验、报告 |

**12/13–12/18 做的任何事都是赛前，不是赛中。** 以下严格按此划分。

---

## 一、赛前已有（2026-12-19 之前）

### 1.1 代码

| 文件 | 内容 | 在原方案中的角色 | 在新方案中的角色 |
|---|---|---|---|
| `tools/skill-audit.mjs` | 28 条静态规则扫描器 | 选题 1 原型 | **降级为候选召回器**，只召回不判定 |
| `tools/cap-graph.mjs` | 能力签名抽取 + 组合链检测 | 选题 3 原型 | **归档**（实测 recall 12.1%，不可用） |
| `tools/probe-llm-extract.py` | LLM 能力抽取探针 | 无 | 赛前探针，结论用于选型 |
| `tools/fix-cisco-threats.ps1` | 修复竞品 EDR 隔离问题 | 无 | 环境脚本 |

### 1.2 数据

| 资产 | 内容 | 说明 |
|---|---|---|
| `data/raw/cyber-skills/` | 818 个真实 skill（公开仓库克隆） | **公开数据，任何人可复现** |
| `data/cisco-818.json` | Cisco 扫描器全量输出（4.46 MB） | 赛前跑出的竞品基线 |
| `data/full818-audit.json` | 我方规则引擎全量输出 | 赛前基线 |
| `data/full818-extract.json` | 能力抽取全量输出 | 赛前基线 |
| `data/probe-truth.json` | 3 个 skill 的人工标注 | 赛前探针用 |

### 1.3 关键测量（全部赛前完成）

| 结论 | 数字 | 用途 |
|---|---|---|
| 正则抽取器 recall | 12.1%（主口径，全量 818） | **否决选题 3 / 4** |
| 我方规则引擎 HIGH+ 占比 | 29.3%（240/818） | 基线 |
| **Cisco 官方 HIGH+ 占比（默认静态）** | **21.1%（173/818）** | **核心对照** |
| **Cisco 官方 HIGH+ 占比（LLM + adjudicate）** | **7.8%（64/818）** | **核心对照 · 必须同时给出** |
| Cisco 判 prompt_injection 的 skill | 11 个，全是安全域 skill（6 防御 / 5 攻击教学，2 个 CRITICAL），**无一为真 prompt injection** | **核心案例** |
| LLM 抽取探针精度 | reads R=0.75 / writes R=0.83 / net P=R=1.0 | 赛后扩展依据 |
| Cisco 全量吞吐 | 170.6 秒 / 818 skill | 可行性确认 |

### 1.4 文档

```
docs/00-decision.md             三选题对比（已作废）
docs/03-composite.md            选题 3 设计（已作废，转为局限性论据）
docs/04-privilege.md            选题 4 设计（已作废）
docs/07-supply-chain.md         选题 7 设计（归档）
docs/08-forgehacks-replan.md    赛前重排方案
docs/09-real-data-measurement.md  recall 与信号崩塌测量
docs/10-benchmark-throughput.md   吞吐实测
docs/11-cisco-baseline.md        竞品基线（核心）
docs/prompt-03/07-*.md           给 agent 的实施提示词（赛前）
```

---

## 二、赛中必须新写（2026-12-19 起）

**以下内容在赛前一行代码都没有。**

### 2.1 LLM judge pipeline（核心，占工作量 50%）

| 模块 | 内容 | 为什么必须赛中做 |
|---|---|---|
| `tools/evidence-assembly.mjs` | 上下文选择：决定每个候选片段送多少上下文给模型 | 赛前只有方向，没有实现 |
| `tools/llm-judge.py` | 结构化判定：malicious / benign_documentation / suspicious | 全部新写 |
| `tools/calibrate.py` | 置信度校准曲线 | 全部新写 |
| `tools/adversarial-check.py` | 对抗性验证（第二模型反驳） | 全部新写 |

### 2.2 实验（全新）

| 实验 | 内容 | 产出 |
|---|---|---|
| 全量 818 skill 的 LLM 判定 | 跑完，与 Cisco 对照 | 主结果表 |
| 上下文窗口消融 | 50 / 200 / 全文 三档 | 证据选择的必要性证明 |
| 有/无 adversarial check 消融 | 幻觉率对比 | AI Use 的技术深度 |
| 校准曲线 | reliability diagram | 置信度可信度 |
| 人工标注集 | 50 个 skill 的人工判定（金标准） | 精度评估依据 |

### 2.3 交付物（全新）

| 文件 | 内容 |
|---|---|
| `report/index.html` | 公开审计报告（三栏对比案例页） |
| `report/cases/*.html` | 20 个误报案例详情页 |
| `report/README.md` | 复现说明 |
| `docs/final-report.md` | 技术报告 |

### 2.4 必须重置的部分

| 项 | 说明 |
|---|---|
| `skill-audit.mjs` 的判定逻辑 | 赛前它输出 CRITICAL/HIGH/…；赛中改为只输出候选片段，判定交给 LLM |
| 报告里所有"我方 vs Cisco"数字 | 赛前的对照只能用来说明问题，赛中的数字必须重新跑 |

---

## 三、赛前原型的实际作用（诚实说明）

### 3.1 `skill-audit.mjs`

**赛前**：完整的规则引擎，输出 5 档判定，被当作"我们的方法"。

**赛中**：只保留 `findCandidates()` 一个函数，输出 `{file, line, snippet, rule_id, category}`，不做任何判定。

**为什么这样改**：赛前的判定逻辑（29.3% HIGH+）正是要被解决的问题本身。把它当方法交付会自相矛盾。

### 3.2 `cap-graph.mjs`

**赛前**：组合链检测原型，`fixtures/chain-demo` 能演示"两个 LOW 变 HIGH"。

**赛中**：**不进入交付**。它的失败（recall 12.1%）被写成报告里的一节：

> 「我们验证了静态数据流分析在本问题上的不可行性：在 818 个真实 skill 上，正则抽取器的召回率为 12.1%（3,239 次真实路径操作，抽出 392 条）。因此转向语义方法。」

**这比假装没试过更有说服力**，而且证明团队做过严谨的可行性判断。

### 3.3 `fixtures/`

保留为 LLM judge 的**回归测试**：

```
fixtures/malicious-skill  →  LLM 必须判 malicious
fixtures/benign-skill     →  LLM 必须判 benign
fixtures/chain-demo       →  归档，仅作方法论说明
```

---

## 四、赛前工作的合规依据

### 4.1 使用公开数据

`mukul975/Anthropic-Cybersecurity-Skills` 是公开 GitHub 仓库（Apache-2.0 或类似许可），`git clone` 获取，无任何非公开信息。

### 4.2 使用公开工具

`cisco-ai-skill-scanner` 是 PyPI 公开包，按官方 wheel 安装，未修改判定逻辑。

### 4.3 未使用任何比赛内部信息

赛前不知道 ForgeHacks 的具体题目（如果有保密题），全部工作基于公开的评分权重描述。

### 4.4 赛前原型的处理

按多数黑客松的通行规则（如 MLH Code of Conduct），赛前代码允许使用，但必须声明。本文件就是该声明。

**如比赛规则明确禁止任何赛前代码，则应删除 `tools/` 下全部赛前脚本，只保留数据集与测量结论（数据与事实不构成"代码提交"）。这个降级方案是可行的——因为赛中的核心（LLM judge pipeline）本来就是全新写的。**

---

## 五、一句话总结

```
赛前：把「这题值不值得做」论证清楚（数据集 + 竞品基线 + 可行性验证）
赛中：把「怎么做」全部实现（LLM pipeline + 实验 + 报告）
```

**赛前交付的是判断，赛中交付的是产物。** 这条边界清晰、可核查、且符合"预置项目可参赛但须声明"的规则。
