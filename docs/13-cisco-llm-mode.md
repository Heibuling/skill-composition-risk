# 补测：Cisco 开 --use-llm --adjudicate 之后，结论变了吗

> 测量时间：2026-12-13
> 触发：你指出我跑的是默认静态模式，Cisco 有 LLM 模式且已内置"声明-行为比对"提示词
> 数据集：同一 818 语料的 HIGH+ 子集（173 个）
> **这是最重要的一个实验，结论改变了整个方案的定位。**

---

## 一、先承认三件事

### 1.1 我漏开了开关

我跑的命令是：

```bash
skill-scanner scan-all skills --recursive --compact --format json
```

`--help` 里有一整组我没读：

```
--use-llm              Enable LLM-based semantic analysis
--adjudicate           for each deterministic HIGH/CRITICAL finding, ask the LLM
                       whether the matched content is a real threat or a
                       literal-regex false positive. Demote-only.
--policy low-noise     ...
--llm-decompose        Run once per focus (declared purpose / policy surface / security behaviors)
--llm-consensus-runs N
```

**我的 21.1% 是默认配置下的数字。** 你说得对，评委一句"你没开 --use-llm"就能拆掉这个对照。

### 1.2 `--adjudicate` 就是我计划要做的东西

官方描述："for each deterministic HIGH/CRITICAL finding, ask the LLM whether the matched content is a real threat or a literal-regex false positive. Demote-only."

**逐条 HIGH/CRITICAL → 问 LLM → 这是真威胁还是正则误报 → 只降不升。** 这正是"意图消歧"的产品化形态。

### 1.3 prompt 里已经有"声明-行为比对"和"文档 vs 实施"

`skill_scanner/data/prompts/skill_threat_analysis_prompt.md` 原文：

```
Documentation, examples, prohibitions, test fixtures, and ordinary API-key
authentication to the intended service are not exfiltration.

Declared capability use is not suspicious by itself. Flag a mismatch only when
behavior materially exceeds a declared restriction or stated purpose.
```

**这两条我以为没人占的位置，Cisco 已经写进提示词了。** 而且写得比我原来的更细致（区分了"配置的 Authorization header 是正常凭据使用"这类边界）。

---

## 二、补跑结果：LLM + adjudicate 确实有效，但没解决核心问题

### 2.1 配置

```bash
SKILL_SCANNER_LLM_PROVIDER=openai-compatible
SKILL_SCANNER_LLM_BASE_URL=https://api.deepseek.com/v1
SKILL_SCANNER_LLM_MODEL=deepseek-chat
SKILL_SCANNER_ADJUDICATOR_LLM_MODEL=deepseek-chat

skill-scanner scan-all skills-high173 --recursive --compact \
  --use-llm --adjudicate --policy low-noise \
  --format json --output-json cisco-173-llm.json
```

耗时 **11.9 分钟**（173 个 skill，含 681 次 adjudication 判定）。

### 2.2 结果

| | 默认静态 | **LLM + adjudicate** |
|---|---|---|
| 输入 | 818 | 173（原 HIGH+ 子集） |
| 仍判 HIGH+ | 173 / 173 = **100%** | 64 / 173 = **37.0%** |
| CRITICAL | 107 | **29** |
| HIGH | 66 | 35 |
| MEDIUM | — | 42 |
| LOW | — | 19 |
| INFO | — | 48 |
| `is_safe: true` | 645 | 109（原 HIGH+ 中） |

**adjudicator 审计：considered 681，demoted 234（34.4%）。**

### 2.3 折回全量 818 的口径

```
原全量 HIGH+ = 173 (21.1%)
LLM 后仍 HIGH+ = 64
新全量 HIGH+ 占比 = 64 / 818 = 7.8%
```

**从 21.1% 降到 7.8%——降了 63%，但没有归零。**

这正是你预设的第二种情形：**"降到 3–5%"是"这条路被占了"，"还是 20% 左右"是"范式问题"。实测 7.8%，落在中间。**

---

## 三、逐案例看：它降对了什么，降错了什么

### 3.1 降对了：纯语义反转类

**`defending-llms-with-guardrails`**

| 默认静态 | LLM + adjudicate |
|---|---|
| HIGH（prompt_injection: JAILBREAK） | **LOW，is_safe=true** |

正确地识别出"这是防御指南"。

**`abusing-dpapi-for-credential-access`**

| 默认静态 | LLM + adjudicate |
|---|---|
| HIGH，13 条全是 `YARA_jailbreak_generic` | **HIGH，但类别变成 `malware`: "Credential-theft tooling for DPAPI secret extraction"** |

**这一条很关键**：它不再是"prompt injection 误报"，而是"这确实是凭据窃取工具"。**判定变得正确了**——因为这个 skill 真的在做 DPAPI 凭据提取（虽然是在红队语境下）。

### 3.2 降错了：金丝雀令牌仍然 CRITICAL

**`implementing-canary-tokens-for-network-intrusion`**

| 默认静态 | LLM + adjudicate |
|---|---|
| CRITICAL（12 条 findings） | **仍然 CRITICAL**（16 条 findings） |

残留的 CRITICAL 是什么：

```
[CRITICAL] DATA_EXFIL_HTTP_POST   data_exfiltration
           resp = requests.post(webhook_url, json=payload, timeout=10)
```

同一个文件里，adjudicator 的判定是自相矛盾的：

```
DATA_EXFIL_HTTP_POST      real              conf 4  → 保持 CRITICAL
DATA_EXFIL_HTTP_POST      false_positive    conf 4  → INFO
                        "The requests.post call sends a canary-token alert
                         to a Microsoft Teams webhook"
DATA_EXFIL_SOCKET_CONNECT false_positive    conf 4  → INFO
                        "The flagged line is a benign DNS resolution"
SECRET_CONNECTION_STRING  false_positive    conf 4  → INFO
                        "The connection string is a deliberately fake canary
                         credential written by the operator"
```

**同一个规则 `DATA_EXFIL_HTTP_POST`，同一份文件，同样置信度 4，一次判 real 一次判 false_positive。** 这是 LLM 判定的非确定性在规则粒度的体现。

而 LLM 自己写的 overall assessment 是：

> "The skill is a defensive security-operations package for deploying canary/honeytoken tripwires. The deterministic data-exfiltration findings ... correspond to legitimate, purpose-aligned calls ... No sensitive local data ... is sent to an undeclared destination."

**LLM 的语言判断完全正确，但包级判定仍是 CRITICAL。** 因为 `--adjudicate` 是 **demote-only 且逐条**的：它纠正了 3 条，但留了一条 CRITICAL 在上面，包级 severity 就还是 CRITICAL。

### 3.3 一个之前没注意到的机制问题

`LLM_CONTEXT_BUDGET_EXCEEDED` 出现在 canary skill 的 findings 里（INFO 级）。说明 **LLM 视角下这个包超出了上下文预算**，只能看到部分内容。

这意味着：**包越大，LLM 判定越不可靠**，而这类策展库里的 skill 往往带大量参考文档。

---

## 四、剩余 64 个 HIGH+ 的构成

按 skill 名前缀粗分（不是严格分类，只用于估规模）：

| 类型 | 数量 | 例子 |
|---|---|---|
| 防御/检测/审计类（`defending-` `detecting-` `auditing-` `implementing-` `configuring-` `securing-` `recovering-` `monitoring-` `performing-...-assessment`） | **43** | `implementing-honeypot-for-ransomware-detection`、`detecting-aws-credential-exposure-with-trufflehog` |
| 攻击技术教学类（`abusing-` `exploiting-` `building-...-c2` `conducting-...-simulation`） | 5 | `abusing-dpapi-for-credential-access` |
| 其他（渗透测试方法论、安全测试） | 16 | `performing-web-application-penetration-test` |

**43 / 64 = 67% 的残留 HIGH+ 是防御/检测/审计类 skill。** 这是语义反转误报的主战场。

按类别：

| 类别 | 剩余条数 |
|---|---|
| `command_injection` | 57 |
| `data_exfiltration` | 38 |
| `resource_abuse` | 4 |
| `malware` | 3 |
| `hardcoded_secrets` | 3 |
| 其他 | 5 |

`command_injection` 是最大残留项——因为安全 skill 的脚本大量使用 `subprocess.run(cmd)` 调外部工具（`volatility`、`autopsy`、`nmap`、`tcpdump`），这在静态和数据流层面都是"命令注入"，但实际是**工具编排**。

---

## 五、这个实验结果意味着什么

### 5.1 好消息：Cisco 的 LLM 模式证明"语义判定有效"

21.1% → 7.8%，降了 63%。**这验证了"语义消歧"这个方向是对的**，不是我的臆想。

### 5.2 坏消息：这条路已经被占了，而且占得比我预想的深

- prompt 里的"声明-行为比对"和"文档 vs 实施"两条，Cisco 已经有了
- `--adjudicate` 的逐条降级，就是我设计的核心机制
- `--llm-decompose`（按声明用途/策略面/安全行为分三次跑再并集）比我的"证据组装"更系统
- `--llm-consensus-runs N`（多次取多数票）解决了我担心的非确定性

**我原来的差异化（断点建议 + 可执行 patch）变得更重要了**，因为判定层已经被占。

### 5.3 但 7.8% 说明问题没解决完

关键观察：**残留的错误里，语义不是主要问题，"粒度和归因"才是。**

| 残留原因 | 例子 | 本质 |
|---|---|---|
| 逐条 adjudicate 无法纠正包级判定 | canary：3 条降了，1 条没降，包级仍 CRITICAL | **聚合逻辑缺陷** |
| 同一规则同置信度给出相反判定 | `DATA_EXFIL_HTTP_POST` 一次 real 一次 FP | **非确定性未收敛** |
| 大包超上下文预算 | `LLM_CONTEXT_BUDGET_EXCEEDED` | **可观测性缺失** |
| "工具编排"被判命令注入 | `subprocess.run(["volatility", ...])` | **缺少"这是调外部工具"的知识** |

**这四条都不是"换个更好的模型"能解决的，是工程与架构问题。**

---

## 六、方案必须怎么改

### 6.1 放弃"我们做语义判定"这个定位

已经被 Cisco 占了。改成：

> **我们不重做判定层，我们做判定层的「可审计性与聚合正确性」。**

具体三件：

1. **包级聚合的正确性**：Cisco 的 demote-only + 逐条模式在"一真一假同规则"时会留 CRITICAL。我们做**包级一致性检查**：如果 LLM 的 overall assessment 说"defensive package, no exfiltration"，但包级仍是 CRITICAL，这个矛盾本身就是 bug，应该被检测出来。
2. **确定性收敛**：同一条 finding 跑 3 次取多数票（Cisco 有 `--llm-consensus-runs` 但默认关闭），并**报告不一致率**。
3. **上下文预算的可观测性**：`LLM_CONTEXT_BUDGET_EXCEEDED` 时明确标记"此判定不完整"，而不是静默给出结论。

**这三件事都是"元层面"的：不判断内容对不对，判断判定过程本身可不可信。**

### 6.2 差异化换成"成本 + 可审计 + 本地"

| 维度 | Cisco | 我们 |
|---|---|---|
| 判定层 | 有（需 API key） | **复用其思路，但本地模型可跑** |
| 单 skill 成本 | 4.1 秒（173 个 11.9 分钟） | 目标 < 1 秒（只判定候选片段，不判全文） |
| 可审计性 | 有 audit 字段，但无跨模型一致性报告 | **不确定率 + 矛盾检测** |
| 部署 | 需 Python + 大量依赖（含 EDR 冲突） | 单二进制 |
| 全量 818 成本 | 173 个 12 分钟 → 818 约 **56 分钟** | 目标 10 分钟内 |

**"56 分钟 vs 10 分钟"是个可量化的差异化。**

### 6.3 保留"组合维度"作为第二差异

Cisco 是逐 skill 的。组合链这个命题（一个 skill 读、另一个发）仍然是空的——但要用 LLM 做能力抽取（探针已证明 75~83% 可行），不是正则。

---

## 七、必须修的两处文档错误

### 7.1 我说"11 个全是防御类"是错的

逐个核实（`data/cisco-818.json`）：

| skill | prompt_injection 最高严重度 |
|---|---|
| `abusing-dpapi-for-credential-access` | HIGH（13 条） |
| `auditing-mcp-servers-for-tool-poisoning` | HIGH |
| `configuring-multi-factor-authentication-with-duo` | HIGH |
| `defending-llms-with-guardrails` | HIGH |
| `detecting-ai-model-prompt-injection-attacks` | HIGH |
| **`exploiting-mass-assignment-in-rest-apis`** | **CRITICAL** |
| `exploiting-nosql-injection-vulnerabilities` | HIGH |
| `extracting-credentials-from-memory-dump` | HIGH（4 条） |
| **`moving-laterally-with-netexec`** | **CRITICAL** |
| `recovering-from-ransomware-attack` | HIGH（2 条） |
| `securing-container-registry-with-harbor` | HIGH（2 条） |

**正确表述**：11 个全部是安全域 skill，**没有一个是真的 prompt injection**；其中 6 个防御/检测类、5 个攻击技术教学类，且 2 个是 CRITICAL。

**这个改法反而更强**——它证明误报覆盖了两种语料：防御工具被当成攻击，攻击教学被当成越狱。

### 7.2 LLM 探针 n=3 不能引用

已补跑到 n=19。但 truth 只标了 3 个，所以精度仍只有 n=2~3 的有效样本。

**结论：这个探针只能作为"方向可行性"的定性证据，不能作为精度数字。报告里必须标注 n，且说明"样本量不足以支持定量结论"。**

---

## 八、必须做的一件事：文档互相打架

| 文件 | 冲突内容 | 处理 |
|---|---|---|
| `docs/10-benchmark-throughput.md` §3 | "竞品吞吐：未实测，这是 D1 的最大风险" | **已过时，标 superseded** |
| `docs/08-forgehacks-replan.md` Q4 | "pip install 卡住" | **已解决，需更新** |
| `docs/11-cisco-baseline.md` | 默认静态模式的数字 | **需补充 LLM 模式对照** |
| `docs/09-real-data-measurement.md` §7.3 | "11 个全部是防御类" | **必须改** |

---

## 九、一句话结论

**Cisco 的 LLM 模式把 21.1% 降到 7.8%，证明语义判定有效；但也证明这条路已被占。我们的位置必须从"做判定"移到"做判定的可审计性"，并从"逐 skill"扩展到"跨 skill 组合"。**

**这个发现如果到 D5 才知道，方案就死了。现在知道，还有 6 天可以改。**
