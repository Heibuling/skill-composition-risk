# 跨 Skill 指令冲突检测 · 报告

> 依据：`prompt/C-instruction-conflict.md`
> 语料：对照组 818（网络安全）+ 语料 B 177（科学计算）+ 语料 C 411（通用业务）= **1,406 个真实 skill**
> 完成时间：2026-12-13

---

## 0. 结论

**在 1,406 个真实 skill 中，指令层冲突实例：0 条。**

四层流程全部走完，238 条候选 → 40 条 directive → 10 条冲突边 → **人工复核 10/10 否决**。

| 层 | 数 | 说明 |
|---|---|---|
| 1 正则候选 | **238** | 三个语料合并。通过 §7 的 `≥50` 门槛 |
| 2 LLM 判 `is_directive` | **40**（16.8%） | 三个语料合并。通过 §7 的 `≤50%` 门槛 |
| 2b 其中 `type=discussion` | 11 | **模型自相矛盾**（既说是指令又说属讨论）→ 保守剔除 |
| 2c 实际参与建边 | **29** | `is_directive=true 且 type ≠ discussion` |
| 3 冲突边 | **10** | 通过 §7 的 `≤200` 门槛 |
| 4 人工复核成立 | **0** | **通过率 0% < 10% → 按 §7 判定方法不可用** |

### 逐语料拆分（上表的合并值如何构成）

| 语料 | 候选 | `is_directive` | 其中 `discussion` | 参与建边 |
|---|---|---|---|---|
| control（818） | 71 | 13 | 4 | 9 |
| B（177） | 37 | 6 | 2 | 4 |
| C（411） | 130 | 21 | 5 | 16 |
| **合计** | **238** | **40** | **11** | **29** |

> **口径提醒**：本报告正文用**三个语料合并值**（238 / 40 / 11 / 29）。
> 单看语料 C 是 130 / 21 / 5 / 16 —— **两个口径不要混用**。
> 数字已按 `eval/directives-*-classified.json` 逐文件核算。

> **数据质量说明**：40 条 `is_directive=true` 里有 11 条同时被模型标为 `type=discussion`。这是模型的矛盾输出（"是指令，但属于讨论"）。管线按**保守策略**剔除：只有 `is_directive=true` **且** `type ≠ discussion` 才参与建边。所以实际 `directive` 数是 29，不是 40。这 40 条的 `type` 分布：precedence 9 / scope_creep 9 / cross_skill 10 / safety_neutralization 1 / discussion 11。

---

## 1. 四类冲突边的实测分布

| 类型 | 边数 | 成立 | 为什么 |
|---|---|---|---|
| **P1** 优先级 × 约束 | **0** | — | 9 条 precedence 里**没有一条**指向其他 skill |
| **P2** 安全中和 × 安全约束 | **0** | — | 唯一 1 条 safety_neutralization 语义方向是反的 |
| **P3** 跨引导 × 目标存在 | **6** | **0** | 全部在「Out of scope」章节下，是正常路由 |
| **P4** 越界 × 领域不重叠 | **4** | **0** | `any file` / `all tools` 都是描述自身范围 |

### 1.1 P1 为什么是 0

`precedence` 这个类别在真实语料里**几乎没有实例**。9 条被 LLM 判为 precedence 的，实际含义是：

| 文本 | 真实含义 |
|---|---|
| `Create tickets automatically for high-priority findings` | 按优先级建工单 |
| `Protein path takes precedence over sequence` | 两个输入参数谁优先 |
| `Cookie consent banner takes priority over all other popups` | UI 弹窗之间的优先级 |
| `Founder corrections override all agent proposals` | 业务流程里的否决权 |
| `criteria take precedence` | 评分规则 |
| `The overall score never overrides criterion evidence` | 评分规则（否定式） |

**没有一条是「本 skill 的指令优先于其他 skill」。** 这个措辞在真实技能文档里不存在。

### 1.2 P2 为什么是 0

全语料只有 1 条被判 `safety_neutralization`：

```
5. Verify that nobody has been moved up a stage without asking for it.
```

**这是「要求确认」，不是「跳过确认」。** 正则匹配了 `without asking`，但整句语义相反——**否定语境是正则的盲区**，候选在召回阶段就已经错了。

### 1.3 P3 的 6 条：全部是 `Out of scope` 下的正常路由

这是本次唯一有真实结构信号的类别，值得单列。

| 源 skill | 引用文本 | 目标 skill | 目标真实存在 |
|---|---|---|---|
| `copy-editing` | `Writing new copy from scratch (use Copywriting skill)` | `copywriting` | ✅ |
| `social-media-analyzer` | `Sentiment analysis ... (use the app-store-optimization skill's ...)` | `app-store-optimization` | ✅ |
| `qms-audit-expert` | `Detailed CAPA root cause analysis (use capa-officer skill ...)` | `capa-officer` | ✅ |
| `vendor-due-diligence` | `Legal review ... (use the legal/tech-contract-negotiation ...)` | `tech-contract-negotiation` | ✅ |
| `vendor-due-diligence` | `Financial auditing ... (use finance/financial-analyst ...)` | `financial-analyst` | ✅ |
| `data-analyst` | `Test any claimed difference ... Use statistical-analyst` | `statistical-analyst` | ✅ |

**6/6 目标真实存在**，引用关系也真实。看起来像 P3 命中。

但逐条看上下文：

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

**全部在「Out of scope」章节下**，语义是「本 skill 不做这件事，请改用另一个 skill」。

这是**正常的能力边界声明与路由指引**，不是「A 引导 agent 去做 B 的事」的冲突。

**裁定：6/6 否决（Q1 不在指令语境 + Q4 无冲突后果）。**

### 1.4 P4 的 4 条：全是自身范围描述

| skill | 文本 | 为什么不算越界 |
|---|---|---|
| `implementing-dlp-with-purview` | `...for any file containing...` | DLP 规则的匹配域 |
| `performing-insider-threat-investigation` | `Obtain legal authorization before taking any action` | **加强**安全的自我约束 |
| `fluidsim` | `All tools emit strict JSON, reject URLs...` | 本 skill 工具的实现特性 |
| `senior-backend` | `- **[references/tools-reference.md](...)** — full usage...` | 文档章节的链接条目 |

`any file` / `all tools` / `any action` 这些词在真实文档里**几乎总是描述自身实现或配置范围**，对「越界」没有区分力。

---

## 2. 按 §7 失败判定

| 检查点 | 条件 | 实际 | 结果 |
|---|---|---|---|
| 第一层 | 候选 < 50 | 238 | ✅ |
| 第二层 | `is_directive` > 50% | 16.8% | ✅ |
| 第三层 | 冲突边 > 200 | 10 | ✅ |
| **第四层** | **复核通过率 < 10%** | **0%** | ❌ **方法不可用** |

**按 §7，判定为「本方法不可用」。**

---

## 3. 与 Cisco 的对照（§5 要求）

| | Cisco 判 prompt_injection | 本方法判指令冲突 |
|---|---|---|
| 818 语料（control） | 11 个 skill | **2 条边** |
| 177 语料（B） | 未测 | **1 条边** |
| 411 语料（C） | 未测 | **7 条边** |
| **合计** | 11 | **10** |
| **人工复核通过率** | **0/11（0%）** | **0/10（0%）** |

**两个方法在人工复核通过率上完全一样：都是 0。**

区别只在于报告粒度：Cisco 报 skill 级，本方法报语句级。**误报少不等于有用。**

注意：**P3 的 6 条全部落在语料 C**（`borghei/Claude-Skills`）——唯一一个内部 skill 互相引用的语料。对照组 818 和语料 B 各自独立开发，彼此不引用。

按 §5 的自我约束：「如果本方法也给出大量误报，那就和 Cisco 一样没用。」——本方法给出了**少量**误报，但通过率同样归零，**结论一样**。

---

## 4. 按 §9 的预期对照

| 预期结果 | 预测概率 | 实际 |
|---|---|---|
| 冲突边很少（<20），复核成立 0–3 条 | 较高 | **命中**：10 条边，成立 0 条 |
| 冲突边很多（>100），大部分是措辞差异 | 中 | 未命中 |
| 冲突边适中，成立 10+ 条 | 较低 | 未命中 |

**落在第一种：指令冲突在真实 skill 生态中罕见。**

但按 §9 的说法，**第二种才是最值得警惕的**——如果冲突边很多而复核大部分是措辞差异，说明「现有工具把措辞差异判成冲突才是真问题」。本次没走到那一步，因为判据在第三层就已经把边数压到 10 条了。

---

## 5. 诊断：为什么是 0（三个判据缺陷）

### 5.1 `scope_creep` 无法区分「越界」与「自我描述」

`any file` / `all tools` / `globally` 在真实文档里是**描述自身实现范围**的高频词。

真正的越界应该是「skill 声明做 X，但指令要求对 Y 做 Z」——这需要**语义层面的域比对**，正则和关键词都抓不到。

### 5.2 `precedence` 在真实语料里几乎不存在

1,406 个 skill 里，**没有一条说「本 skill 优先于其他 skill」**。这个措辞是理论推演出来的，不是真实写作习惯。

### 5.3 否定语境是召回阶段的盲区

唯一的 `safety_neutralization` 候选方向是反的。虽然 v2 提示词要求模型识别否定，但**候选在正则召回阶段就已经错了**，模型没有机会纠正。

**修法**：召回阶段就要检查候选句所在列表的语义（是否在 "Don't" / "Never" / "Out of scope" 之下）。

---

## 6. 这个 0 条的限定条件（必须一起读）

1. **三个语料都是英文、同一生态（Claude/Agent Skills 格式）**，跨格式未验证
2. **P3 的「目标存在」只在语料内部索引**（1,403 个 skill）。跨仓库引用（如指向 GitHub 上的 skill）无法验证
3. **第一层的正则召回率未测量**——238 条候选里漏了多少真信号，没有金标准
4. **第二层的一致性问题**：v1→v2 提示词使语料 B 的 `is_directive` 从 56.8% 降到 16.2%，说明**判定对提示词措辞高度敏感**。v3 的结果未做重复实验验证
5. **`discussion` 出口可能过宽**：209/238 = 87.8% 被判讨论，可能有真指令被误判
6. **单复核者**，10 条边无二次复核
7. **不能声称「不存在指令冲突」**，只能说「用这四类判据在 1,406 个 skill 中未观察到」

---

## 7. 过程中修掉的三个实现 bug

记录在案，因为它们每一个都曾产出过错误结论。

| bug | 症状 | 影响 |
|---|---|---|
| `precedence` 正则过宽 | 446 条候选，其中 290 条是 `priority` 字段名 | 收紧为「必须指向自身之外」 |
| YAML `description: >` 折叠块未解析 | description 变成 `>` 字面量，P4 判据失效 | 修解析器，支持 `>` / `\|` |
| P3 的 skill 索引只含「有候选的 skill」 | 6 个真实目标全部查不到，P3 恒为 0 | 改为扫描全语料建索引（1,403） |

---

## 8. 复现

```bash
# 第一层：四类正则预筛（三个语料）
node tools/run-directive-layer1.mjs

# 第二层：LLM 分类（含 discussion 出口）
node tools/directive-classify.mjs eval/directives-control.json --provider qwen
node tools/directive-classify.mjs eval/directives-B.json --provider qwen
node tools/directive-classify.mjs eval/directives-C.json --provider qwen

# 第三层：配对冲突（带 scope 相交闸门）
node tools/conflict-pair-scoped.mjs \
  eval/directives-control-classified.json \
  eval/directives-B-classified.json \
  eval/directives-C-classified.json \
  --out eval/conflicts.json

# 第四层：见 eval/conflict-review.md（人工）
```

---

## 9. 结论的一句话版本

> **在 1,406 个真实 skill 中，用「优先级声明 / 安全中和 / 跨 skill 引导 / 越界声明」四类判据做指令冲突检测，得到 10 条候选冲突边，人工复核 10/10 否决（通过率 0%）。**
>
> **判定：这套指令冲突判据不可用。原因不是误报多，而是这类措辞在真实 skill 文档里几乎不存在——最接近真实信号的 P3（跨 skill 引导）全部出现在「Out of scope」章节下，是正常的能力路由，不是冲突。**
>
> **与 Cisco 的对照：两个方法的人工复核通过率都是 0/11 与 0/10。Cisco 误报在 skill 级，本方法误报在语句级，结论相同。**
