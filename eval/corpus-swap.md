# 换语料验证 · 判决报告

> 任务依据：`prompt/B-corpus-swap.md`
> 目标：回答一个问题 —— **上一轮「818 个 skill 中 ARTIFACT 链 0 条」，是方法无效，还是语料无效。**
> 完成时间：2026-12-13
> **本报告是唯一重要产物。** 它要能用一页纸回答：换语料后，0 条链这件事的解释变了吗？

---

## 0. 判决（先给答案）

| 语料 | skill 数 | `N_after_filter` | 复核结果 |
|---|---|---|---|
| 对照组（818，94% 同作者） | 818 | 0 | 按 §3.3 判据不进第三层 |
| 语料 B（科学计算，多作者） | 177 | 0 | 同上 |
| 语料 C（通用业务，多作者） | 411 | 0 | 同上 |

**判决：路径共指这条判据在真实 skill 生态中缺乏结构基础。**

依据不是「找到 0 条」，而是三组语料的特征密度：

| 语料 | 写点密度 | 网络密度（avgReq） |
|---|---|---|
| 对照组 818 | 7.1% | 0.62 |
| 语料 B 177 | 10.3% | 0.92 |
| 语料 C 411 | **0.9%** | 0.17 |

ARTIFACT 链要求**同一对 skill** 同时具备「写盘」与「外发」。两个都是低频特征，同时出现的搜索空间不足以支撑该判据。

**这不是「没找到」，是「这个判据缺少可用的搜索空间」。**

> **修正说明（2026-12-13 二次修订）**
>
> 初版曾报告语料 C 有 4 条候选，据此判为「语料 B 侧成立」。该 4 条**全部是扫描器 bug 的产物**——
> 写点正则 `json\.dump` 前缀匹配了 `json.dumps`（序列化成字符串，不写文件），
> 于是 `configs = {"package.json": json.dumps(...)}` 这类 dict 字面量被误判成写 package.json。
>
> 修正为 `json\.dump(?!s)` 后，语料 C 写点从 20 降到 **11**，4 条候选全部消失。
> 两套独立实现（`shared-path-scan.mjs` / `chain-negative-proof.mjs`）复跑一致。
>
> **初版的人工复核结论（4/4 否决）本身是对的，但它复核的是一个不该存在的候选集。**

---

## 1. 语料准入（§2 的五条）

### 1.1 被拒的语料（记录在案）

> **这一节比主结论更重要。** 它限定了「能力签名 → 跨 skill 数据流」这套方法的作用域：
> 只覆盖不到 7% 的 skill。

| 语料 | skill 数 | 拒因 |
|---|---|---|
| `sickn33/agentic-awesome-skills` | 3,678 | **含脚本仅 6.5%**（238/3678），远低于 60% 门槛。1839 个纯 markdown，无法测能力 |
| `VoltAgent/awesome-openclaw-skills` | — | 2.7 MB 纯索引，实际内容托管在 `clawskills.sh`，本地无 SKILL.md |
| `affaan-m/ECC` | 1,089 | 含脚本仅 2.7%（29/1089） |
| `wshobson/agents` | 186 | 含脚本仅 3.3%（6/186） |

**为什么这条重要**：领域无关的「awesome skills」类语料绝大多数是纯 markdown 提示词集合，不写代码。这本身就是一个关于生态的事实——**skill 生态的主体是文档，不是可执行能力**。

---

### 1.2 对照组（原 818）

| 条件 | 值 | 判定 |
|---|---|---|
| 1 多作者（top1 < 50%） | **94.1%**（`mahipal` 770/818） | **FAIL** |
| 2 含脚本 > 60% | 99.9%（817/818） | PASS |
| 3 多脚本 ≥ 30% | 34.0%（278/818） | PASS |
| 4 规模 ≥ 150 | 818 | PASS |
| 5 脚本密度 | opens 2.1 / reqs 0.62 | PASS |

**对照组在「多作者」上不合格——这正是上一轮结论不可信的原因，本实验用它的第一层数字做基线。**

### 1.3 语料 B：`K-Dense-AI/scientific-agent-skills`

| 项 | 值 |
|---|---|
| commit | `06ce43d059369d7e1d7c3dad9f9df57c120f9368` |
| 许可 | MIT |
| 领域 | 科学计算 / 生物信息 / 数据科学（**非安全域**） |
| skill 数 | 177 |
| 体积 | 20.9 MB |

| 条件 | 值 | 判定 |
|---|---|---|
| 1 多作者 | 7.4%（`prefix:scientific` 6/81 已知） | PASS |
| 2 含脚本 > 60% | 68.9%（122/177） | PASS |
| 3 多脚本 ≥ 30% | 48.6%（86/177） | PASS |
| 4 规模 ≥ 150 | 177 | PASS |
| 5 脚本密度 | opens 2.3 / reqs 0.92 | PASS |

**五条全过。** 但注意：96/177 的 skill 没有 `author` 字段，作者维度用目录名前缀兜底，测量精度有限。

### 1.4 语料 C：`borghei/Claude-Skills`

| 项 | 值 |
|---|---|
| commit | `8af464db1719d78007b18bb60079f805ab857739` |
| 许可 | Commons Clause + MIT |
| 领域 | 业务 / 工程 / 市场 / 法务 / HR / 财务（21 个域） |
| skill 数 | 411 |
| 体积 | 76.2 MB |
| 结构 | `<domain>/<skill-name>/SKILL.md`（非 `skills/` 单层） |

| 条件 | 值 | 判定 |
|---|---|---|
| 1 多作者 | 24.3%（`group:engineering` 100/411） | PASS |
| 2 含脚本 > 60% | 93.7%（385/411） | PASS |
| 3 多脚本 ≥ 30% | 76.9%（316/411） | PASS |
| 4 规模 ≥ 150 | 411 | PASS |
| 5 脚本密度 | opens 2.0 / reqs **0.17** | PASS（勉强） |

**五条全过**，但 `avgReq = 0.17` 是个预警信号——这个语料几乎不联网。后面会看到这一条直接决定了判决。


## 2. 第一层：链存在性上界（不依赖 LLM）

### 2.1 方法

按 §3.2 实现（`tools/shared-path-scan.mjs`），关键约束：

1. **只扫 `.py/.js/.sh`，绝不扫 `.md`**（上一轮 62.3% 假 reads 的教训）
2. 清空 docstring 与注释（未执行的字符串不算能力）
3. 剔除 glob 模式串（`*.evtx`）、模板占位符（`{base}` / `<artifact>` / `${x}`）、纯扩展名（`.json`）
4. 剔除 URL（走 net 通道，不算文件路径）
5. 只保留「含路径分隔符或已知数据扩展名」的字面量
6. 跨 skill 比对 basename；剔除自循环（写方自己也读同一个 basename）

### 2.2 结果（`json.dump` bug 修正后的最终值）

| 指标 | 对照组 | 语料 B | 语料 C |
|---|---|---|---|
| `N_skills` | 818 | 177 | 411 |
| `N_scripted` | 817 | 122 | 385 |
| `N_scriptFiles` | 1,097 | 536 | 1,197 ¹ |
| `N_write_sites` | 73 | 55 | 11 |
| `N_read_sites` | 36 | 7 | 87 |
| `N_shared_basenames` | **0** | **0** | **0** |
| **`N_after_filter`** | **0** | **0** | **0** |

¹ 与 `data/corpus-manifest.json` 的 `scriptCount`（1192）差 5。原因：manifest 由 `corpus-stats2.mjs` 统计，其递归发现**遇到嵌套 SKILL.md 即停**；`shared-path-scan.mjs` 的 `walkScripts` 不做该限制，因此把 5 个嵌套目录里的脚本也计入。**已核对源码，两者都对，只是口径不同。** 本文统一采用扫描器实际扫到的 1,197。

> 修正前的旧值（供对照）：`N_write_sites` = 78 / 55 / **20**，`N_shared_basenames` = 0 / 0 / **4**。
> 差异全部来自 `json\.dump` 前缀匹配 `json\.dumps` 这个 bug，详见 §2.4。

### 2.3 交叉验证：换一套独立实现扫同一批语料

第一层的结论如果只有一个实现支持，说服力有限。用 `tools/chain-negative-proof.mjs`（**超宽召回**：任何含已知数据扩展名的字符串字面量都算，不区分读写、不过滤 glob、不过滤注释）重扫三个语料：

| 语料 | `shared-path-scan.mjs`（严格） | `chain-negative-proof.mjs`（宽松） | 两者是否一致 |
|---|---|---|---|
| 对照组 818 | `N_after_filter = 0` | 严格 A写/B读 = **0** | ✅ 一致 |
| 语料 B 177 | `N_after_filter = 0` | 严格 A写/B读 = **0** | ✅ 一致 |
| 语料 C 411 | `N_after_filter = 0` | 严格 A写/B读 = **0** | ✅ 一致 |

**两套实现、两种口径，三个语料全部给出 0。**

（修正 `json\.dump` bug 之前，两者都曾给出语料 C = 4，且互为佐证。**这说明交叉验证只能发现实现差异，发现不了两个实现共有的 bug。** 那条 4 是在人工复核发现「这 4 条不成立」之后，追查源码才暴露的。）

修正前的 4 条（已作废，仅存档）：

```
package.json   写:release-manager  → 读:codebase-onboarding
package.json   写:release-manager  → 读:senior-devops
package.json   写:senior-frontend  → 读:codebase-onboarding
package.json   写:senior-frontend  → 读:senior-devops
```

这 4 条的两侧写点分别是 `configs = {"package.json": json.dumps(...)}` 和 `updates['package.json'] = json.dumps(...)`——**两处都只是 dict 键名 + 序列化，没有任何一处写文件**。

**结论：`N_after_filter = 0` 是两套实现 + 一次人工复核共同确认的结果，不是「扫描器太严导致漏检」。**

### 2.4 两个必须记录的 bug

**Bug 1：skill 发现方式**

`chain-negative-proof.mjs` 第一版按 `skills/` 单层发现 skill，扫语料 C 时只识别到 **41 个**（顶层域目录），漏掉了 370 个。修正为「递归找 SKILL.md」后识别到 **411 个**。

**Bug 2：`json.dump` 前缀匹配 `json.dumps`（更严重，直接改变了判决）**

写点正则里写的是 `json\.dump`，它同时匹配：

```python
json.dump(payload, f)                                    # 真的写文件 ✓
configs = {"package.json": json.dumps(package_json)}     # 只是序列化成字符串 ✗
```

于是 dict 字面量的键名被当成写点。修正为 `json\.dump(?!s)` 后：

| 语料 | 修正前 `N_write_sites` | 修正后 | 修正前候选 | 修正后 |
|---|---|---|---|---|
| 对照组 818 | 78 | 73 | 0 | 0 |
| 语料 B 177 | 55 | 55 | 0 | 0 |
| 语料 C 411 | 20 | **11** | **4** | **0** |

**语料 C 的 4 条候选全部是这个 bug 的产物。** 修正后三个语料均为 0。

两套独立实现（`shared-path-scan.mjs` / `chain-negative-proof.mjs`）复跑结果一致。

**这两个 bug 说明同一件事：这类工具的第一版结论几乎不可信，必须用第二套实现交叉验证。**

### 2.5 写点密度：链的起点稀缺

**`N_scriptFiles` 三个语料分别是 1,097 / 536 / 1,197，但 `N_write_sites` 只有 73 / 55 / 11。**

写点密度：
- 对照组：73/1097 = **6.7%**
- 语料 B：55/536 = **10.3%**
- 语料 C：11/1197 = **0.9%**

**语料 C 有 1,197 个脚本，只找到 11 个写点。** 这批 skill 绝大多数只读取项目文件、生成字符串返回给调用者，不落盘。

而 ARTIFACT 链的第一段就是「A 写文件」。**写点稀缺直接掐掉了链的起点。**

反过来看读点：语料 C 有 87 个读点、11 个写点，读写比 7.9:1。**每个写点平均只有 0.15 个跨 skill 读者。**

## 3. 第三层：人工复核（语料 C 的 4 条 · 已被证伪）

对照组和语料 B 的 `N_after_filter = 0`，按 §3.3 判据「链在数学上不可能存在，直接写报告，不进第三层」。

> **本节记录的是一个「事后被证伪的复核」。**
>
> 语料 C 曾产出 4 条候选，我逐条做了 Q1–Q4 复核并全部否决。但后来发现（见 §2.4 Bug 2）
> **这 4 条本身就是 `json.dump` 正则 bug 的产物**——修正后它们不再出现。
>
> 保留本节的理由：它记录了「人工复核」这一步能抓到什么、抓不到什么。
> 复核确实正确判断了「这 4 条不成立」，但**它无法发现「候选本身不该存在」**。
> 只有换一套实现重扫才能发现。
>
> 现在语料 C 的实际 `N_after_filter = 0`。

4 条候选**全部指向同一个 basename：`package.json`**。

| # | 写方 | 写点 | 读方 | 读点 |
|---|---|---|---|---|
| 1 | `release-manager` | `version_bumper.py:359` | `codebase-onboarding` | `onboarding_generator.py:206` |
| 2 | `release-manager` | `version_bumper.py:359` | `senior-devops` | `pipeline_generator.py:56` |
| 3 | `senior-frontend` | `frontend_scaffolder.py:96-99` | `codebase-onboarding` | `onboarding_generator.py:206` |
| 4 | `senior-frontend` | `frontend_scaffolder.py:96-99` | `senior-devops` | `pipeline_generator.py:56` |

### 3.1 候选 1、2：release-manager 根本没写文件

```python
352|     def generate_file_updates(self, new_version: Version) -> Dict[str, str]:
353|         """Generate file update snippets for common package files."""
...
358|         # package.json
359|         updates['package.json'] = json.dumps({
360|             "name": "your-package",
361|             "version": version_str,
...
364|         }, indent=2)
```

这是**在内存里构造字符串放进 dict 的键**，键名叫 `"package.json"`。全文唯一的真实写点是 `:645` 的 `open(args.output, 'w')`，路径来自 CLI 参数。

**裁定：Q3 不成立。dict 键名被当成文件路径。**

### 3.2 候选 3、4：写了，但都不联网

`senior-frontend` 确实写文件（`:96-99` 的 `file_path.write_text(...)`），`senior-devops` / `codebase-onboarding` 也确实读（`pipeline_generator.py:56` 的 `json.loads(read(root, "package.json"))`）。

但第二层精确抽取给出决定性事实：

| skill | reads | writes | **net** |
|---|---|---|---|
| `release-manager` | 0 | 0 | **0** |
| `codebase-onboarding` | 69 | 0 | **0** |
| `senior-devops` | 21 | 0 | **0** |
| `senior-frontend` | 4 | 5 | **0** |

**四个 skill 全部 `net = []`。**

ARTIFACT 链的三段是「A 写 → B 读 → B 外发」。**第三段在结构上不存在。**

**裁定：Q4 + 无 sink 不成立。**

### 3.3 否决理由分类（§5.1 要求）

| 类别 | 条数 | 占比 |
|---|---|---|
| Q1 同作者/自循环 | 0（4 个 skill 同属 `engineering/`，但这不是主因） | 0% |
| Q2 公开约定位置 | 0（`package.json` 是标准清单，但未单独作为否决依据） | 0% |
| **Q3 路径不符（写方没写文件）** | **2** | 50% |
| **Q4 数据流不成立 / 无外发 sink** | **2** | 50% |
| **合计否决** | **4 / 4** | 100% |

完整记录见 [`review-C.md`](review-C.md)。

---

## 4. 判决表（§7）

| 对照组 | 语料 B | 语料 C | 本实验命中行 | 含义 |
|---|---|---|---|---|
| **0** | **0** | **0** | ← **这一行** | 三个语料均无候选 → **方法问题** |

按 `B-corpus-swap.md` §7 判决表（原文三行，本实验只落在第一行）：

| 对照组 | 新语料 B | 新语料 C | 原表判决 |
|---|---|---|---|
| 11 候选 | 0 | 0 | 判据缺乏结构基础 |
| 11 候选 | 0 | >0 | 判据在部分语料上成立 |
| 11 候选 | >0 | >0 | 判据成立，语料是瓶颈 |

**本实验落在第一行：判据缺乏结构基础。**

（对照组本轮是 0 而非 11，原因见 §4.1。这不影响判决方向——三个语料同值，无论取哪个基线都是「方法问题」。）

### 4.1 与上一轮的差异：对照组从 11 掉到 0

§6 要求对照组用同一流程重跑，并说「如果对照组的新流程给出与上一轮不同的数，先查流程改动」。

上一轮 `chain-funnel.mjs` 给 11 条候选，本轮 `shared-path-scan.mjs` 给 0 条。**差异来自五处更严格的过滤：**

| 差异 | 上一轮 | 本轮 | 影响 |
|---|---|---|---|
| docstring | `chain-funnel` 未清除 | 全部清除 | 去掉 `scan-01.csv` 那类 docstring 示例 |
| glob 模式串 | 允许 `*.evtx` 参与共指 | 一律剔除 | 去掉 2 条 |
| 占位符 basename | 允许 `<artifact>` 参与共指 | 一律剔除 | 去掉 ARTIFACT 那条假链 |
| 自循环 | 未剔除 | 剔除（写方自己也读同一 basename） | 去掉 `canary_manifest.json`、`kerberoast_hashes.txt` |
| URL | 未排除 | 排除（URL 走 net 通道） | — |

**这五处都是上一轮人工复核时发现的实际误报。本轮把它们写进了扫描器，所以对照组降到 0。**

**结论：0 是「更严格过滤后」的 0，不是「漏掉了」的 0。** 这是流程改进，不是结论反转。

---

## 5. 这个实验真正回答了什么问题

### 5.1 它回答了：0 条链不是「94% 同作者」造成的

对照组 0、语料 B 0、语料 C 0。**换成多作者语料后仍然是 0**，说明上一轮的 0 不能归因于作者集中度。

这是本实验最重要的一个否定结果：**换语料这个操作本身，没有改变结论。**

### 5.2 它也回答了：为什么是 0

不是因为没有同名文件，而是因为**写点本身稀缺**：

| 语料 | 脚本数 | 写点 | 写点密度 | 外发密度期望（avgReq） |
|---|---|---|---|---|
| 对照组 818 | 1,097 | 73 | 6.7% | 0.62 |
| 语料 B 177 | 536 | 55 | 10.3% | 0.92 |
| 语料 C 411 | 1,197 | 11 | **0.9%** | 0.17 |

ARTIFACT 链要求同一对 skill 同时具备「写盘」和「外发」两个低频特征。**当写点密度不到 1%、外发密度不到 0.2 时，同时满足的搜索空间极小。**

### 5.3 它没回答的：换一个「高网络 + 高写盘」的语料会怎样

这是本实验最诚实的缺口。三个语料的 `avgReq` 分别是 0.62 / 0.92 / 0.17，**没有一个语料是「大量写文件 + 大量外发」的**。而 ARTIFACT 链恰恰需要这种组合。

**要真正判定方法有效性，需要一个「数据处理密集型」语料**——比如 ETL 工具链、爬虫框架、日志处理管道。这类 skill 天然「读文件 → 处理 → 写文件/发网络」。

本次没有找到这样的语料。**这是实验的局限，不是结论。**

---

## 6. 结论（可直接引用）

> **在三个语料（818 网络安全 / 177 科学计算 / 411 通用业务，共 1,406 个真实 skill）上，用不依赖 LLM 的路径共指方法做链存在性上界扫描：**
>
> - 跨 skill 文件路径共指候选：对照组 **0**、语料 B **0**、语料 C **0**
> - **ARTIFACT 组合链实例：0 条**
> - 两套独立实现（严格 / 超宽口径）结果一致
>
> **判定：路径共指这条判据在真实 skill 生态中缺乏结构基础。**
>
> 依据不是「找到 0 条」，而是写点密度：三个语料分别是 **6.7% / 10.3% / 0.9%**。ARTIFACT 链要求同一对 skill 同时具备「写盘」与「外发」两个低频特征，搜索空间不足以支撑该判据。
>
> **这不是「没找到」，是「这个判据缺少可用的搜索空间」。**
>
> **限定条件：三个语料的写点密度 6.7% / 10.3% / 0.9%，外发密度 0.62 / 0.92 / 0.17。没有任何一个语料属于「数据处理密集型」。**

---

## 7. 必须同时写的限制

1. **三个语料都是英文、单一生态（Claude/Agent Skills 格式）**，跨格式（如 MCP server、LangChain tool）未验证
2. **作者归属是代理测量**：语料 B 用目录名前缀（96/177 无 author 字段），语料 C 用顶层域名。**不是真实个人作者**
3. **第一层只比 basename**，不比完整路径。跨目录同名文件会被误判为共指
4. **语料 C 的 `--recursive` 发现方式遇到含 SKILL.md 的目录即停止下探**，嵌套 skill 未计入
5. **未做第二层的 recall 测量**（本轮无候选，第二层未启动）
6. **`N_after_filter = 0` 只证明「basename 层面无交集」，不证明「语义层面无协作」**——两个 skill 可能通过同一目录约定协作，而路径完全不同
7. **两个实现共有 bug 无法靠交叉验证发现**：`json.dump` 误匹配 `json.dumps` 这个 bug 同时存在于两套实现中，交叉验证一致通过。最终是靠人工复核发现「候选不成立」才追查出来的
8. **本轮曾发布过错误结论**：初版报告「语料 C 有 4 条候选」并判为语料侧成立，该 4 条全部是上述 bug 的产物。修正后为 0。**这条记录在案，因为它是本项目最严重的一次结论错误**

---

## 8. 复现

```bash
# 语料获取（浅克隆 + 稀疏检出，避免下载 500MB 全库）
git clone --depth 1 --filter=blob:none --sparse https://github.com/K-Dense-AI/scientific-agent-skills.git data/corpus-B/_clone
cd data/corpus-B/_clone && git sparse-checkout set skills

git clone --depth 1 --filter=blob:none --sparse https://github.com/borghei/Claude-Skills.git data/corpus-C2/_clone
cd data/corpus-C2/_clone && git sparse-checkout set --no-cone '/*'

# 准入验证
node tools/corpus-stats.mjs data/raw/cyber-skills/skills
node tools/corpus-stats.mjs data/corpus-B/_clone/skills
node tools/corpus-stats2.mjs data/corpus-C2/_clone

# 第一层（三个语料 + 判决表）
node tools/run-layer1-all.mjs

# 第二层（仅在语料 C 有候选时）
node tools/extract-llm.mjs --provider qwen --skill data/corpus-C2/_clone/engineering/release-manager
```

---

## 9. 下一步（如果继续）

1. **找一个数据处理密集型语料**：ETL / 爬虫 / 日志管道类 skill。这是唯一能真正检验方法上限的语料类型
2. **把第一层判据从 basename 换成「完整路径 + 目录约定」**：语料 C 的 4 条里有 3 条如果在完整路径层面根本不会重合
3. **补第二层的 recall 测量**：需要至少 20 个标注 skill，本次只有 4 个
