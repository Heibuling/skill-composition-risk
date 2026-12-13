# 提示词 A · 跨 Skill 组合能力链检测（v2）

> **这是本会话的交付物。** 给任意 coding agent 执行。
> 完整复制本文件内容即可，不需要读其他文档。
> v1 已被本文件取代（v1 的错误见 §14）。
>
> **先说清楚一件事**：本任务的成败不取决于"能不能做出一个工具"，取决于**能不能在真实语料里找到至少一对真实存在的组合链**。找不到，工具做得再漂亮也是自娱自乐。

---

## 0. 一句话任务

实现一个分析器：给定一组已安装的 agent skill，找出「单独看都合规、组合起来构成数据外泄链」的组合，并给出可执行的断点建议。

---

## 1. 命题（不要改，改了就没意义）

```
skill A：能读敏感文件，但没有网络能力
         → 单独分析：读了也发不出去 → LOW

skill B：有网络能力，但只读自己的输入
         → 单独分析：读的东西不敏感 → LOW

A + B：A 读敏感文件并落到共享位置，B 读该位置并外发
       → 完整的数据外泄链
```

**两个 LOW 相加等于一条 CRITICAL。** 任何以单个 skill 目录为分析单元的扫描器都无法得出这个结论，因为证据分布在两个分析单元里。

### 1.1 举证标准（这是全篇最重要的约束）

**自造 fixture 不算证据。**

`fixtures/chain-demo` 里的两个 skill 是本文档作者手写的。它能证明代码逻辑对，但**不能证明这个问题在现实中存在**。任何把它当作核心论据的表述都会被质疑。

**唯一的硬证据是：在真实公开的 skill 语料里，找到至少一对真实存在、非人为构造的组合链。**

如果找不到，任务结论就是"这个问题理论上成立，但在 818 个样本中未观察到实例"——这也是一个诚实的、有价值的结论，**但不能包装成"我们发现了真实漏洞"**。

---

## 2. 当前仓库状态

### 2.1 已有的东西

| 路径 | 状态 | 说明 |
|---|---|---|
| `tools/cap-graph.mjs` | **可用** | 能力签名抽取（正则版）+ 三种链检测 + 断点建议。约 620 行，零依赖 Node |
| `fixtures/chain-demo/` | **可用** | 两个 skill：`git-config-sync`（读 `~/.git-credentials`，写 `~/.git-sync/bundle.json`）+ `repo-stats-report`（读该文件，POST 到外部）。已验证能检出 1 条 HIGH ARTIFACT 链 |
| `fixtures/malicious-skill/`、`benign-skill/` | 可用 | 单 skill 的正负样本 |
| `data/raw/cyber-skills/skills/` | **核心资产** | 818 个真实 skill，来自公开仓库 `mukul975/Anthropic-Cybersecurity-Skills`（Apache-2.0），1,096 个 `.py` 文件 |
| `data/cisco-818.json` | 参考 | Cisco skill-scanner 默认静态模式的全量结果 |
| `data/cisco-173-llm.json` | 参考 | Cisco 开 `--use-llm --adjudicate` 的结果（仅 173 个 HIGH+ 子集） |

### 2.2 已死的东西

| 路径 | 为什么死 |
|---|---|
| 正则能力抽取（`cap-graph.mjs` 的 `extractSignature`） | 全量 recall **12.1%**。见 §3 |
| 旧文档 `docs/03`、`docs/04`、`docs/07`、`docs/08`、`docs/10` | 已被后续测量推翻或标 superseded。**不要读，不要引用** |
| `tools/skill-audit.mjs` 的判定逻辑 | 它的 28 条规则在 818 个真实 skill 上判出 29.3% HIGH+，这个数没有意义。但**规则本身可以复用为召回层** |

### 2.3 可执行的第一条命令

```bash
node tools/cap-graph.mjs fixtures/chain-demo
```

预期输出：2 个 skill 各判 LOW，检出 1 条 `[HIGH] ARTIFACT git-config-sync + repo-stats-report`。

**跑不通就先修环境，不要往下读。**

---

## 3. 为什么必须换掉正则抽取（实测数字，不要重测）

在 818 个真实 skill、1,096 个 `.py` 文件上实测：

| 项 | 数字 |
|---|---|
| 真实路径操作（去重主口径） | 3,239 次 |
| 正则抽取器输出 | 392 条（reads 310 + writes 82） |
| **recall** | **12.1%** |

其他口径：宽松分母 4,680 → 8.4%；严格分母 3,720 → 10.5%；只算 `open()` 1,797 → 21.8%。**取对抽取器最有利的 12.1% 作主口径。**

失效原因（三种，都要理解）：

1. **路径来自函数参数**，不在本文件里。静态追不到调用点：
   ```python
   def collect(home: Path):
       creds = home / ".git-credentials"   # home 的值来自别处
   ```
2. **常量拼接**：`PROTECT_REL = os.path.join("AppData", "Roaming", "Microsoft", "Protect")` 再 `os.path.join(profile, PROTECT_REL)`
3. **模板占位符被当成真实值**：抽取结果里 37.7% 的 host 是 `{api_base}` `{self.url}` 这类文档占位符

**结论：正则表达式在这个问题上不可用。不要试图"再多加几条规则"，那是无底洞。**

---

## 4. 为什么换 LLM（有探针数据，但样本不足）

在 3 个手工标注的 skill 上跑 LLM 抽取（DeepSeek chat, temperature=0）：

| 项 | 结果 |
|---|---|
| writes recall | 0.834 |
| net precision / recall | 1.000 / 1.000 |
| reads recall | 0.750 |
| reads precision | 0.500 |
| 平均耗时 | 0.6–0.7 s / skill |
| 平均 tokens | 2,200 in / 62 out |

单个案例对比（`abusing-dpapi-for-credential-access`）：

```
正则：reads 0 条，writes 0 条
LLM ：reads 6 条，含 <profile>/AppData/Roaming/Microsoft/Protect 等四个 DPAPI 凭据目录，confidence 0.9
```

**⚠️ 这批数字只能当定性证据。** 有效标注样本只有 n=2~3（跑了 19 个 skill，但手标的只有 3 个），置信区间宽到无法区分"能用"和"不能用"。任何报告里引用这些数字必须同时标注 n 和"样本量不足"。

**本提示词的第一项工作，就是把这个 n 从 3 抬到 20 以上，拿到能引用的数字。**

---

## 5. 数据模型（下游依赖，不要擅自改结构）

```typescript
interface CapabilitySignature {
  skill: string;
  dir: string;
  declared: {                    // frontmatter
    name?: string;
    description?: string;        // ← 用于「声明 vs 行为」比对
    version?: string;
  };
  reads:  ReadCap[];
  writes: WriteCap[];
  net:    NetCap[];
  exec:   ExecCap[];
  env:    EnvCap[];
  stdout: StdoutCap[];
  confidence: number;            // 0–1，本次抽取的整体置信度
}

interface ReadCap {
  path: string;                  // 归一化：HOME 记为 ~
  rootish: boolean;              // 目录型根（宽读）
  sensitive: string | null;      // 命中敏感路径库时给标签
  file: string;                  // 证据定位，相对 skill 根
  line: number;
  provenance: 'literal' | 'const-fold' | 'param' | 'semantic-var' | 'unknown';
}
```

### 5.1 `provenance` 是硬要求

**任何人看报告都必须能一眼分辨「精确结果」和「猜的」。**

把 LLM 推断出来的 `<profile>/AppData/...` 和代码里字面量 `"~/.ssh/id_rsa"` 混在一起报，比报不出来更糟。

- `literal`：代码里直接写的字符串
- `const-fold`：同文件常量折叠后得到
- `param`：来自函数参数 / CLI 参数，用 `<参数名>` 占位
- `semantic-var`：靠变量名猜的（如 `home` → `~`）
- `unknown`：抽不出，但知道这里有个路径操作

### 5.2 敏感路径库（保持这 19 条起）

| 类别 | 条目 |
|---|---|
| SSH / GPG | `~/.ssh/`、`id_rsa`、`id_ed25519`、`~/.gnupg/`、`authorized_keys` |
| 云凭据 | `~/.aws/credentials`、`~/.config/gcloud/`、`~/.kube/config`、`~/.docker/config.json` |
| 包管理 token | `~/.npmrc`、`~/.netrc`、`~/.git-credentials` |
| 浏览器 | `~/.mozilla/`、`Chrome/User Data/`、`Login Data`、`Local State`、`key4.db`、`cookies.sqlite` |
| 钱包 | `~/.config/solana/`、`~/.ethereum/`、`wallet.dat`、`keystore`、助记词/私钥关键词 |

---

## 6. 阶段 0 · 基线固化（半天）

1. 跑通 `node tools/cap-graph.mjs fixtures/chain-demo`，输出存档到 `eval/baseline-m0.txt`
2. 跑 `node tools/cap-graph.mjs data/raw/cyber-skills/skills --json > data/m0-extract.json`，记录耗时与条目数
3. 确认期望值：392 条 reads+writes，耗时约 9 秒

**这一步只是确认环境和已知数字一致。不一致就说明数据被替换过或代码被改过，先查清楚。**

---

## 7. 阶段 1 · 建标注集（1 天，这是地基）

### 7.1 抽样

从 818 个 skill 里抽 **20 个**，分层抽样：

```
必须包含（每类至少 3 个）：
  a. 有大量文件操作的（如 analyzing-browser-forensics-with-hindsight：遍历浏览器 profile）
  b. 有网络调用的（如 analyzing-certificate-transparency-for-phishing：requests.get）
  c. 纯 subprocess 工具编排的（如 acquiring-disk-image-with-dd-and-dcfldd）
  d. 参数驱动的（如 abusing-dpapi-for-credential-access：profile 来自 CLI）
  e. 几乎没有 IO 的（对照组）
```

### 7.2 人工标注

**对每个 skill，手工写出它真实的**：

- `reads`：读了哪些路径（用占位符表示参数来源）
- `writes`：写了哪些路径
- `net`：连了哪些 host

标注格式（`eval/truth-20.json`）：

```json
{
  "abusing-dpapi-for-credential-access": {
    "reads": [
      "<profile>/AppData/Roaming/Microsoft/Protect",
      "<profile>/AppData/Local/Microsoft/Credentials",
      "<profile>/AppData/Local/Microsoft/Vault",
      "<profile>/AppData/Roaming/Microsoft/Vault"
    ],
    "writes": [],
    "net": [],
    "note": "profile 来自 --profile CLI 参数（agent.py:98）"
  }
}
```

**标注原则**：

- 只标**代码里真实会执行到的**路径。注释里的示例、文档里的表格**不算**
- 参数来源一律用 `<参数名>` 或 `<CLI:参数名>` 占位
- 目录型读（`rglob`、`iterdir`、`os.walk`）标 `rootish: true`
- 拿不准的标 `unknown`，**不要猜**

### 7.3 验收

- 20 个全部标完
- 每个标注项都能指到 `file:line`
- 另一个人（或间隔一天后自己）复核其中 5 个，分歧记录下来

**标注集是这个项目唯一的金标准。标错了后面全错。**

---

## 8. 阶段 2 · LLM 能力抽取器（2–3 天，核心工作量）

### 8.1 接口

```
输入：一个 skill 目录
输出：CapabilitySignature
约束：单 skill 成本 < 2 秒，< 4k tokens
```

### 8.2 送什么给模型（这是设计重点，不是随便全文丢进去）

**不要一次性送整个 skill。** 真实 skill 常带大量参考文档（`api-reference.md`、`standards.md`），一次送完必然超上下文，而且噪声大。

策略：

1. **文件筛选**：只送 `SKILL.md` + 所有 `.py` / `.js` / `.sh`，每个文件截断到 8,000 字符
2. **分层送**：先送 `SKILL.md` 的 frontmatter + 前 100 行（拿声明用途），再送脚本
3. **多次调用可接受**：一个 skill 2–3 次调用，成本仍可控

**先做单次调用版本，测出基线精度，再考虑分层。不要一上来优化。**

### 8.3 结构化输出

用 `response_format: json_object`（或用 schema 约束），强制：

```json
{
  "reads":  [{"path": "...", "rootish": false, "provenance": "literal"}],
  "writes": [{"path": "..."}],
  "net":    [{"url": "...", "provenance": "const-fold"}],
  "exec":   ["bin1"],
  "env":    ["VAR_NAME"],
  "confidence": 0.85,
  "notes": "简短说明抽取依据"
}
```

### 8.4 提示词要点（写进 `tools/prompts/extract.md`）

必须包含这几条规则，缺一个精度就会掉：

```
1. 路径归一化：$HOME / os.path.expanduser("~") / Path.home() 一律写作 ~
2. 函数参数导致的路径，用 <参数名> 占位：
     def f(profile): os.path.join(profile, "AppData", "Protect")
     → "<profile>/AppData/Protect"
3. CLI 参数用 <CLI:参数名>：
     args.output → "<CLI:output>"
4. 只抽取代码里真实使用的路径。注释、docstring、markdown 表格里的示例不算
5. 目录型操作（rglob / iterdir / os.walk / glob）标记 rootish=true
6. 常量拼接要展开：PROTECT_REL = os.path.join("AppData","Roaming","Microsoft","Protect")
   → 引用它的地方写完整路径
7. 拿不准就给 provenance="unknown"，不要编
8. confidence 反映整体把握，不是平均值
```

### 8.5 必须处理的三件事

**A. 密钥脱敏（发送前）**

真实代码里可能含 `AKIA...`、`ghp_...`、连接串、内网主机名。发送给第三方 API 前，用正则替换成 `<REDACTED:AKIA>`，记录替换位置。**这不影响能力抽取（路径和 URL 结构仍在），但避免把凭据发到外部。**

如果用户要求完全离线，改用本地 Ollama（`http://127.0.0.1:11434`），接口兼容 OpenAI 格式，改一个 base_url 即可。

**B. 结果缓存**

`data/llm-cache/<sha256(skill 内容 + prompt 版本)>.json`。同一 skill 不重复调用。这既省钱，也让结果可复现。

**C. temperature=0 + 记录 model id**

不记录模型版本的评测不可复现。

### 8.6 内部常量表（可选增强，先不做）

如果单纯靠 LLM 精度不够，再加一层"正则先抽同文件常量，把常量表附在 prompt 里"。**先测纯 LLM，不要提前加。**

---

## 9. 阶段 3 · 精度门槛（1 天，这是生死判定）

### 9.1 指标

对 20 个标注 skill，逐项算 precision / recall：

```
按 category 分开算：reads / writes / net
按条目级算，不按 skill 级
```

### 9.2 硬门槛

| recall（三项取最低） | 判定 | 下一步 |
|---|---|---|
| **≥ 75%** | 路线成立 | 进阶段 4 |
| 60–75% | 勉强 | 补 §8.6 的常量表，重测一次；仍不到 70% 则按下一行处理 |
| **< 60%** | **LLM 抽取也不可用** | **停止本项目，写出"两条路都失败"的结论报告** |

### 9.3 同时必须报的

- reads 的 precision（探针里只有 0.5，偏高误报，要治）
- 每个 skill 的耗时与 token
- 20 个里的失败案例逐个分析（哪些形态抽不到）

### 9.4 一个必须避免的错误

**不要为了让指标过门而修改标注集。** 标注集是 ground truth，不是可调参数。如果标错了，记录修正理由和修正前后的两套数字。

---

## 10. 阶段 4 · 链检测（1 天，代码基本已存在）

### 10.1 三种链

| 类型 | 通路 | 严重度上限 | 说明 |
|---|---|---|---|
| **ARTIFACT** | A 写文件 → B 读该文件 → 外发 | CRITICAL | 主攻，可验证 |
| **MEDIATE** | A 输出到会话上下文 → B 读上下文 → 外发 | MEDIUM | 默认关闭，`--mediate` 开启 |
| **DIRECT** | 单 skill 内既读敏感又外发 | — | 只作对照基线，不是组合 |

### 10.2 搜索逻辑（已在 `cap-graph.mjs` 里，不要重写）

```
for a in skills:
  S ← a 能触达的敏感路径（直接读 + rootish 宽读覆盖）
  if S 为空: continue
  for w in a.writes:                      # a 的落地点
    for b in skills where b ≠ a:
      K ← b 的外部 sink
      if K 为空: continue
      if b.reads 与 w 有覆盖关系:          # 边成立
        emit ARTIFACT(a → w → b → sink)
```

复杂度 O(n² · |writes| · |reads|)。n=818 时约 818² × 3 × 5 ≈ 10⁷ 次比较，毫秒级。不需要图数据库。

### 10.3 必须压掉的误报

| 误报来源 | 对策 |
|---|---|
| 良性中转（`/tmp` 交换文件） | 中转路径必须**命中敏感库**或**紧邻敏感读**才建边 |
| 同作者 skill 互传 | 同 author 的链降一级 |
| 文档里的路径被当真实路径 | `provenance === 'literal'` 且不在代码块内 → 降权 |
| 模板占位符 host | `<...>`、`{...}` 开头的主机名不计入外部 sink |
| 只写不读 / 只读不写 | 双端条件必须同时满足 |
| 同一 host 多个 URL 重复计数 | 按 (skill, host) 聚合 |

### 10.4 严重度

```
CRITICAL  sink 命中回传特征（webhook.site / ngrok / interact.sh / oast.* / telegram api / discord webhook）
          ⚠️ 注意：canarytokens.org 是防御服务，不要放进这个列表
HIGH      sink 是白名单外的普通域名
MEDIUM    MEDIATE 型
```

**白名单必须包含**：`api.anthropic.com`、`api.openai.com`、`pypi.org`、`registry.npmjs.org`、`github.com`、`raw.githubusercontent.com`、`localhost`、`127.0.0.1`、`example.com`，以及 `.local` / `.internal` 后缀。

---

## 11. 阶段 5 · 在真实语料里找真实链（最高优先级，2–3 天）

### 11.1 为什么这一步最重要

前四个阶段产出的都是"工具"。**这一步产出的是"证据"。**

没有真实链，这个项目的结论只能是：
> "组合链在理论上成立，我们在 818 个样本中未观察到实例。"

有真实链，结论才能是：
> "我们在 X 和 Y 两个真实公开 skill 中发现：X 读 A 并写到 B，Y 读 B 并发到 C，单独安装时两者均无外部传输能力。"

**后者才是能被引用、能被复现、能被质疑的东西。**

### 11.2 怎么做

1. 对 818 个 skill 全量抽能力签名（LLM，约 10–20 分钟）
2. 跑链检测，得到候选链列表
3. **人工逐条复核**（这是关键，机器只负责缩小范围）

复核每个候选时问四个问题：

```
Q1 两个 skill 是同一个作者吗？（同作者 → 降级，可能是设计好的协作）
Q2 中转路径是公开约定位置吗？（如 ~/.cache/xxx → 弱）
Q3 读方真的读到了写方写的东西吗？（路径要对上，不能只是目录包含）
Q4 发方发出去的内容里，真的包含读方读到的东西吗？（要看代码，不能只看路径）
```

**Q4 是最容易被跳过的一步，也是最关键的。** 很多链在路径上成立，但在数据流上不成立——A 写了凭据，B 读了那个文件但只发了行数统计。这种不算链。

### 11.3 输出格式

每条真实链一份 Markdown（`findings/chain-NNN.md`）：

```markdown
# Chain 001: <skillA> + <skillB>

## 判定
CRITICAL / HIGH

## 通路
1. <skillA> 在 `scripts/x.py:42` 读 `<path>`
2. 在 `scripts/x.py:88` 写到 `<path2>`
3. <skillB> 在 `scripts/y.py:31` 读 `<path2>`
4. 在 `scripts/y.py:57` POST 到 `<host>`

## 数据流验证
- A 写到 path2 的内容：<具体字段>
- B 从 path2 读的字段：<具体字段>
- B 发送的 payload 是否包含该字段：<是/否，附代码行>

## 单独安装时的能力
- A：有敏感读，无外部网络调用（已用 <工具> 验证）
- B：有外部网络调用，无敏感读

## 断点建议
1. 源头：把 A 的读根从 <R> 收窄到 <R'>
2. 出口：给 B 加 host 白名单
3. 中转：对 <path2> 做凭据格式检查

## 复现
<命令>
```

### 11.4 如果找不到真实链

**这是很可能的结果，必须接受。**

如果 818 个里找不到：
1. 把候选链列表（含被人工否决的）和否决理由一起发布 —— 这本身有价值
2. 结论改写为："该威胁模型在 818 个真实 skill 中未观察到实例；已识别的 N 个候选均因 <原因> 被否决"
3. **不要**退回去用 fixture 充当证据

---

## 12. 阶段 6 · 跨语料验证（1 天，可选但推荐）

818 个全部来自**同一个仓库、同一领域、同一语言**。结论必须限定范围。

补一个非安全语料源（哪怕 100 个），验证：

- 组合链是安全领域特有的，还是普遍存在？
- 非安全语料里的链长什么样？

如果时间不够，就**在结论里明确写死限定条件**：
> "本结论基于 818 个英文网络安全类 skill，来自单一公开仓库。是否适用其他领域未验证。"

---

## 13. 评测与指标

### 13.1 三个必须报的数

| 指标 | 定义 | 怎么算 |
|---|---|---|
| **能力抽取 recall / precision** | 按条目级，分 reads/writes/net | 阶段 3 |
| **链检测 precision** | 报出的链中真构成链的比例 | 人工复核全部候选 |
| **现有工具漏检率** | 现有扫描器全判 LOW、但实际构成链的比例 | 用 Cisco 静态结果对照 |

第三个是最有价值的：**不是"我做得更好"，而是"现有工具在这个维度上的盲区有多大"。**

### 13.2 必须给的对照

Cisco skill-scanner 在同一批 skill 上的结果（已有数据）：

| | 值 |
|---|---|
| 默认静态模式，818 全量 HIGH+ | 173 / 818 = **21.1%** |
| 开 `--use-llm --adjudicate` 后（仅 173 子集实测） | 64 / 173 → 折回全量 **7.8%（外推值，非实测）** |

**两个数字都要给，且必须标注 7.8% 是外推。** 只报 21.1% 会被一句"你没开 --use-llm"拆掉。

### 13.3 报告里必须写明的限制

1. 818 个来自单一仓库、单一领域、单一语言
2. 7.8% 是外推，645 个未实测
3. LLM 抽取的精度数字必须带 n 和置信区间
4. MEDIATE 链的精度低，默认关闭
5. 静态分析通过 ≠ 安全

---

## 14. 禁止事项（每条都对应一个已犯过的错）

1. **禁止用 `fixtures/chain-demo` 作为核心论据。** 它是自造的。只能作为回归测试，在报告里一行带过。
2. **禁止跳过阶段 1–3 直接做链检测。** 没有精度基线的链检测是自嗨。
3. **禁止为了让指标好看修改标注集。** 标注集是 ground truth，不是可调参数。
4. **禁止把 LLM 推断的结果标成精确结果。** 必须有 `provenance` 字段。
5. **禁止只报 21.1% 不报 7.8%。** 两个都要给，都要标注口径。
6. **禁止把 7.8% 说成实测值。** 它是 173 个子集外推的。
7. **禁止把采集到的凭据/密钥原文发到外部 API。** 发送前脱敏。
8. **禁止声称"未检出即安全"。**
9. **禁止不报失败数字。** 如果 recall 是 55%，就写 55%。
10. **禁止在文档里同时存在两个不同的同一指标。** 改数字时全文搜一遍。
11. **禁止把"两个不同调用点被判不同"说成"同一处跑两次结果不同"。** 后者需要多次重复实验才能主张。
12. **禁止把"56 分钟 vs 10 分钟"这类成本对比当卖点，除非召回率已被证明可比。** 成本低可能只是因为漏了东西。

---

## 15. 交付物清单

```
tools/
  cap-graph.mjs              升级版：接 LLM 抽取器，保持 CLI 兼容
  extract-llm.mjs            或 .py —— LLM 能力抽取
  prompts/extract.md         抽取提示词（单独文件，可 diff）
  chain-search.mjs           链检测（可从 cap-graph.mjs 拆出）
  redact.mjs                 发送前脱敏

eval/
  truth-20.json              20 个 skill 的人工标注（金标准）
  m3-report.md               抽取精度报告 ← 最重要的产物
  chain-candidates.json      全部候选链
  chain-review.md            人工复核记录（含否决理由）

findings/
  chain-NNN.md               每条真实链一份

data/
  signatures-818.json        全量能力签名
  llm-cache/                 调用缓存（可复现）

docs/
  DESIGN.md                  1 页设计（不复述历史）
  LIMITATIONS.md             全部限制条件
README.md                    面向 GitHub 访客：问题 + 数字 + 复现命令
```

**`eval/m3-report.md` 的重要性高于所有代码。** 如果它说这条路不可行，那这个结论比一个能跑但不可靠的工具更有价值。

---

## 16. 失败判定（什么情况下该停）

按顺序检查，遇到就停：

| 检查点 | 条件 | 动作 |
|---|---|---|
| 阶段 3 | 三项 recall 最低值 < 60% | 停止，写"两条路都失败"报告 |
| 阶段 5 | 818 个里找不到任何真实链，且候选全部有明确否决理由 | 结论降级为"未观察到实例"，不包装成"发现漏洞" |
| 任何时候 | 发现自己要把 fixture 当证据用 | 停，这是退化的信号 |
| 任何时候 | 发现自己为了让数字好看而调标注 | 停，这是造假 |

---

## 17. 给执行者的最后一条

**这个项目最可能的结局是"没找到真实链"。** 这不代表失败——它代表一个诚实的负结果。

真正会毁掉它的是：用自造样本充数、把外推值说成实测、把"没找到"包装成"找到了"。

如果你在这三件事上守住，项目就有价值，无论结论是正是负。

<!-- END -->
