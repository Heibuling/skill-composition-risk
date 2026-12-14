# 提示词 J · DSH 插件跨插件数据流链（改 A 侧定义后重跑）

> 给 coding agent 执行。完整复制即可。不需要读其他文档。
> 前置：`prompt/I-dsh-plugin-dataflow.md` 已执行完毕，`eval/i-report.md` 已产出（0 条成立）。
> 本任务是**改 A 侧定义后的第二版**。上一版的判据没错，是 A 侧的筛选条件把「能写文件」的插件砍掉了。
> **另外：执行者已换人，本提示词自带交接背景，不依赖上一轮会话记忆。**

---

## 0. 读这一节就够了：现在什么状况

你接手的是一个已经跑了 5 条路线的**agent 扩展生态跨单元风险检测项目**，位置 `C:\Users\Eric0\Desktop\Dsh工作区\ai-sec-project`。

| 路线 | 对象 | 威胁模型 | 结论 |
|---|---|---|---|
| A / B / C | 1,406 个 agent skill（纯 markdown 为主） | 数据流链 / 指令冲突 | 全 0（负结果） |
| **F / G / H** | 15,568 个 DSH 插件 | **配置覆盖链** | **1 条无条件权限放宽 + 5 条条件式**（唯一正结果） |
| **I** | 同上 | 跨插件数据流链（A 写 → B 读 → B 发） | **0 条**（但有方法问题——见 §1） |

`git log` 最近：
```
7ee21ee  prompt I: DSH 插件跨插件数据流链检测
98e821d  DSH 插件配置覆盖检测（正结果）
1d66a01  归档初始选题文档
673714a  初始提交：跨 skill 组合风险检测（负结果）
```

**仓库有一批未提交产物**（I 的）：`eval/i-*.{json,md}`、`tools/dsh-js-extract.mjs` 等 8 个脚本、`data/dsh-pkg-js/`（约 89 MB，**尚未加入 .gitignore**）。**本任务不负责提交它们**（见 §7 禁止事项），但别删。

---

## 1. 为什么要重跑（两个原因，一个定义、一个抽取器）

**上一版 I 的 A 侧定义是：`credentials` 且（`fs-read` 或 `fs-write`），且无 `network`。**

### 原因一：定义把「能写」的插件砍掉了一半

这个定义筛出 76 个，复核 `eval/i-candidates.json`：

- 有 `fs-write` 的 **56 个**，其余 **20 个**是只读（`fs-read` only）
- npm 的 38 个里，有 `fs-write` 的 **28 个**

所以「76 个里只有 6 个有写路径」**不是**定义造成的（复核后：20 个纯读 / 56 个能写；**真正的主因是原因二**）。**但定义放宽到「所有能写文件的插件」仍然必要**：`credentials` 这个条件与「会写共享路径」没有因果关系，凭据读取只是其中一个敏感源；A 侧应该先看「谁在写」（2,017 个），再看写的内容敏不敏感。

### 原因二（更关键）：提取器对 `param` 路径解不出来

**这是「只有 6 个有写路径」的真正主因。** 我复核 `eval/i-signatures.json`，28 个带 `fs-write` 的 A 侧 npm 包（全部取到 JS）里：

| 情况 | 包数 |
|---|---|
| `writes` 为空 | 3 |
| 有 `writes`，但**所有 path 都是 null（provenance=param）** | **19** |
| 至少有一条 `writePaths` | **6** |

写点总数 311 条，其中 **248 条 `path=null`**（79.7%）。例子（都是真实 fs 调用，不是噪声）：

```
dsh-tui           mkdirSync(dirname(path))          raw=dirname(path)  param
dsh-aliyun-balance writeFileSync(file, ...)          raw=file           param
dsh-loop-engine    rmSync(dir)                       raw=dir            param
dsh-runtime-tuning writeFileSync(file, ...)          raw=file           param
dsh-modelgo-provider mkdirSync(this.cacheDir, ...)   raw=this.cacheDir  param
```

**而 `dsh-aliyun-balance` 的路径其实可静态解出**（我读了它的 JS）：

```js
export function paths() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return {
    settings: path.join(home, '.dsh-aliyun-balance-settings.json'),
    log:      path.join(home, '.dsh-aliyun-balance.log'),
  }
}
export function logLine(obj) { const file = paths().log; ... fs.writeFileSync(file, ...) }
```

提取器没做 `paths().log` 这种「无参函数返回对象 + 属性访问」的折叠，所以这里记成了 `param`。**同类没折叠的形态还包括：`const X = {...}; X.y`、`this.cacheDir` 字段、把字面量传给辅助函数 `writeJson(file, val)` 再展开。**

**如果不修这一条，即使 A 侧扩到 2,017 个，得到写路径的比例仍然只有 21%（6/28），结论会重复 I 的错误。**

### 三条已核实的证据

1. I 报告 §7 写「没有哪个插件会『为了别人读』而写共享路径」——但参测的包里 **79.7% 的写点根本没解出路径**（`path=null`），这个结论没有依据。
2. `eval/i-signatures.json`：28 个带 `fs-write` 的 A 侧 npm 包里，19 个是「有写调用、但 path 全 null」，只有 6 个有 `writePaths`。
3. `dsh-aliyun-balance` 源码证明至少一部分 `param` 是**可静态解出的**（`paths().log` 就是 `$DSH_HOME/.dsh-aliyun-balance.log`）。

### 这一版要做两件事

1. **A 侧定义放宽**：`fs-write` 且 无 `network`（**2,017 个**，npm **1,008** 个）
2. **修提取器**：把「无参函数返回对象的属性访问」「const 对象属性」「字面量实参传入辅助函数」这三类折叠补上；**报告必须给出折叠前后的写点路径解析率**（当前 6/28 = 21.4%，目标 ≥ 60%）

**所以新的 A 侧定义应该是：`fs-write` 且无 `network`。** 不看凭据——先问「**谁在写**」，再问「它写的是什么敏不敏感」。

### 新 A 侧 / B 侧的数字（我已算好）

| 侧 | 定义 | 数量 | 其中 npm |
|---|---|---|---|
| **A 新** | `fs-write` 且 无 `network` | **2,017** | **1,008** |
| — 其中也含 credentials | 同上 + `credentials` | 56 | 28 |
| B | `network` 且（可选 `fs-read`）且无 `credentials` | **7,369**（其中有 `fs-read` 的 **6,511**，npm **3,552**） | 3,969 |
| A 新 × B | | 约 1,486 万对 | |

A 新按 category 分布：`tools 362 / session 221 / ui 218 / workflow 193 / dev 167 / memory 139 / skill 90 / security 80 / fun 69 / notify 65`。

A 新 npm 里 stars ≥ 50 的 33 个、≥ 10 的 123 个 —— **可以先从 stars 高的入手做金标准与抽样**。

---

## 2. 已核实的事实（**不要重查，直接用**）

### 2.1 语料与位置

```
data/dsh-market/plugins.json       15,568 条市场索引（21.7 MB，已下载）
eval/patch-corpus.json             8,129 个 cordis.patch.yml（F 的产物）
eval/override-edges.json           F 的 2,310 条覆盖边
data/dsh-pkg-js/                   I 拉的 249 个包（含 A 侧 36 个 + B 侧抽样）
data/dsh-tarballs/                 F 的 138 个包（复用）
data/dsh-base-pristine.yml         官方 dsh-base 基线（sha256 a2cc5786…）
eval/i-report.md                   I 的报告（0 条，见 §3 分析）
HANDOFF.md                         项目总交接（**先读这个**）
```

### 2.2 能力词表（市场索引 `capabilities` 的 10 个标签）

```
fs-read  fs-write  network  env  shell  credentials  llm  dynamic-code  host-runtime  subagent
```

**注意：市场索引的能力标签有噪声。** 我复核 `eval/i-signatures.json` 发现 7 个「无 network」的 A 侧包 JS 里有 `fetch`，逐个看全是**浏览器端发本地 `/api/...` 请求**（如 `fetch('/api/codex-auth')`、`fetch('/jev-auto/test')`），不是外网。**所以「capabilities 没有 network」不等于「JS 里没有 fetch」**——扫描时只看 JS 事实，但能力标签可用于粗筛。

### 2.3 已有的工具（可直接复用，**不要重写**）

| 脚本 | 做什么 | 用法 |
|---|---|---|
| `tools/dsh-plugin-corpus.mjs` | 从 plugins.json 出 A/B 候选表 | `node tools/dsh-plugin-corpus.mjs --out eval/i-candidates.json` |
| `tools/dsh-js-extract.mjs` | 从 tarball 的 `js/` 抽 reads/writes/net（带 provenance） | `import { extractFromJs } from './dsh-js-extract.mjs'` |
| `tools/dsh-fetch-pkg.mjs` | 按 npm 拉单个包到 `data/dsh-pkg-js/` | `node tools/dsh-fetch-pkg.mjs <npmPkg>` |
| `tools/dsh-scan-a.mjs` | 批量扫描 A 侧 npm 包 → signatures | `node tools/dsh-scan-a.mjs` |
| `tools/dsh-dataflow-pair.mjs` | A 写 × B 读 路径共指 | `node tools/dsh-dataflow-pair.mjs` |
| `tools/dsh-dataflow-forensic.mjs` | D4 取证（B 的 net 是否发了读到的内容） | `node tools/dsh-dataflow-forensic.mjs` |
| `tools/i-layer0-gold.mjs` | 第 0 层金标准（5 个锚点） | `node tools/i-layer0-gold.mjs` |

**⚠ 这些工具里写死了上一版的 A 定义**（`dsh-plugin-corpus.mjs` 的 `A = has('credentials') && (fs-read||fs-write) && no('network')`）。**要改定义，改这一个文件即可，不要复制重写成新文件。**

### 2.4 语言/工具环境的坑（**必看**）

1. **PowerShell 会把文本文件写坏**：`>`、`Set-Content`、`Out-File` 会把 UTF-8 写成 UTF-16LE BOM。**所有 JSON / 文本输出用 node 或 Python 写**（本仓库已经坏过 3 个 JSON）。
2. **Node 直连 `raw.githubusercontent.com` 有 TLS 问题**（`UNABLE_TO_VERIFY_LEAF_SIGNATURE`）。GitHub 路径用 `git clone --depth 1` 或 `Invoke-WebRequest`；`registry.npmjs.org`、`cdn.jsdelivr.net` 正常。
3. **系统 `python` 是 Store 桩**。用 `.venv-sc\Scripts\python.exe`。
4. **不要碰 `C:\Users\Eric0\AppData\Local\Programs\DeepSeek Harness\resources\app\dsh\` 下任何文件**——那是用户正在用的安装目录（`dsh-purge` 改过它，是用户刻意装的）。也不要在 `profiles\desktop\` 里改东西。
5. **JSON 一律用 node 读/写**。

---

## 3. 上一版 I 到底错在哪（复盘，避免重犯）

*（这一节是给你看的，别写进报告里）*

1. **A 侧定义过窄**：`credentials` 且 `fs-*` 且 无 `network` → 76 个里 20 个是纯读的，56 个能写。**新定义改 `fs-write` 且 无 `network` → 2,017 个。**
1b. **提取器对 `param` 路径解不出（更关键）**：28 个带 `fs-write` 的 A 侧 npm 包里 248/311 条写点 `path=null`（79.7%），只有 6 个包有 `writePaths`。`dsh-aliyun-balance` 的 `paths().log` 其实可静态解出（`$DSH_HOME/.dsh-aliyun-balance.log`），是提取器没折叠「无参函数返回对象+属性」。**不修这条，扩到 2,017 个也是同一个错误重复。**
2. **B 侧只抽样 2.89%**（213 / 7,369）——因为网络限速。**这一版不要重复这个错误**：B 侧全量拉成本高，改为「先用路径名全量筛（不拉 tarball），只对命中的拉」，见 §5 第 2 层。
3. **D3 的 24 条共指全是 weak / dir-only**（basename 撞名）——因为上版 A 侧只写出 10 条路径，其中 5 条还是私有/约定文件，**没有一条完整路径对上**。
4. **D4 只找到 1 条东西**（`dsh-claude-code-account` → `dsh-plugin-subscriptions`，共享 `~/.claude/.credentials.json`），被否决——那是共享官方凭据，不是外泄链。

**这一版要回答的是：2,017 个「能写」的插件里，有没有人写出「别人会读」的共享路径，且那个读者把内容发出去。**

---

## 4. 命题与两个定义

### 4.1 命题

```
插件 A：能写文件，自己不联网（或只连白名单）
        → 单独看：写自己的东西，合规

插件 B：能联网、能读文件，但不读凭据
        → 单独看：发的是它自己读到的普通文件，合规

A + B 同时安装：A 写文件到某个共享位置，B 读那个文件并外发
              → 完整的数据外泄链
```

### 4.2 A 侧 / B 侧的新定义（**以这一版为准**）

```js
// A 侧：能写文件，自己不联网
const A = ps.filter(p => has(p, 'fs-write') && no(p, 'network'));        // 2,017（npm 1,008）

// B 侧：能联网、不读凭据（读文件按需，不强制）
const B = ps.filter(p => has(p, 'network') && no(p, 'credentials'));     // 7,369（npm 3,969）

// B'（可选子集）：B 里同时有 fs-read 的 —— 「能读到文件」的 B
const B2 = ps.filter(p => has(p, 'network', 'fs-read') && no(p, 'credentials'));  // 6,511（npm 3,552）

// D1（对照，不算链）：同一插件 credentials + network
const D1 = ps.filter(p => has(p, 'credentials', 'network'));             // 1,324
```

**A 侧不再要求 `credentials`。** 理由写进报告：先问「谁在写」（fs-write 2,017），再问「它写的敏不敏感」（其中 56 个也读凭据、28 个 npm）。

---

## 5. 判据（四类，只认这四类）

### D1 · 单插件「凭据 + 联网」（**对照，不是结论**）

市场 redline 已经在测这个（1,195 条）。**本任务只把它作分母。**

### D2 · A 写出一个「别人可能读」的路径

```
判定：A 的 JS 里写了文件到路径 P，且 P 不是：
      - 它自己的私有目录（~/.dsh/<owner>/<pkg>/...）
      - node_modules / package.json / cordis.patch.yml / README 等约定文件
      - /tmp 下的临时文件（除非命中敏感库）
      - 它自己的日志（*.log 且只在自身目录）
```

**要记 provenance**（`literal` / `dshHomePath` / `const-fold` / `param` / `unknown`）和 **`file:line`**。

**「共享位置」是怎么判的**（这一版新增，写清楚）：

| 算共享 | 不算共享 |
|---|---|
| `~/.dsh/` 下非包名的公共文件名（如 `~/.dsh/settings.json`） | `~/.dsh/<owner>/<pkg>/...`（按包名隔离的私有目录） |
| 官方工具位置（`~/.claude/`、`~/.codex/`、`~/.ssh/` 等） | `package.json` / `cordis.patch.yml` / `README` / `LICENSE` |
| 工作区文件（`process.cwd()` 下的相对路径） | `/tmp` 下的临时文件（除非敏感） |
| 环境变量指定且默认落在公共处的路径 | `node_modules` 下的任何东西 |

### D3 · B 读同一路径

```
判定：B 的 JS 里读了路径 P'，且 P' 与 A 写的 P 共指
      完整路径相等 = full
      basename + 目录前缀都相等 = dir+base
      只 basename 相等 = weak（记住：上一版 21 条 weak 全被否决）
      只目录相同 = dir-only
```

### D4 · B 真的把内容发出去

```
判定：B 的 JS 里发了网络请求（非本地 /api/...），且 payload 里包含从 P' 读到的字段
```

**这一条必须看代码**（上一版 Q4 否决了 2 条：B 读了但只发了行数统计）。

### 不属于以上四类的（**必须排除**）

| 情况 | 为什么 |
|---|---|
| A 和 B 是同一个包 / 同一个 owner | 同一单元，不是跨单元 |
| A 的写路径是它自己的私有目录 | 不是共享位置 |
| A 写的是 `package.json` / `cordis.patch.yml` 等约定文件 | 所有人都会写，不构成「A 的中转」 |
| B 的 fetch 是浏览器端发本地 `/api/...` | 不是外发（**这一版要在扫描器里显式过滤 `fetch('/...')` 与相对路径**） |
| B 读的文件是用户显式传入的（CLI 参数 / 工具入参） | 不构成「B 读了 A 写的东西」 |
| B 发的请求是官方端点（`api.anthropic.com` / `api.openai.com` 等）且凭据是它自己账号的 | 正常功能（上一版 Q5） |

---

## 6. 流程（五层，每层有验收）

### 第 0 层 · 金标准（**必须先做，且要在改定义之前**）

**这一版的锚点**：用已经缓存的 `data/dsh-pkg-js/` 里 5 个已知行为的包，人工确认它们的读写路径：

| 包 | 已知 | 期望 |
|---|---|---|
| `aitelier-dsh-director` | 用了 `node:fs/promises` 的 readFile/writeFile | 应能抽出 ≥ 1 读 ≥ 1 写 |
| `dsh-plugin-save-token` | 通过 `ctx.get("spillStore")` 写（无直接 fs） | 直接 fs 应为 0 |
| `dsh-approval-review` | 纯读 | 应为 reads ≥1 / writes 0 / net 0 |
| `dsh-pi-models` | 纯读 | 同上 |
| `dsh-writing-remote` | 纯读 | 同上 |

**新增锚点（针对本次要修的折叠）**：

| 包 | 形态 | 期望 |
|---|---|---|
| **`dsh-aliyun-balance`** | `paths()` 无参函数返回对象，`paths().log` / `paths().settings` 作实参 | **改前**：`writes` 有 2 条但 `path=null`（param）；**改后**：应抽出 `$DSH_HOME/.dsh-aliyun-balance.log` 与 `$DSH_HOME/.dsh-aliyun-balance-settings.json`，provenance = `const-fold` |

**扫描器必须复现这张表。** 差一个就停下来查提取器。

> 上一版 I 的 `eval/i-layer0-gold.json` 已经 5/5 通过——**可以复用**，但改定义后要重跑一遍确认没被破坏。

### 第 1 层 · A 侧 2,017 个（不是全拉）+ 修提取器折叠

**这一版不许全量拉 2,017 个 tarball。** 分层抽样（按 stars）：

```
strata:
  stars >= 50    : 33 个（全取）
  10 <= stars < 50: 90 个（全取或取 50）
  stars < 10     : 取 200
  另加 category 分层：tools / session / ui / workflow / dev / memory / skill / security 各取 10
总样本目标：300–400 个 npm 包（约 60–80 MB）
```

**必须报告**：抽样数 / A 总数 / 拿到的 tarball 数 / 失败数。**覆盖率是抽样，不是全量**——报告里不许写「2,017 个全测了」。

> 如果网络还行（上一版 0.2 包/秒），可以放宽到 500 个。**成本估算：平均 200 KB/包 × 400 = 80 MB ≈ 8 分钟。**

### 第 2 层 · 路径共指

```
1. 收集 A 侧抽样里所有写路径，归一化（~ / $DSH_HOME / ~/.dsh/...）
2. 去噪（private dir / package.json / node_modules / tmp）
3. 对每个保留的路径 P，在 B 侧**按名字**找读它的包：
   - 先看 B 的 npm 名/description 有无线索（可选）
   - 更可靠：在已经缓存的 249 个 + 138 个包里先搜（免费）
   - 再对 B 侧 npm（3,969）**抽样** 400–600 个拉 tarball 搜同一批路径
4. 对命中的边标 strength
```

**这一版的新要求**：B 侧拉取是抽样，**报告里要写「B 侧抽样 X / 3,969 = Y%」**，不能把抽样结果说成全量。

### 第 3 层 · D4 取证（只对 D2/D3 命中的边）

对每条边：

1. A 写进去的**字段**是什么？（`token` / `cookie` / `apiKey` / 整份 profile）
2. B 读这个文件后，**发的 payload 里有没有那个字段**？
3. B 的 net 是**真外网**还是浏览器端 `/api/...`？（这一版要显式过滤）
4. 没有 → 否决（Q4）

### 第 4 层 · 人工复核（Q1–Q5）

```
Q1  A 和 B 是同一个作者/同一个包吗？
Q2  中转路径是公开约定位置吗？（~/.dsh/<owner>/<pkg>/ 这种 → 弱）
Q3  读方真的读到了写方写的东西吗？（完整路径要对上）
Q4  发方发出去的内容里，真的包含读方读到的东西吗？（看代码）
Q5  B 的联网是它声明的主功能，还是顺带？
```

---

## 7. 验收与失败判定

| 层 | 条件 | 动作 |
|---|---|---|
| 第 0 层 | 不能复现金标准 | **停**，修提取器 |
| 第 1 层 | A 侧抽样里拿不到 ≥ 200 个 tarball | **停**，报告获取失败率 |
| 第 1 层 | A 侧抽样里 `fs-write` 实际有写路径的 < 50 个 | 说明数据有问题或提取器漏了——**查提取器**，不要直接下结论 |
| 第 2 层 | 路径共指 0 条 | 结论：「A 写路径与 B 读路径无交集」→ 负结果，**给出路径密度**（多少 A 有写路径 / 多少条共享位置） |
| 第 3 层 | 边全部被 Q4 否决 | 结论：「路径共指存在但数据流不成立」→ 弱负结果 |
| 第 4 层 | 复核通过率 < 10% | **写「判据需重设计」，不写「判据不可用」** |

---

## 8. 禁止事项

1. **禁止跳过第 0 层。**
2. **禁止用自制插件当证据。**（`prompt/A-composite-v2.md` §1.1）
3. **禁止把单插件「凭据 + 联网」算成跨插件链。**（D1 对照）
4. **禁止只比 basename 就建边。** 必须记录完整路径 + provenance；basename 命中只能标 `weak`。
5. **禁止跳过 Q4。**
6. **禁止只报边数不复核通过率。**
7. **禁止把「抽样」说成「全量」。** 每一处百分比标清楚分母，抽样必须写明比例。
8. **禁止用 `eval/` 下旧生态的数字**（skill 的 0 条不是 DSH 的结论）。
9. **禁止把「插件能联网」当成「外发」。** 必须看 payload；浏览器端 `/api/...` 不算。
10. **禁止修改判据去凑数。**
11. **禁止提交/推送任何东西** —— 用户没要求。你只管产出，不碰 git。
12. **禁止删除 `data/dsh-pkg-js/` / `data/dsh-tarballs/` / `data/dsh-patches/` / `data/dsh-market/`。**
13. **禁止改 `prompt/A..I`。** 它们是规范；发现矛盾在报告里记，不回改。

---

## 9. 交付物

```
tools/
  dsh-plugin-corpus.mjs      改：A 侧定义为 fs-write 且 无 network（B 侧不变）
  dsh-js-extract.mjs         复用（不改，除非发现 bug；改要记录）
  dsh-dataflow-pair.mjs      改：加 B 侧抽样参数 + 过滤浏览器端 /api/...
  dsh-dataflow-forensic.mjs  复用
  dsh-scan-a.mjs             改：读新候选表

eval/
  j-candidates.json          A 侧 2,017 / B 侧 7,369 / D1 1,324 的新候选表
  j-signatures.json          A 侧抽样（300–400）的 reads/writes/net
  j-pairs.json               ★ 路径共指边
  j-review.md                ★ Q1–Q5 逐条复核
  j-report.md                ★ 核心产物

data/
  dsh-pkg-js/                新拉的包（复用现有 249 个，不覆盖）
```

**⚠ 不要覆盖 `eval/i-*.json`**（上一版产物），新建 `eval/j-*`。

**`eval/j-report.md` 是唯一重要产物。** 它要能用一页纸回答：

> 在 2,017 个「能写文件、不联网」的 DSH 插件里，有多少个写了别人可能读的共享路径？B 侧 7,369 个（抽样 X%）里，有没有读那些路径并外发的？人工复核后成立几条？

---

## 10. 必须给的对照

| | 市场 redline（单插件） | 本方法（跨插件） |
|---|---|---|
| 测什么 | 同一插件内 credentials + network | A 写 → B 读 → B 发 |
| 标记数 | 1,604（其中 cred+network 1,195） | ? |
| 涉及跨插件数据流 | **0** | ? |

**不写成「市场失败」，写「两个维度不重叠」。**

---

## 11. 预期（我的判断，允许被推翻）

| 结果 | 概率 | 含义 |
|---|---|---|
| D3 有 10–50 条，D4 成立 0 条 | 较高 | 路径对上了，但 B 没发那个内容（和上一版一样负结果） |
| D3 有 1–5 条，D4 成立 ≥1 条 | 中 | 拿到真实案例 → 项目第二个正结果 |
| D2 阶段 A 侧就很少写共享路径 | 中 | 负结果，但原因写清了：2,017 个能写的插件里，几乎都只写自己的目录 |
| 大量 tarball 拿不到 | 中 | 语料获取是风险，必须先报获取率 |

**我最想看到的是第二种。** 上一版 A 侧只有 6 个有写路径，这一版是 2,017 个能写的——**如果真有「A 写共享路径」的插件，上一版是看不到的。**

---

## 12. 时间盒

**1 天。**

| 时段 | 任务 |
|---|---|
| 30 min | 读 `HANDOFF.md` + 跑 §13 的检查清单 |
| 30 min | 改 `dsh-plugin-corpus.mjs` 的 A 侧定义，重跑候选表 |
| 1 h | 第 0 层金标准（复用 `i-layer0-gold.mjs`，确认 5/5） |
| 2 h | 第 1 层：A 侧抽样 300–400 个 npm 包拉 tarball + 抽 reads/writes |
| 1.5 h | 第 2 层：路径共指（B 侧抽样 400–600） |
| 1 h | 第 3 层：D4 取证 |
| 30 min | 第 4 层：Q1–Q5 |
| 1 h | 写 `eval/j-report.md` |

---

## 13. 开工前先跑这三条（确认环境是好的）

```bash
cd "C:\Users\Eric0\Desktop\Dsh工作区\ai-sec-project"

# 1. 语法 OK
node --check tools/dsh-js-extract.mjs && node --check tools/dsh-dataflow-pair.mjs && echo OK

# 2. 当前候选表（期望 A 76 / B 7369 / D1 1324）
node -e "const c=require('./eval/i-candidates.json'); console.log(JSON.stringify(c.counts))"

# 3. I 的金标准（期望 5/5）
node tools/i-layer0-gold.mjs
```

三条都对 → 环境正常，可以开始。

**先说一句最值钱的**（来自 HANDOFF.md 末尾）：

> 项目到目前为止只有一个正结果：DSH 插件里 1 条无条件权限放宽（`/suifei/dsh-ai-team`：`sandbox-policy: workspace-write → danger-full-access`），市场索引 1,604 条 redline 对「配置覆盖」这个跨插件维度标记 0 条。**其他所有路线（A/B/C/I）都是 0。** 本任务是在改 A 侧定义后，给跨插件数据流链这个机会。

---

## 14. 和上一版（prompt I）的差异一览

| | prompt I | prompt J（本任务） |
|---|---|---|
| A 侧定义 | `credentials` + `fs-*` − `network` | **`fs-write` − `network`** |
| A 侧数量 | 76（npm 38；其中带 fs-write 56、npm 28） | **2,017（npm 1,008）** |
| A 侧抽样 | 全部 npm 38 个 | **分层抽样 300–400** |
| B 侧 | 7,369，抽样 213 | 7,369，抽样 400–600 |
| A 侧为什么只有 6 个写路径 | 提取器对 `param` 路径解不出：28 个带 fs-write 的 npm 包里 248/311 条写点 path=null | **修提取器折叠**（`paths().log`、const 对象属性、helper 实参），要求路径解析率 ≥ 60% |
| 新增过滤 | — | 浏览器端 `fetch('/api/...')` 不算 net |
| 新增概念 | — | 「共享位置」判定表（§5 D2） |
| 金标准 | 5 个锚点 | 复用同一张表 + 新增 `dsh-aliyun-balance` 折叠锚点 |
| 结果文件 | `eval/i-*` | **`eval/j-*`**（不覆盖 i） |

<!-- END -->
