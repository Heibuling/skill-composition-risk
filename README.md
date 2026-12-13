# ai-sec-project

**跨 skill 组合链检测**：找出「单独看都合规、组合起来构成数据外泄链」的 agent skill 组合。

```
skill A：能读敏感文件，但没有网络能力        → 单独分析 LOW
skill B：有网络能力，但只读自己的输入        → 单独分析 LOW
A + B：A 读敏感文件落到共享位置，B 读该位置外发 → 完整外泄链
```

任何以单个 skill 目录为分析单元的扫描器都得不出这个结论，因为证据分布在两个分析单元里。

---

## 一句话

在 **1,406 个真实 agent skill**（818 网络安全 + 177 科学计算 + 411 通用业务）上，
我们测了两类「跨 skill 组合风险」，**结论是全部为 0 实例**。

| 威胁模型 | 判据 | 结果 | 为什么是 0 |
|---|---|---|---|
| 数据流链 | A 写文件 → B 读同一路径 → B 外发 | **0 条** | 写点密度 0.9%–10.3%，外发密度 0.17–0.92，两特征同时出现的搜索空间不足 |
| 指令冲突链 | 优先级声明 / 安全中和 / 跨 skill 引导 / 越界声明 | **0 条** | 这类措辞在真实 skill 文档里几乎不存在 |
| 权限叠加 | 能力并集覆盖攻击链 | **未测** | 见「未来工作」 |

**这不是工具失败，是负结果。** 两个模型的判据都缺少结构基础，
而不是「没找到」。

完整否决记录：[`eval/chain-review.md`](eval/chain-review.md)、
[`eval/conflict-review.md`](eval/conflict-review.md)、[`eval/candidates-C.json`](eval/candidates-C.json)。

---

## 换语料验证（B-corpus-swap）

为排除「94% 同作者」这个混淆因素，在另外两个多作者语料上重跑了第一层扫描：

| 语料 | skill 数 | 作者集中度 | 含脚本 | N_after_filter |
|---|---|---|---|---|
| 对照组 cyber-skills | 818 | **94.1%**（mahipal） | 99.9% | 0 |
| B scientific-agent-skills | 177 | 7.4% | 68.9% | 0 |
| C Claude-Skills | 411 | 24.3% | 93.7% | 0 |

**判决：三个语料全部为 0 —— 路径共指这条判据缺乏结构基础。**

依据不是「找到 0 条」，而是写点密度：三个语料分别是 **6.7% / 10.3% / 0.9%**。ARTIFACT 链要求同一对 skill 同时具备「写盘」与「外发」两个低频特征，搜索空间不足以支撑该判据。

> **修正记录**：初版曾报告语料 C 有 4 条候选。那 4 条全部是扫描器 bug 的产物——写点正则 `json\.dump` 前缀匹配了 `json\.dumps`（序列化成字符串，不写文件），把 `configs = {"package.json": json.dumps(...)}` 这类 dict 字面量误判成写 `package.json`。修正为 `json\.dump(?!s)` 后候选全部消失。

完整报告：[`eval/corpus-swap.md`](eval/corpus-swap.md)

---

## 换威胁模型：指令冲突检测（C-instruction-conflict）

数据流链只覆盖含脚本的 skill（**不到 7%**）。指令冲突不需要脚本 —— SKILL.md 的正文本身就是给 agent 的指令，覆盖面 **100%**。

在同样三个语料（**1,406 个 skill**）上跑四层流程：

| 层 | 数 | §7 门槛 |
|---|---|---|
| 1 正则候选（四类信号） | **238** | ≥50 ✅ |
| 2 LLM 判 `is_directive` | **40**（16.8%） | ≤50% ✅ |
| 3 配对冲突边 | **10** | ≤200 ✅ |
| 4 人工复核成立 | **0** | ≥10% ❌ **触发不可用** |

| 冲突类型 | 边数 | 成立 | 为什么 |
|---|---|---|---|
| P1 优先级 × 约束 | 0 | — | 9 条 precedence **没有一条**指向其他 skill |
| P2 安全中和 × 约束 | 0 | — | 唯一 1 条语义方向是反的（`without asking` 出现在「要求确认」句里） |
| P3 跨引导 × 目标存在 | **6** | 0 | 目标 6/6 真实存在，但**全部在 `Out of scope` 章节下**，是正常路由 |
| P4 越界 × 领域不重叠 | 4 | 0 | `any file` / `all tools` 都是描述自身范围 |

**判决：这套指令冲突判据不可用。**

最有信息量的发现是 **P3**：它真实抓到了 6 条跨 skill 引用，目标全部存在 —— 但语义全是「本 skill 不做 X，请改用 Y」。**跨 skill 引导在真实生态里是「分工」，不是「冲突」。**

与 Cisco 对照：**Cisco 0/11，本方法 0/10。两个方法的人工复核通过率都是 0。**

完整报告：[`eval/c-report.md`](eval/c-report.md) · 判据定义：[`docs/TAXONOMY.md`](docs/TAXONOMY.md)

---

## 结论（先说结果）

在 **818 个真实公开 skill** 上跑完整流程：

| 指标 | 结果 |
|---|---|
| ARTIFACT 组合链 | **0 条** |
| 跨 skill 共指候选 | 11 条，**人工复核全部否决** |
| DIRECT（单 skill 读+发，对照） | 2 条，**均为抽取幻觉** |
| LLM 抽取 recall（reads） | **60.0%**（能力级）/ **54.0%**（调用点级） |
| **§8.6 常量表重测** | **capability 仍 60.0%，site 掉到 48.0%** |
| LLM 抽取幻觉率 | **8.2%**（可核验条目中） |
| 正则抽取 recall | **12.1%**（已知基线，复现一致） |

**这是一个负结果，而且文档给出的兜底手段（§8.6 常量表）也已证伪。** 负结果也是结果，前提是把候选和否决理由一起发布 —— 见 [`eval/chain-review.md`](eval/chain-review.md)。

---

## 为什么可信（以及为什么不够）

### 可信的部分

1. **两套独立抽取都得到 0 条链**：正则口径（3,239 次路径操作）与 LLM 口径（818 条签名）
2. **11 条候选逐条回源码复核**，每条都给了 `file:line`，否决理由全部落在 Q3（路径对不上）或 Q4（发的东西不含读的东西）
3. **幻觉率是实测的**，不是估计的：把每条签名的路径剥离占位符后回源码查，62/756 = 8.2% 找不到
4. **正则抽取的失效模式是量化的**：310 条 reads 里 193 条（62.3%）来自 `.md` 文档示例，82 条 writes 里 63 条来自 `.md`

### 不够的部分（必须一起读）

1. **818 个 skill 全部来自单一仓库、全英文、全网络安全领域**
2. **94.1% 由同一作者提交**（`mahipal` 770 个）—— 「0 条链」很可能反映的是单人写作风格的一致性
3. **recall 60% 意味着有 40% 的漏检可能**
4. **标注只有 20 个 skill，单标注者，无二次复核**
5. **`fixtures/chain-demo` 是自造样本**，只作回归测试，不作为证据

完整清单：[`docs/LIMITATIONS.md`](docs/LIMITATIONS.md)

---

## 复现

```bash
# 依赖：Node >= 18；导出 DEEPSEEK_API_KEY 或 QWEN_TOKEN_PLAN_CN_API_KEY

# 1. 基线（期望：392 条 reads+writes，约 8 秒）
node tools/stage0-baseline.mjs

# 2. 回归测试（期望：2 个 LOW + 1 条 HIGH ARTIFACT）
node tools/cap-graph.mjs fixtures/chain-demo

# 3. 分层抽样（确定性，五层各 4 个）
node tools/sample-truth-20.mjs

# 4. LLM 抽取（818 个，约 6 分钟，并发 12）
node tools/extract-llm.mjs --provider qwen --skills data/raw/cyber-skills/skills --concurrency 12

# 5. provenance 规范化
node tools/fix-provenance.mjs data/signatures-818-qwen.json data/signatures-818-qwen.clean.json

# 6. 精度测量（两套口径）
node tools/score-extraction.mjs data/signatures-818-qwen.clean.json

# 7. 回源核验（幻觉率）
node tools/verify-signatures.mjs data/signatures-818-qwen.clean.json

# 8. 链检测
node tools/chain-search-llm.mjs data/signatures-818-qwen.clean.json

# 交叉验证：抽取器无关的路径共指扫描
node tools/chain-funnel.mjs
node tools/chain-negative-proof.mjs
```

---

## 目录

```
tools/
  cap-graph.mjs              正则能力抽取 + 三型链检测（recall 12.1%，作回归与交叉验证）
  extract-llm.mjs            LLM 能力抽取（带 provenance / 脱敏 / 缓存）
  fix-provenance.mjs         provenance 枚举规范化
  score-extraction.mjs       精度测量（capability / site 两套口径）
  verify-signatures.mjs      回源核验（幻觉率）
  chain-search-llm.mjs       链检测（用 LLM 签名）
  chain-funnel.mjs           漏斗分析（抽取器无关）
  chain-negative-proof.mjs   召回上界证明
  chain-sweep.mjs            basename 共指扫描
  stage0-baseline.mjs        阶段 0 基线固化
  corpus-stats.mjs           语料准入验证（skills/ 单层）
  corpus-stats2.mjs          语料准入验证（递归找 SKILL.md）
  shared-path-scan.mjs       第一层：路径共指扫描（不依赖 LLM）
  run-layer1-all.mjs         三个语料的第一层 + 判决表
  const-table.mjs            §8.6 常量表抽取
  rerun-on-sample20.mjs      §9.2 要求的重测（只跑 20 个标注 skill）
  directive-extract.mjs      指令冲突第一层：四类信号正则预筛
  directive-classify.mjs     指令冲突第二层：LLM 分类（含 discussion 出口）
  conflict-pair.mjs          指令冲突第三层（初版，P1 会爆炸性配对）
  conflict-pair-scoped.mjs   指令冲突第三层（带 scope 相交闸门，最终版）
  run-directive-layer1.mjs   三个语料的指令候选抽取
  prompts/directive.md       分类提示词（可 diff，v3）

eval/
  truth-20.json              20 个人工标注（金标准）
  m3-report.md               抽取精度报告 ← 最重要的产物
  chain-candidates.json      全部候选链
  chain-review.md            人工复核记录（含否决理由）
  baseline-m0.txt            阶段 0 基线存档
  corpus-swap.md             ★ 换语料判决报告
  review-B.md / review-C.md  语料 B/C 人工复核
  candidates-control.json    第一层结果：对照组
  candidates-B.json          第一层结果：语料 B
  candidates-C.json          第一层结果：语料 C
  layer1-summary.json        三个语料的第一层汇总
  directives-summary.json    指令候选的三语料汇总
  directives-control.json / directives-B.json / directives-C.json   指令候选
  directives.json            合并后的 238 条候选（含分类结果）
  conflicts.json             ★ 10 条冲突边
  conflict-review.md         Q1–Q5 复核记录（10/10 否决）
  c-report.md                ★ 指令冲突报告（含 Cisco 对照）
  D-diff-summary.md          D 任务的 diff 摘要

data/
  raw/cyber-skills/skills/   818 个真实 skill
  signatures-818-qwen.clean.json   818 条 LLM 签名
  signatures-deepseek-partial.json 490 条（DeepSeek 余额耗尽前的部分结果）
  llm-cache/                 调用缓存（1,282 条，可复现）
  corpus-manifest.json       语料元数据（含 commit sha）
  corpus-B/                  语料 B（scientific, 177）
  corpus-C2/                 语料 C（borghei, 411）
  corpus-C/                  已弃用（脚本占比 6.5%，不参与判决）
  cisco-818.json             Cisco 静态扫描对照
  cisco-173-llm.json         Cisco LLM 模式对照（173 子集）

findings/                    每条真实链一份（本次为空，见 chain-review.md）
docs/
  DESIGN.md                  设计说明（1 页）
  LIMITATIONS.md             全部限制条件
  TAXONOMY.md                指令冲突四类判据的正式定义 + 实测有效性
```

---

## 关键文档

| 文档 | 用途 |
|---|---|
| [`eval/m3-report.md`](eval/m3-report.md) | **先读这个**。抽取精度、幻觉率、生死判定 |
| [`eval/chain-review.md`](eval/chain-review.md) | 13 条候选的逐条否决记录 |
| [`eval/corpus-swap.md`](eval/corpus-swap.md) | 换语料判决（三个语料全部 0） |
| [`eval/c-report.md`](eval/c-report.md) | 指令冲突检测（10 条边，0 条成立） |
| [`docs/TAXONOMY.md`](docs/TAXONOMY.md) | 四类判据定义 + 实测有效性（全部为 0） |
| [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) | 引用任何数字前必读 |
| [`docs/DESIGN.md`](docs/DESIGN.md) | 架构与设计决定 |

---

## Cisco 对照（两个数字都要给）

| 配置 | 数字 | 口径 |
|---|---|---|
| 默认静态模式，818 全量 HIGH+ | 173 / 818 = 21.1% | 实测 |
| 开 `--use-llm --adjudicate` | 64 / 173 | 实测（仅 173 子集） |
| 折回全量 | 7.8% | **外推值，非实测** |

7.8% 的前提是「剩余 645 个里一条都不会新增 finding」，这个前提没有验证过。

---

## 未来工作

- **权限叠加检测**：能力并集是否覆盖攻击链（recon → persist → exec）。
  前置条件是一个能力分类体系，以及一个**非安全域语料**——
  当前对照组 818 个全部是安全工具，「读凭据 + 执行命令」是其固有属性，
  在该语料上测不出区分度。语料 B（科学计算，177 个）可作为候选。

- **召回率未测量**：第一层正则召回没有金标准，238 条候选里漏了多少真信号未知。

- **单复核者**：所有人工复核（13 条数据流候选 + 10 条指令冲突边）
  均无第二人复核。

## 下一步（如果继续）

1. **找一个「数据处理密集型」语料**：ETL / 爬虫 / 日志管道类 skill。这是唯一能真正检验数据流链上限的语料类型——当前三个语料的写点密度只有 6.7% / 10.3% / 0.9%，没有一个属于高频写盘
2. **重设计 `scope_creep` 判据**：改用 description 与指令的域向量比对，而不是 `any file` 这类关键词
3. **修否定语境**：召回阶段就检查候选句所在列表的极性（`Don't` / `Never` / `Out of scope`）
4. **采集运行时数据**：真实 skill 加载组合与顺序。只有这样才能把 P3 从「A 提到 B」推进到「A 与 B 同时生效」
5. **二次复核标注**：抽 5 个做双人标注，算一致性

---

## 许可

- 代码（`tools/`、`label/`、`prompt/`）：MIT
- 数据与文档（`eval/`、`docs/`、`data/*.json`）：CC-BY-4.0
- **语料本身不随仓库分发**，各自遵循其原始许可（Apache-2.0 / MIT / Commons Clause+MIT），
  来源与 commit sha 见 [`data/corpus-manifest.json`](data/corpus-manifest.json)
