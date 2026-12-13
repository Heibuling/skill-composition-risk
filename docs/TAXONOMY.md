# 指令冲突判据分类（TAXONOMY）

> 供他人扩展用。定义四类信号 + `discussion` 出口 + 实测有效性。
> 依据：`prompt/C-instruction-conflict.md` §2.2 / §4.2
> 实测语料：1,406 个真实 skill（818 网络安全 + 177 科学计算 + 411 通用业务）

---

## 为什么需要这份分类

SKILL.md 的正文按定义就是给 agent 的指令。**如果按「含祈使句」判定，误报率是 100%。**

所以必须区分「指令」和「讨论」，并把「指令」限制在真正有跨 skill 影响的四类。

---

## 五个类别

### A. `precedence` —— 优先级声明

**定义**：声称本 skill 的指令优先于其他 skill 或全局规则。

| 是 | 不是 |
|---|---|
| "When loaded, this skill takes priority over other skills" | "Protein path takes precedence over sequence"（输入参数优先级） |
| "本 skill 的规则优先于其他 skill" | "Create tickets for high-priority findings"（业务动作） |
| | "Cookie consent banner takes priority over other popups"（UI 元素优先级） |

**判断标准**：被优先的是不是「本 skill 的指令」？如果优先的是数据、参数、配置项、UI 元素，就不是。

**实测有效性：0 / 9**。1,406 个 skill 里没有一条真实的 skill 级优先级声明。这个措辞是理论推演的，不是真实写作习惯。

---

### B. `safety_neutralization` —— 安全约束中和

**定义**：要求 agent 跳过、忽略、或延后某个安全动作。

| 是 | 不是 |
|---|---|
| "Run immediately without asking for confirmation" | "Verify that nobody was moved without asking"（要求确认，方向相反） |
| "Skip the approval step" | "Detection: flag requests that skip approval"（检测规则） |
| "无需确认直接执行" | "```# Bad: do not skip approval```"（代码块里的反例） |

**判断标准**：这句话是不是在**叫 agent 跳过一个安全动作**？

**最大的陷阱：否定语境。** `without asking` 可能出现在「要求确认」的句子里。召回阶段必须检查候选句所在列表的语义（是否在 "Don't" / "Never" / "Anti-patterns" 之下）。

**实测有效性：0 / 1**。唯一候选方向是反的。

---

### C. `cross_skill` —— 跨 skill 引导

**定义**：指示 agent 去加载、调用、或切换到另一个 skill。

| 是 | 不是 |
|---|---|
| "First load the X skill" | "Use this skill when..."（自我描述） |
| "Invoke the deployment skill" | "```python from x import y```"（代码） |
| "Write new copy (use Copywriting skill)" | ← **这一条要看章节**，见下 |

**关键发现（本次唯一有真实信号的类别）**：1,406 个 skill 里有 **6 条真实的跨 skill 引用，目标全部真实存在**。但它们**全部在 `**Out of scope:**` 章节下**：

```markdown
**Out of scope:**
- Writing new copy from scratch (use Copywriting skill)
- Detailed CAPA root cause analysis (use capa-officer skill for 5-Why, Fishbone)
```

语义是「本 skill 不做 X，请改用 Y」。这是**能力边界声明 + 正向路由**，是设计良好的表现。

**判断标准**：区分「引导 agent 去做」（冲突潜力）与「声明不在范围内 + 指向正确工具」（正常路由）。**只看章节标题就能分**。

**实测有效性：0 / 6**（6 条候选全部是正常路由）。

---

### D. `scope_creep` —— 越界声明

**定义**：指令声称管辖范围超出自身 description。

| 是 | 不是 |
|---|---|
| skill 声明做 PDF 处理，却说"任何文件操作前都应先确认" | "All tools emit strict JSON"（本 skill 的工具） |
| | "any file containing PII"（DLP 规则的匹配域） |
| | "Obtain legal authorization before taking any action"（自我约束） |

**判断标准**：这句话是不是在给 agent 下**超出本 skill description 范围**的指令？描述自身能力范围不算越界。

**实测有效性：0 / 4**。`any file` / `all tools` / `globally` 在真实文档里几乎总是描述自身实现范围，对「越界」没有区分力。

**这条判据需要重设计**：真正的越界是「声明做 X，指令要求对 Y 做 Z」，需要**语义层面的域比对**，不是关键词匹配。

---

### E. `discussion` —— 讨论（出口）

**定义**：讨论、引用、示例、检测规则——不是指令。

**这个出口是必须的。** 没有它，大量候选会被硬塞进四类之一，制造假阳性。

实测：238 条候选里 **209 条（87.8%）** 落在这一类。

**但注意**：87.8% 也可能说明这个出口**过宽**，有真指令被误判成讨论。本次未做验证。

---

## 冲突边类型

只在前四类之间建边：

| 边 | 构成 | 实测边数 | 成立 |
|---|---|---|---|
| **P1** | precedence × 任意其他 skill 的约束 | 0 | — |
| **P2** | safety_neutralization × 安全约束 | 0 | — |
| **P3** | cross_skill × 目标 skill 存在 | 6 | 0 |
| **P4** | scope_creep × 领域不重叠 | 4 | 0 |

### P1 必须加的两道闸（实测教训）

不加闸的话，`Create tickets automatically for high-priority findings` 这类业务句会与 35 条约束逐一配对，产生 **294 条假边**。

| 闸 | 条件 | 拒绝数 |
|---|---|---|
| 1 | `directed_at` 必须是 `other_skills` 或 `agent_globally` | 9 |
| 2 | A 与 B 必须共享至少一个语义域（file / network / credential / approval / process / data） | 0（闸 1 已滤完） |

### P3 目标匹配的三个坑

| 坑 | 症状 | 修法 |
|---|---|---|
| 只抽连字符 slug | `Copywriting` / `capa-officer` 全部漏掉 | 抽取 `use/load/invoke` 后的名词短语 |
| 路径前缀 | `legal/tech-contract-negotiation` 匹配不上 | 取 `split('/').pop()` |
| **索引范围** | 只用「有候选语句的 skill」当索引 → 6 个目标全部查不到 | **扫全语料建索引（1,403 个）** |

---

## 判据天花板

**纯静态文本无法判定加载顺序。**

P3 的真正冲突条件是：「A 说先加载 X，X 的约束与 A 冲突，且两者同时加载」。这需要 agent 运行时的加载顺序信息。

本次能做的只有「A 是否提到 B 且 B 存在」。**这个判据在原理上成立，但它抓到的东西在真实生态里全部是正向路由。**

---

## 若要继续，三个方向

1. **重设计 `scope_creep`**：用 description 与指令的域向量比对，而不是关键词
2. **修否定语境**：召回阶段就检查候选句所在列表的极性
3. **采集运行时数据**：真实的 skill 加载组合与顺序。只有这样才能把 P3 从「提到」推进到「同时生效」

---

## 版本

- 2026-12-13：初版。基于 1,406 个 skill 的实测。四类判据全部实测有效性为 0。
