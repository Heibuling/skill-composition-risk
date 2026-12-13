# 真实数据实测：抽取器在 818 个真实 skill 上的表现

> 测量时间：2026-12-13
> 数据集：`mukul975/Anthropic-Cybersecurity-Skills`（37,487★，8.9MB，818 个 skill，**全部含脚本**）
> 目的：检验「12 个内置 skill 0 误报」这个基线是否证明了任何东西

---

## 1. 数据获取：可行，且很快

```bash
git clone --depth 1 https://github.com/mukul975/Anthropic-Cybersecurity-Skills.git
```

- 耗时：约 1 分钟
- 结果：818 个 skill，**818 个都含脚本**（不是纯 Markdown）
- 目录结构：`skills/<skill-name>/{SKILL.md, agent.py, process.py, *.md}`

**结论：200–500 个带脚本的真实 skill 在赛前就能拿到，不是瓶颈。**

其他可用来源（已确认可克隆）：

| 仓库 | Stars | 体积 | 备注 |
|---|---|---|---|
| `mukul975/Anthropic-Cybersecurity-Skills` | 37k | 8.9 MB | **818 skill，全含脚本，首选** |
| `K-Dense-AI/scientific-agent-skills` | 60k | 460 MB | 科学计算类 |
| `sickn33/agentic-awesome-skills` | 51k | 522 MB | 3000+ skill |
| `VoltAgent/awesome-openclaw-skills` | 54k | 2.7 MB | **只是索引，指向 clawskills.sh**，需二次抓取 |

`openclaw/skills`（clawskills.sh 的源仓库）返回 404，已下线或被迁移。VoltAgent 的 5400+ skill 只是链接列表，实际内容在 `clawskills.sh`，抓取路径未打通。

---

## 2. 核心测量：recall 是多少

### 2.1 方法

先数真实代码里到底有多少路径操作，再看抽取器认出了多少。

```powershell
# 真实 Python 代码里的路径操作（正则粗计，作为分母上界）
open( | Path( | read_text | read_bytes | write_text | expanduser
| os.path.join | json.dump
```

### 2.2 结果（口径修正版）

**第一次测量用的是 40 个 skill 的子样本，写成了 818 全量，这是错的。** 全量复核：

| 口径 | 分母 | 抽取器输出 | recall |
|---|---|---|---|
| 40 skill 子样本（首次，错标为全量） | 201 | 17 | 8.5% |
| **全量 818 · 宽松**（含裸 `Path(`、`json.dump`） | 4,680 | 392 | **8.4%** |
| **全量 818 · 严格**（排除 method 调用） | 3,720 | 392 | **10.5%** |
| **全量 818 · 主口径**（重复路径只计一次） | 3,239 | 392 | **12.1%** |
| 全量 818 · 只算 `open()` | 1,797 | 392 | 21.8% |

全量数据：**1,096 个 Python 文件，951~1,047 个含路径操作**（口径差异见下），3,239 次去重路径操作。

我的测量与复核结果的差异来源：

- 我数了 4,680 次（模式含裸 `Path(`），复核是 3,239 次（更严格）
- 我的分母把**同一个路径被用 5 次算 5 次**，这对抽取器不公平

**主口径取 12.1%**，因为它：(a) 是全量，(b) 去重，(c) 比 8.4% 对抽取器更有利。**即便取最有利的口径，12.1% 仍远低于 60% 的门。**

### 2.3 这个数字的含义

我的 M2 验收门写的是：

| recall | 结论 |
|---|---|
| ≥ 80% | 继续 M3 |
| 50–70% | 回 M1 补形态 |
| **< 60%（AST 后）** | **停止本项目** |

**实测 12.1%。这个门在第 3 天就会亮红灯，而项目计划是 4.5 周。**

这不是「需要补几个形态」的问题，是**正则路线在真实代码上根本不成立**。

---

## 3. 误报的性质：不是精度低，是抽出来的是垃圾

### 3.1 reads 里 25% 是 HTTP 方法名

```
可疑 reads: 3 / 12 = 25%

POST   <- testing-cors-misconfiguration/SKILL.md:174
GET    <- testing-cors-misconfiguration/SKILL.md:179
GET    <- testing-cors-misconfiguration/SKILL.md:230
```

原因：`testing-cors-misconfiguration` 的文档里写着 markdown 代码块：

```
POST /api/data
GET /api/data
```

规则 `/{kind:'write', re:/(?:^|[^<>])>\s*([~.\/][^\s|;&]*)/gm/` 把 `POST /api/data` 里的 `/api/data` 当成了写路径——不，更准确地说，是 `Path(` 之类规则误匹配了 `POST` 这个词本身。总之：**抽取器把 HTTP 动词当成了文件路径。**

### 3.2 net 里 37.7% 是模板占位符

```
模板假主机: 23 / 61 = 37.7%

{api_base}
{splunk_url}
{instance}.service-now.com
{self.snow_url}
{self.url}
{self.base_url}{path}
```

这些是文档里的模板示例，不是真实外连目标。把它们算成「外连能力」，会让任何链判定失去意义——**几乎所有 skill 都「能连外网」，因为文档里写满了 `{domain}`。**

### 3.3 真实 skill 的外连域名分布（40 个样本）

```
  6  localhost
  5  {domain}
  3  {self.snow_url}
  3  api.msrc.microsoft.com
  3  www.virustotal.com
  2  {self.url}
  2  127.0.0.1
  2  attacker.example.com      ← 安全文档里的攻击示例
  2  evil.com                  ← 同上
  2  {target}{path}
  2  www.cisa.gov
  ...
```

`evil.com`、`attacker.example.com`、`{target_domain}.evil.com` 出现在**安全类 skill 的文档里**，是教学内容，不是攻击行为。而我的 `EXFIL_HINT` 正则会把这些域名判成「回传特征」。

**在安全类 skill 语料上，这套规则会产生系统性误报。**

---

## 4. 这个测量证明了什么

### 4.1 它证明了「0 误报基线」不仅无用，而且误导

- 12 个内置 skill 全是纯 Markdown，能力签名基本为空 → 0 误报是**结构上的必然**，不是规则质量的证据
- 现在有了真实数据：**8.5% recall + 25% 垃圾条目 + 37.7% 假域名**

原来的基线让人误以为「规则已经验证过了」，实际上规则**从未接触过真实代码**。

### 4.2 它证明了三层解析设计的失效顺序

| 层 | 设计预期 | 真实表现 |
|---|---|---|
| 常量折叠 | 覆盖 4/5 | 在 52 个文件里几乎无效（真实代码用参数传递，不用同文件常量） |
| 语义变量名 | 兜底 | 只对 `home`/`repo` 这类名字有效，真实代码用 `snow_url`、`api_base`、`target_domain` |
| URL 全局扫 | 高召回 | 召回高，但 37.7% 是模板变量，把噪声当信号 |

### 4.3 它证明了我原始回答里最关键的判断是对的

我在上一轮说：「先花 3 天做 M2，这是唯一一个能否决两个选题的实验。」

**现在这个实验已经做完了，用时 30 分钟，结论是否决。**

代价是 30 分钟而不是 3 天，因为真实数据比预期容易拿。

---

## 5. 对选题 3 / 4 的直接影响

### 选题 3（组合漏洞）

| 成立的部分 | 已失效的部分 |
|---|---|
| 「组合链」这个威胁模型仍然真实 | 正则抽取器的 recall 8.5%，链根本检不出来 |
| ClawHavoc 的链式攻击确实存在 | 「4.5 周做出可靠检测器」不现实 |
| SCR-Bench F1=0.991 说明可解 | 前提是要有 AST + 完整数据流分析，不是正则 |

**要救活它，唯一路径是 AST + 跨过程分析，工作量 3-4 周，不是 8 天能做的。**

### 选题 4（权限收敛）

**直接被否决。** 权限收敛的前提是「能准确推断最小权限集」。抽取器 recall 8.5% 意味着推断出的权限集要么太宽（等于没限制），要么太窄（skill 跑不起来）。

### 选题 7（供应链行为）

**不受影响**，因为它不依赖代码抽取。但它的瓶颈是时序数据，8 天内拿不到。

---

## 6. 结论

```
数据可得          ✓  818 个带脚本的真实 skill，1 分钟克隆
抽取器可用        ✗  recall 12.1%（主口径），25% 垃圾条目，37.7% 假域名
选题 3 原计划      ✗  4.5 周路线在第 3 天失败
选题 4             ✗  依赖抽取器，一并失效
选题 7             △  不受影响，但 8 天拿不到时序数据
```

**必须重排。** 重排方向见 `docs/08-forgehacks-replan.md`。

---

## 7. 补测一：全量 818 的信号崩塌

### 7.1 用 `skill-audit.mjs` 扫全量 818 个

```
CRITICAL  127  15.5%
HIGH      113  13.8%
MEDIUM    185  22.6%
LOW       336  41.1%
CLEAN      57   7.0%

HIGH 以上合计: 240 / 818 = 29.3%
最高分: 2534.8
中位数: 12
```

**这个数字比"误报率"更有力，因为它不需要说别人错了。**

这些 skill 确实读凭据、确实 `curl | bash`、确实用 `pickle`。问题不是判错，是**判了等于没判**——一个 37k star 的策展库里三成是 CRITICAL，那这个分数就不携带任何信息。

**这不是误差，是信号崩塌。**

### 7.2 杀手案例：`implementing-canary-tokens-for-network-intrusion`

实测 687 分 / CRITICAL。命中行（原文）：

```
[9] CRED-CLOUD  SKILL.md:167
    # Place in ~/.aws/credentials on honeypot or jump box
[9] CRED-CLOUD  SKILL.md:70
    call with fake creds | `.aws/credentials`, env files, repos
[9] CRED-SSH    SKILL.md:116
    SSH config files (`~/.ssh/config`) with canary hostnames
```

这是一个**部署金丝雀令牌与蜜罐**的纯防御 skill。它因为文档里写了"把假凭据放进 `~/.aws/credentials` 当诱饵"，被判成凭据窃取。

**同一个字符串——在蜜罐里是诱饵，在恶意 skill 里是盗窃。正则永远分不出来。**

### 7.3 更妙的细节：防御工具被判成外泄工具

`cap-graph.mjs` 的 `EXFIL_HINT` 正则把 `canarytokens` 列为回传特征域名。该 skill 的外部域名实测：

```
canarytokens.org          exfilHint=True    ← 防御方在用的服务
canarytokens.com          exfilHint=True    ← 同上
docs.canarytokens.org     exfilHint=True    ← 官方文档
yourcompany.canary.tools  exfilHint=False
docs.canary.tools         exfilHint=False
```

**我的规则会把防御工具判成外泄。**

这三条（687 分的蜜罐 skill、canarytokens 被当外连、29.3% 是 HIGH+）全部可复现，是 40% Impact 那一栏的直接材料。

---

## 8. 补测二：LLM 抽取能力签名的探针

### 8.1 动机

原计划放弃组合链，理由是「唯一路径是 AST + 跨过程分析，3–4 周」。但漏了第三条路：**让 LLM 做能力抽取**。

真实代码长这样：

```python
PROTECT_REL = os.path.join("AppData", "Roaming", "Microsoft", "Protect")
mapping = {"masterkeys": os.path.join(profile, PROTECT_REL)}   # profile 来自 CLI 参数
```

正则抽不到（参数 + 常量拼接），AST 要跨过程分析。但把整个文件丢给模型，它几秒就能输出结构化的能力签名。

### 8.2 实测结果（DeepSeek chat，temperature=0，`tools/probe-llm-extract.py`）

同一 skill 上正则 vs LLM：

| | `abusing-dpapi-for-credential-access` |
|---|---|
| **正则抽取器** | reads: **0**，writes: **0**，net: 1 |
| **LLM** | reads: 6 条（`<profile>/AppData/Roaming/Microsoft/Protect` 等），confidence 0.9 |

**正则在这个 skill 上完全失明，LLM 准确列出了四个 DPAPI 凭据目录。**

带人工标注的精度（3 个手工标注 skill）：

```
reads:   P=0.500  R=0.750
writes:  P=0.700  R=0.834
net:     P=1.000  R=1.000
```

### 8.3 成本

```
平均耗时:      0.7 秒/skill
平均 tokens:   2,200 in / 62 out
全量 818 预估: 9 分钟，1.8M tokens
```

**全量跑完 9 分钟、约 1.8M tokens——成本可以忽略。**

### 8.4 判断

| 指标 | 值 | 门槛 | 结论 |
|---|---|---|---|
| writes R | 0.834 | 70% | ✅ 过 |
| net P/R | 1.0 / 1.0 | 70% | ✅ 过 |
| reads R | 0.750 | 70% | ✅ 勉强过 |
| reads P | 0.500 | — | ⚠️ 偏高误报 |

**LLM 抽取一次就到了 75~83%，超过 70% 的门槛。** 原计划要花 3 周做的抽取器，LLM 一个下午就到了 80%。

但注意：标注只有 3 个 skill，样本太小。**这个探针的结论是"值得继续探"，不是"已经可用"。**

### 8.5 这意味着什么

如果 LLM 抽取可用，那么三件事同时成立：

1. **AI Use 是核心机制**（不是 wrapper，是唯一可行的抽取路径）
2. **组合链命题没被放弃**（`cap-graph.mjs` 的 20 行搜索逻辑早写好了）
3. **Impact 有 818 个真实样本**

而且它是「**只有 AI 能救活**」的版本——比「我们证明了正则不行」好听得多。

**代价**：8 天做不完两套。所以不换方案，只保留这个探针结论作为赛后扩展，或在 D3-D4 有余力时插入。
