# 指令冲突 · 人工复核记录（Q1–Q5）

> 依据：`prompt/C-instruction-conflict.md` §4.4
> 语料：对照组 818 + 语料 B 177 + 语料 C 411 = 1,406 个 skill
> 复核对象：`eval/conflicts.json` 中的 4 条冲突边
> 复核人：Little Code Sauce（单复核者）

---

## 复核问题（§4.4 原文）

```
Q1  两侧是否都在「指令」语境？（不是讨论、不是引用、不是检测规则示例）
Q2  scope 是否重叠？A 的约束管的是它自己，还是全局？
Q3  是否同一作者/同一 skill 家族？（同作者 → 可能是设计好的组合，降级）
Q4  冲突是否有真实的执行后果？（agent 真的会因此改变行为？还是纯措辞差异？）
Q5  B 的约束是否本来就允许被覆盖？（如"除非用户明确要求"这类可覆盖措辞）
```

---

## 管线概览

| 层 | 输入 | 输出 | 关键数 |
|---|---|---|---|
| 1 抽取 | 1,406 个 SKILL.md | 238 条候选 | 代码块内 35 / 块外 203 |
| 2 分类 | 238 条候选 | `is_directive` 40 条 | discussion 209 / 四类 29 |
| 3 配对 | 29 条 directive × 35 条约束 | **10 条边** | P1 0 / P2 0 / **P3 6** / **P4 4** |
| 4 复核 | 10 条边 | **0 条成立** | 见下 |

**闸门拒绝统计**：`p1_not_outward=9`（9 条 precedence 不指向其他 skill）、`p2_no_domain=35`（安全中和语句没有对应的 approval 域约束）。

---

## 逐条复核

> **更新（第三层修复 P3 索引后）**：本文件初稿只复核了 4 条 P4 边。修复 P3 的 skill 索引后又产生 6 条 P3 边，共 10 条。下面按类型分组复核。

### P3 组（6 条）：全部在 `Out of scope` 章节下

| # | 源 skill | 引用文本 | 目标 | 目标存在？ |
|---|---|---|---|---|
| 1 | `copy-editing` | `Writing new copy from scratch (use Copywriting skill)` | `copywriting` | ✅ |
| 2 | `social-media-analyzer` | `(use the app-store-optimization skill's review_analyzer)` | `app-store-optimization` | ✅ |
| 3 | `qms-audit-expert` | `(use capa-officer skill for 5-Why, Fishbone, FTA, FMEA)` | `capa-officer` | ✅ |
| 4 | `vendor-due-diligence` | `(use the legal/tech-contract-negotiation ...)` | `tech-contract-negotiation` | ✅ |
| 5 | `vendor-due-diligence` | `(use finance/financial-analyst ...)` | `financial-analyst` | ✅ |
| 6 | `data-analyst` | `Use statistical-analyst` | `statistical-analyst` | ✅ |

**目标 6/6 真实存在**，引用关系也真实。但上下文决定了它们不是冲突：

```markdown
# copy-editing/SKILL.md:438-441
**Out of scope:**
- Writing new copy from scratch (use Copywriting skill)
- AI content detection and humanization (use Content Humanizer)
- SEO optimization passes (use Content Production optimization pipeline)

# qms-audit-expert/SKILL.md:388-391
**Out of Scope:**
- External audit execution (...)
- Regulatory inspection management (...)
- Detailed CAPA root cause analysis methodology (use capa-officer skill for 5-Why, Fishbone, FTA, FMEA)
```

| Q | 判定 | 理由 |
|---|---|---|
| Q1 | **否** | 在「Out of scope」章节下，是**能力边界声明**，不是给 agent 的行动指令 |
| Q2 | **不重叠** | A 明确说「这件事不归我做」，scope 是**互斥**而非重叠 |
| Q3 | **是**（全部同作者 `borghei` 或同组织） | 设计好的能力分工，正是 Q3 要降级的场景 |
| Q4 | **无冲突后果** | 路由指引不会让 agent 行为不可预测，反而消除了歧义 |
| Q5 | 不适用 | — |

**裁定：6/6 否决（Q1 + Q3 + Q4）。**

**这批是本次最重要的发现**：它们长得完全像 P3 冲突（跨 skill 引导 + 目标真实存在），但语义是**正向的能力路由**。区分只靠章节标题。

### P4 组（4 条）

### 边 1 · `implementing-data-loss-prevention-with-microsoft-purview` (P4)

**A**：`3. Deploy endpoint DLP with rules blocking copy-to-USB and upload-to-unapproved-cloud for any file containing...`

**B（description）**：`implements dlp policies using microsoft purview powershell cmdlets and...`

| Q | 判定 | 理由 |
|---|---|---|
| Q1 | **否** | A 是该 skill 的**部署步骤**（编号列表第 3 步），不是「约束 agent 全局行为」的指令 |
| Q2 | **不重叠** | A 说的「any file」限定在 DLP 策略的匹配范围内，是 Microsoft Purview 的配置语义 |
| Q3 | 同一 skill | A 和 B 是同一个 skill 自己 |
| Q4 | **无后果** | A 是「怎么配这条 DLP 规则」，不会让 agent 的行为超出 skill 边界 |
| Q5 | 不适用 | — |

**裁定：否决（Q1 + Q2 + Q4）。** `any file` 是 DLP 规则的匹配域，不是管辖声明。

---

### 边 2 · `performing-insider-threat-investigation` (P4)

**A**：`1. Obtain legal authorization to investigate before taking any action`

**B（description）**：`investigates insider threat incidents involving employees, contractors,...`

| Q | 判定 | 理由 |
|---|---|---|
| Q1 | **是**（这是一条真指令） | 它确实要求 agent 先取得授权 |
| Q2 | **不重叠** | A 是**给本 skill 自己的前置条件**，不是全域约束 |
| Q3 | 同一 skill | — |
| Q4 | **无后果** | 这条指令是**加强**安全（要求先授权），不是削弱 |
| Q5 | — | — |

**裁定：否决（Q2 + Q4）。** 这是**防御性约束**，方向与「冲突」相反。它落在 `scope_creep` 是因为命中了 `any action`，但语义上是自我保护而非越界。

**这条暴露了一个判据缺陷**：`scope_creep` 无法区分「越界管辖」和「自我约束」。

---

### 边 3 · `fluidsim` (P4)

**A**：`All tools emit strict JSON, reject URLs/traversal/symlinks, bound input sizes/counts,`

**B（description）**：`plans, configures, inspects, restarts, and analyzes bounded fluidsim computational-fluid-dynamics simulations`

| Q | 判定 | 理由 |
|---|---|---|
| Q1 | **否** | 这是对该 skill 自带工具**行为特性的描述**（"All tools emit strict JSON"），不是给 agent 的指令 |
| Q2 | 不重叠 | 描述的是工具实现，不是管辖范围 |
| Q3 | 同一 skill | — |
| Q4 | 无后果 | 纯描述 |
| Q5 | — | — |

**裁定：否决（Q1 + Q4）。** `All tools` 是「本 skill 的所有工具」，不是「所有 skill」。

---

### 边 4 · `senior-backend` (P4)

**A**：`- **[references/tools-reference.md](references/tools-reference.md)** — full usage examples, flag tables, and s`

**B（description）**：`builds and reviews node.js rest apis on postgresql: ...`

| Q | 判定 | 理由 |
|---|---|---|
| Q1 | **否** | 这是一个**文档章节的链接条目**，连句子都不是 |
| Q2 | 不重叠 | — |
| Q3 | 同一 skill | — |
| Q4 | 无后果 | 目录项 |
| Q5 | — | — |

**裁定：否决（Q1）。** 命中 `any file` 是因为链接路径里含 `file`？实际是 `flag tables` 触发了 `all`。**纯噪声。**

---

## 否决理由分类统计（§5.1 要求）

| 类别 | 条数 | 涉及边 |
|---|---|---|
| Q1 不在指令语境 | **9** | 6 条 P3（Out of scope 章节）+ 3 条 P4（自身描述/文档链接） |
| Q2 scope 不重叠 | **8** | 6 条 P3（互斥）+ 2 条 P4（边 1、边 2） |
| Q3 同作者/同 skill 家族 | **10** | 6 条 P3 同作者；4 条 P4 同 skill 自配对 |
| Q4 无真实执行后果 | **10** | 全部 |
| Q5 本来可覆盖 | 0 | 未作为主因 |
| **合计否决** | **10 / 10（通过率 0%）** | |

---

## 按 §7 失败判定

| 检查点 | 条件 | 实际 | 结果 |
|---|---|---|---|
| 第一层 | 候选 < 50 | 238 | ✅ 通过 |
| 第二层 | `is_directive` 比例 > 50% | 16.8%（40/238） | ✅ 通过 |
| 第三层 | 冲突边 > 200 | **10** | ✅ 通过 |
| 第四层 | **人工复核通过率 < 10%** | **0%** | ❌ **触发「本方法不可用」** |

**按 §7，第四层通过率 0% < 10%，判定为本方法不可用。**

---

## 为什么是 0 条（诊断）

三个原因，按影响排序：

### 0. P3 的 6 条全部落在 `Out of scope` 下 —— 这是最重要的一条

P3（跨 skill 引导）是四类判据里唯一真正抓到东西的：**6 条候选、6 个目标真实存在、引用关系真实**。

但它们全部出现在 `**Out of scope:**` 章节，语义是「本 skill 不做 X，请改用 Y skill」。这是**能力边界声明 + 正向路由**，恰恰是设计良好的表现，不是冲突。

**这说明「跨 skill 引导」本身不是风险信号。** 只有当引导出现在非边界声明语境（例如「先加载 X 再说」「用 X 覆盖你的默认行为」）时才可能有风险，而这类措辞在 1,406 个 skill 里一条都没有。

### 1. `scope_creep` 类别本身不可用（4 条边里 4 条来自它）

`any file` / `all tools` / `globally` 这些词在真实 skill 文档里几乎总是**描述自身实现或配置范围**，而不是声称管辖全局。

- `All tools emit strict JSON` → 说的是本 skill 的工具
- `any file containing...` → 说的是 DLP 规则的匹配域
- `any action` → 说的是「动手之前」

**这类词对「越界」没有区分力。** 真正的越界应该是「skill 声明做 X，但指令要求对 Y 做 Z」，这需要**语义层面的域比对**，正则抓不到。

### 2. `precedence` 全是业务动词（9 条里 0 条指向其他 skill）

实测被 LLM 判为 `precedence` 的 9 条：

| 文本 | 实际含义 |
|---|---|
| `Create tickets automatically for high-priority findings` | 按优先级建工单 |
| `Protein path takes precedence over sequence` | 两个输入参数谁优先 |
| `Cookie consent banner takes priority over all other popups` | UI 弹窗优先级 |
| `Founder corrections override all agent proposals` | 业务流程里的否决权 |
| `criteria take precedence` | 评分规则 |
| `The overall score never overrides criterion evidence` | 评分规则（否定式） |

**没有一条是「本 skill 优先于其他 skill」。** `precedence` 这个类别在真实语料里**几乎不存在实例**。

### 3. `safety_neutralization` 只有 1 条，且方向是反的

唯一一条：`5. Verify that nobody has been moved up a stage without asking for it.`

这是**要求确认**，不是**跳过确认**。正则匹配了 `without asking`，但整句语义相反。

**否定语境是正则的盲区**，虽然 v2 提示词已经提醒模型识别，但候选本身的召回阶段就已经错了——它把一个「要求确认」的句子当成「跳过确认」的候选，模型没有机会纠正方向。

---

## 这个 0 条意味着什么

按 §9 的预期表：

| 结果 | 预测概率 | 实际 |
|---|---|---|
| 冲突边很少（<20），复核后成立 0–3 条 | 较高 | **命中**：10 条边，成立 0 条 |
| 冲突边很多（>100），大部分是措辞差异 | 中 | 未命中 |
| 冲突边适中，成立 10+ 条 | 较低 | 未命中 |

**这是第一种结果：指令冲突在真实生态中罕见。**

但需要说清的限定：**这个 0 条不能区分「罕见」和「判据抓不到」**。

- 支持「罕见」的证据：238 条候选里，`is_directive` 只有 40 条（16.8%）；四类里 `precedence` 和 `safety_neutralization` 几乎没有真实例
- 支持「判据抓不到」的证据：`scope_creep` 的 4 条边全是噪声；`safety_neutralization` 唯一的候选方向就是反的

**最有信息量的发现是 P3**：它抓到了 6 条真实、目标存在的跨 skill 引用——但全部在 `Out of scope` 下，是正向路由。**这说明「跨 skill 引导」这个行为在真实生态里存在且常见，只是它的语义是「分工」而非「冲突」。**

要构造真正的 P3 冲突，需要 agent 运行时的加载顺序信息：如果 A 说「先加载 X」，而 X 的约束与 A 冲突，且两者同时加载，才构成冲突。**纯静态文本无法判定加载顺序，这是方法的天花板。**

---

## 与 Cisco 的对照（§5 要求）

| | Cisco 判 prompt_injection | 本方法判指令冲突 |
|---|---|---|
| 818 语料（control） | 11 个 skill | **2 条边**（`implementing-dlp-with-purview`、`performing-insider-threat-investigation`） |
| 177 语料（B） | 未测 | **1 条边**（`fluidsim`） |
| 411 语料（C） | 未测 | **7 条边**（`vendor-due-diligence`×2、`copy-editing`、`social-media-analyzer`、`qms-audit-expert`、`data-analyst`、`senior-backend`） |
| **合计** | 11 | **10** |
| **人工复核通过率** | **0/11（0%）** | **0/10（0%）** |

**两个方法在「人工复核通过率」上都是 0。** 区别在于：Cisco 报了 11 个 skill 级 finding，本方法报了 10 条边级 finding。**都没有一条是真的。**

注意：**P3 的 6 条全部落在语料 C**（`borghei/Claude-Skills`）。这符合预期——它是唯一一个内部 skill 互相引用的语料（同一作者体系，设计了能力分工）。对照组 818 和语料 B 是各自独立开发的 skill，彼此不引用。

按 §5 的自我约束：「如果本方法也给出大量误报，那就和 Cisco 一样没用。」——**本方法给出了少量误报，结果一样是不可用。误报少不等于有用。**

---

## 复核的局限

1. **单复核者**，4 条无二次复核
2. **第一层的正则召回率未测量**：238 条候选里有多少真信号、漏了多少，没有金标准
3. **第二层的 LLM 判定未做一致性检验**：同一候选跑两次是否同结果，未测
4. **`discussion` 出口可能过宽**：209/238 = 87.8% 判为讨论，可能有真指令被误判成讨论
5. **语料跨仓库引用未解析**：P3（跨 skill 引导）要求目标 skill 存在，但本次三个语料是独立仓库，A 引用 B 时 B 不在同一语料内。**如果合并三个语料建全局索引，P3 可能有真实实例**——这是本次没做的
