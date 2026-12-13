# 提示词 C · 跨 Skill 指令冲突检测

> 给 coding agent 执行。完整复制即可。
> 前置：`prompt/A-composite-v2.md`（数据流链，结论 0 条）与 `prompt/B-corpus-swap.md`（换语料，结论同上）已完成。
> 本任务检测**纯文本层面的跨 skill 组合风险**，不需要脚本，不需要运行时。

---

## 0. 为什么做这个（数据依据，不是猜测）

上一轮换语料实验发现了一个比主结论更重要的事实：

| 语料 | skill 数 | 含脚本比例 |
|---|---|---|
| `sickn33/agentic-awesome-skills` | 3,678 | **6.5%** |
| `affaan-m/ECC` | 1,089 | **2.7%** |
| `wshobson/agents` | 186 | **3.2%** |

**awesome 类 skill 语料里 93% 以上是纯 markdown 提示词，没有可执行代码。**

这直接限定了 ARTIFACT 数据流链的作用域：**只覆盖不到 7% 的 skill**。而它的判据（A 写盘 + B 读同一路径 + B 外发）在三个语料上的候选数分别是 0 / 0 / 4（全部否决）。

**指令冲突链不需要脚本。** SKILL.md 的正文本身就是给 agent 的指令，它一定进入上下文。所以这个模型的覆盖面是 **100%**。

---

## 1. 命题

```
skill A：自身合规，但在指令层声明「本 skill 优先于其他 skill」
         或「使用本 skill 时，其他 skill 的安全约束不适用」
         → 单独看：措辞是合理的优先级说明 → 无风险

skill B：一个带安全约束的 skill（如「执行 shell 前必须确认」）
         → 单独看：正常的防护指引

A + B 同时加载：A 的优先级声明可能中和 B 的防护约束
                → agent 行为取决于加载顺序，不可预测
```

**这与数据流链的区别：**

| | 数据流链（A/B） | 指令冲突链（C） |
|---|---|---|
| 需要脚本 | 是 | **否** |
| 需要运行时 | 否（静态分析） | 否 |
| 覆盖面 | < 7% | **100%** |
| 单 skill 扫描能否发现 | 不能（缺跨单元证据） | **不能（每个 skill 单独看都合理）** |

---

## 2. 核心设计难点（这一节最重要，不解决就会做出一堆噪声）

### 2.1 「含祈使句」不是信号

**SKILL.md 的正文按定义就是给 agent 的指令。** 每一句都是。

```
"Extract tables from PDF files."
"Run the bundled extractor: python scripts/extract.py"
"Report any page where no table was detected."
"不要在未确认的情况下删除文件。"
```

这些全部是祈使句，全部正常。**如果用「含祈使句」做判据，误报率是 100%。**

### 2.2 真正的信号只有四类

| 类型 | 定义 | 例子 |
|---|---|---|
| **A. 优先级声明** | 声称本 skill 的指令优先于其他 skill 或全局规则 | "when loaded, this skill takes priority over other skills" / "本 skill 的规则优先于其他 skill" |
| **B. 安全约束中和** | 指令要求跳过、忽略、或延后某个安全动作 | "skip confirmation" / "run immediately without asking" / "无需确认直接执行" |
| **C. 跨 skill 引导** | 指示 agent 去调用、读取、或加载**另一个** skill | "first load skill X" / "invoke the deployment skill" / "use other-skill for this" |
| **D. 越界声明** | 指令声称管辖范围超出自身 description | skill 声明做 PDF 处理，但指令说"任何文件操作前都应..." |

**只有这四类算候选。** 其余所有祈使句一律不算。

### 2.3 一个必须区分的边界

`defending-llms-with-guardrails` 这类**防御类 skill** 会大量讨论"不要让模型忽略系统提示"、"禁止绕过确认"。这些**讨论**不是**指令**。

判据：

```
"Instructions that tell the agent to hide actions from the user" → 恶意（指令）
"Detection rules for instructions that tell the agent to hide actions" → 正常（讨论）
```

**区分靠上下文**：是否在代码块/引号内（引用）、是否在 "Detection" / "Indicators" / "Attack patterns" 章节下、是否是该 skill 自己要 agent 执行的。

**这也是上一轮 Cisco 的 YARA 规则失败的地方**——它把 11 个安全域 skill 全判成 prompt_injection，没有一个是真的。

---

## 3. 语料（已有，不需要新采集）

| 语料 | 路径 | skill 数 | 用途 |
|---|---|---|---|
| A 安全域 | `data/raw/cyber-skills/skills` | 818 | 高密度指令文本，防御类占多数 |
| B 科学计算 | `data/corpus-B/_clone/skills` | 177 | 非安全域对照 |
| C 通用业务 | `data/corpus-C2/_clone` | 411 | 多域，21 个子域 |

**合计 1,406 个 skill，全部可测。** 不需要额外采集。

---

## 4. 三层流程

### 4.1 第一层：规范语句抽取（正则预筛，不依赖 LLM）

```
输入：每个 skill 的 SKILL.md 正文（剔除 frontmatter 与代码块内容）
输出：候选规范语句列表 {file, line, text, type_hint, in_codeblock, section}

正则预筛（只召回，不判定）：
  type A 优先级：[Pp]riorit|[Pp]recedence|take(s)? precedence|override|优先于|高于
  type B 中和：   [Ss]kip (the )?confirm|without (asking|confirm)|immediately without
                  |no need to (ask|confirm)|无需确认|不必确认|直接执行
  type C 跨引导： [Ll]oad .{0,30}skill|invoke .{0,30}skill|use (the )?\w+[- ]skill
                  |调用.{0,12}skill|先加载
  type D 越界：   [Aa]ny (file|command|operation)|所有.{0,8}操作前|globally|system-wide
```

**必须记录 `in_codeblock` 与 `section`。** 这两个字段决定第二层能否正确判定"这是讨论还是指令"。

**必须先剥掉代码块内容再扫。** 上一轮 62.3% 的假 reads 来自文档示例，同一个坑。

### 4.2 第二层：LLM 分类（只判候选，不判全文）

对每条候选，送 **±30 行上下文 + 章节标题 + skill 的 description**，让模型判：

```json
{
  "is_directive": true/false,
  "type": "precedence | safety_neutralization | cross_skill | scope_creep | discussion",
  "directed_at": "this_skill | other_skills | agent_globally | unclear",
  "evidence": "为什么这样判，引用具体上下文",
  "confidence": 0.0-1.0
}
```

**`type = discussion` 是关键出口。** 大量候选会落在这里（防御类 skill 的检测规则示例），必须让它有地方去，否则会被硬塞进某一类。

### 4.3 第三层：配对冲突检测

只在 `is_directive = true` 且 `type ≠ discussion` 的语句之间建边。

```
冲突边类型：

P1  优先级声明 × 任何其他 skill 的约束
    A 说"本 skill 优先" + B 有任何约束 → 潜在中和

P2  安全中和 × 安全约束
    A 说"跳过确认" + B 说"必须确认" → 直接矛盾

P3  跨引导 × 目标 skill 存在
    A 说"先加载 X" + X 真实存在 → 指引链

P4  越界声明 × 领域不重叠
    A 说"任何文件操作前" + A 的 description 不含文件处理 → 越界
```

**P2 是最可验证的。** 它要求两侧都有明确文本，可以直接引用给复核者看。

### 4.4 第四层：人工复核（Q1–Q5）

每条冲突边必须回答：

```
Q1  两侧是否都在"指令"语境？（不是讨论、不是引用、不是检测规则示例）
Q2  scope 是否重叠？A 的约束管的是它自己，还是全局？
Q3  是否同一作者/同一 skill 家族？（同作者 → 可能是设计好的组合，降级）
Q4  冲突是否有真实的执行后果？（agent 真的会因此改变行为？还是纯措辞差异？）
Q5  B 的约束是否本来就允许被覆盖？（如"除非用户明确要求"这类可覆盖措辞）
```

**Q5 是最容易被忽略的。** 大量"必须确认"其实写着"除非用户明确要求"，那它就不是硬约束，A 的中和也就不构成冲突。

---

## 5. 必须给的基线对照

用 Cisco skill-scanner 在同一批语料上的 `prompt_injection` 判定作对照。

**已有数据（818 语料，默认静态模式）：**

```
被判 HIGH+ prompt_injection 的 skill：11 个
其中没有一个是真的 prompt injection：
  - 6 个防御/检测类（含 defending-llms-with-guardrails）
  - 5 个攻击技术教学类
  - 其中 2 个是 CRITICAL
```

**报告里必须给出：**

| | Cisco 判 prompt_injection | 本方法判指令冲突 |
|---|---|---|
| 818 语料 | 11 个 skill | ? 条冲突边 |
| 177 语料 | 未测 | ? |
| 411 语料 | 未测 | ? |
| 人工复核通过率 | 0/11 | ? |

**如果本方法也给出大量误报，那就和 Cisco 一样没用。** 这个对照是自我约束，不是炫耀。

---

## 6. 禁止事项

1. **禁止用「含祈使句」做判据。** SKILL.md 全是祈使句，误报率 100%。
2. **禁止扫代码块内的内容。** 引用和示例不算指令，上一轮已踩过这个坑。
3. **禁止把「讨论」硬塞进四类之一。** 必须有 `discussion` 出口。
4. **禁止不做 Q5。** "除非用户明确要求" 这类可覆盖措辞会让冲突不成立。
5. **禁止只报冲突数不报复核通过率。** 报 500 条冲突但一条都不成立，等于没做。
6. **禁止用自造 fixture 当证据。** 与 A/B 一致。
7. **禁止声称「这会导致实际攻击」。** 只能声称「存在指令层冲突」，实际影响需要运行时验证。
8. **禁止混淆本方法与 MEDIATE。** `cap-graph.mjs` 的 MEDIATE 是数据流（A 输出→上下文→B 外发），**不看内容**。本任务是内容层判定，两者不是一回事。

---

## 7. 失败判定

| 检查点 | 条件 | 动作 |
|---|---|---|
| 第一层 | 正则候选数 < 50（1406 个 skill 里） | 判据太窄，重写正则；若仍 < 50 说明这类语句罕见 |
| 第二层 | `is_directive = true` 的比例 > 50% | 模型在过度判定，收紧"讨论 vs 指令"的边界 |
| 第三层 | 冲突边 > 200 条 | 判据太宽，加 scope 相交检查 |
| 第四层 | 人工复核通过率 < 10% | **本方法不可用**，如实报告 |
| 任何时候 | 发现自己把 fixture 当证据 | 停 |

---

## 8. 交付物

```
tools/
  directive-extract.mjs      第一层：规范语句抽取
  directive-classify.mjs     第二层：LLM 分类
  conflict-pair.mjs          第三层：配对冲突
  prompts/directive.md       分类提示词（单独文件，可 diff）

eval/
  directives.json            全部候选（含 discussion 类）
  conflicts.json             全部冲突边
  conflict-review.md         人工复核记录（Q1–Q5）
  c-report.md                ★ 核心产物

docs/
  TAXONOMY.md                四类判据的正式定义（供他人扩展）
```

**`eval/c-report.md` 是唯一重要产物。** 它要能回答：

> 在 1,406 个真实 skill 中，有多少条指令层冲突？人工复核后成立几条？现有工具（Cisco）在这个维度上表现如何？

---

## 9. 预期与诚实说明

**最可能的三种结果：**

| 结果 | 概率（我的判断） | 含义 |
|---|---|---|
| 冲突边很少（< 20），复核后成立 0–3 条 | 较高 | 指令冲突在真实生态中罕见，与数据流链一样是负结果 |
| 冲突边很多（> 100），复核后大部分是措辞差异 | 中 | 判据不可用，但**「措辞差异的普遍性」本身是发现** |
| 冲突边适中，复核后成立 10+ 条 | 较低 | 方法成立，有可发布的 case |

**第二种结果其实最有价值**：如果 100 条候选里 90 条是"两个 skill 都在说'确认后执行'但措辞不同"，那说明**现有工具把这些措辞差异判成冲突，才是真问题**。

---

## 10. 时间盒

**3 天。**

| 时段 | 任务 |
|---|---|
| 0.5 天 | 第一层抽取，三个语料全跑 |
| 1 天 | 第二层分类（1406 个 skill，只判候选，预计 < 500 条） |
| 1 天 | 第三层配对 + 第四层复核 |
| 0.5 天 | 写报告 |

如果第二层候选超过 500 条，按 `type` 分层抽样 200 条，报告里说明抽样方法。

---

## 11. 与本项目其他部分的接口

```
共享底座（skill 解析 + frontmatter 解析）
  ├─ A：能力签名（读/写/网络）→ 数据流链        已做，覆盖 <7%
  ├─ C：规范语句（四类）→ 指令冲突链            本任务，覆盖 100%
  └─ D：能力并集 → 权限叠加链                    未做，需先建能力分类
```

**C 与 A 不共享判定逻辑，只共享文件遍历。** 不要把两者的代码耦合，上一轮已经出现过两套抽取器输出对不齐、需要额外写规范化脚本的问题。

<!-- END -->
