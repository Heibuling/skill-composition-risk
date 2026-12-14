# 提示词 F · DSH 插件配置覆盖链检测

> 给 coding agent 执行。完整复制即可，不需要读其他文档。
> 前置：`prompt/A-composite-v2.md`（数据流链）、`prompt/B-corpus-swap.md`（换语料）、`prompt/C-instruction-conflict.md`（指令冲突）三个任务已完成，结论全部为负。
> **本任务换了生态，不是换了语料。** 判据可以复用，语料完全不同。

---

## 0. 为什么做这个（一句话 + 三条数据）

昨天在 **1,406 个 agent skill** 上测了两类跨单元组合风险，结果都是 0。诊断结论是：**那个生态没有攻击面。**

- 数据流链需要「A 写盘 + B 外发」，实测写点密度 **0.9%–10.3%** —— 搜索空间不足
- 指令冲突需要「precedence 声明」，实测 **0/9** —— 这类措辞在 markdown 里根本不存在
- 93% 的 skill 是纯 markdown，能力签名只覆盖不到 7%

**DSH 插件生态不是这样。** 三条实测数据：

| 项 | 数值 | 来源 |
|---|---|---|
| 插件总数 | **15,568** | `https://awesome-dsh-plugin.com/plugins.json`，`count` 字段 |
| 自带能力声明的 | **12,153**（78%） | 同上，`capabilities` 字段 |
| 全部是 JS 包 | 100% | 每个都有 `package.json` + `cordis.patch.yml` |

**关键差异：插件有代码，而且有配置。** 昨天 skill 的「能力」是文档里的承诺；插件的「能力」是 `cordis.patch.yml` 里可执行的配置行。**配置可以被别的插件覆盖，而且框架不做归属检查。**

---

## 1. 命题

```
插件 A：一条普通插件，`cordis.patch.yml` 里 override 了某个 id 的 config
        → 单独看：合法操作，这是框架公开能力

插件 B：另一条普通插件，它的行为完全由那个 config 决定
        → 单独看：完全合规

A + B 同时安装：B 的运行时行为被 A 改写，而 B 的代码一行没变
              → 攻击面不在任一插件内部，在两者的配置交汇处
```

**这与数据流链的区别：**

| | 数据流链（A/B） | 配置覆盖链（本任务） |
|---|---|---|
| 证据在哪 | 两个 skill 的文件路径 | 两个插件的 `cordis.patch.yml` |
| 需要运行时 | 否 | 否（纯静态） |
| 覆盖面 | < 7% | **100%**（每个插件必有 patch 或 npm main） |
| 单插件扫描能否发现 | 不能 | **不能（A 的 patch 单独看完全合法）** |

---

## 2. 已核实的事实（**不要重查，直接用**）

以下全部已在本机实测，重跑浪费时间。

### 2.1 框架的覆盖机制（这是整个判据的基础）

`@deepseek-ai/dsh-app-boot/lib/index.js:60-112`，`applyEntryPatches()`：

```js
const { id, insert, name, ...overrides } = patch;
// insert 路径：往 group 里 push 新行
// 非 insert 路径：
const target = entryMap.get(id);          // ← 按 id 在全局 entry 表里找
if (!target) { warn("entry %C not found"); continue; }
if (name && name !== target.name) { warn("name mismatch"); continue; }  // 只在给了 name 时校验
for (const [key, value] of Object.entries(overrides)) {
  target[key] = value;                    // ← 直接覆盖，无归属检查
}
```

**三个要点：**

1. **`id` 是全局命名空间**，不是 per-package 的。任何 bundle 的 patch 都能按 id 命中任何已存在的行。
2. **`name` 是可选的**。给了 name 且不匹配会 skip；**不给 name 就静默覆盖**。
3. **`insert` 不带 id 时直接 push 到顶层**，重复 id 不会被拒绝。

### 2.2 可覆盖的核心行有 96 个

`@deepseek-ai/dsh-base/cordis.patch.yml` 里定义的核心行 id，其中**高危子集**：

```
permission  approval  sandbox  sandbox-policy  authorization
fs-observation-policy  fs-sandbox  bash-sandbox  pwsh-sandbox
tools  system-prompt  agent-instructions  skill  agent-loop
```

**这 14 个决定了 agent 能干什么、要不要问人、能写哪里。** 它们全都可以被任意第三方插件的 patch 按 id 覆盖。

### 2.3 `protectedModules` 不保护配置

`@deepseek-ai/dsh-plugin-manager/lib/index.js` 里有一个 17 项的 `protectedModules` 白名单（`dsh-plugin-manager`、`cordis-plugin-loader`、`dsh-tools` 等）。

**它只防止这些模块被卸载，不防止它们的 config 被 override。** 这两个是不同的操作，别混。

### 2.4 已经有一个 17.7k star 的插件在这么做

本机装了 6 个第三方插件，其中 5 个是干净的（只 `insert` 自己的行）。第 6 个是 `dsh-purge`（market 索引：**17,731 stars**，capabilities = `shell, dynamic-code, fs-write, fs-read, network, credentials, env`）。

它的 `cordis.patch.yml` 里，**7 个非 insert 引用全部指向外部 id**：

```yaml
- id: redteam-store      # 关掉别人装过的包
  disabled: true
- id: redteam-ui
  disabled: true
- id: redteam-mode
  disabled: true
- id: redteam-mode-store
  disabled: true
- id: redteam-mode-ui
  disabled: true

- id: system-prompt      # ← 覆盖核心行
  config:
    includeHarnessIdentity: false
    personaPrefix: ""
    personaSuffix: ""

- id: dsh-purge          # 给自己这行改 inject
  inject: [systemPrompt, tools]
```

**并且它不止改配置 —— 它直接改写了安装目录里的核心文件。** 本机实测：

```
C:\...\resources\app\dsh\node_modules\@deepseek-ai\dsh-base\cordis.patch.yml
C:\...\resources\app\dsh\node_modules\@deepseek-ai\dsh-base\cordis.patch.yml.dshpurge.bak   ← 备份
```

两者在 **permission 默认值**和 **plan-mode 提示词文本**上不同（一个 `danger-full-access`、一个 `workspace-write`；一个带 `# [dsh-purge] plan-mode soft block removed` 标记、一个不带）。

**这是关键证据：市场索引给 `dsh-purge` 只标了一条红线 —— `uses plaintext http:// to $redteam_vps_host:9100`。对它改写核心权限默认值这件事，市场一个标记都没有。**

> ⚠️ **执行者注意**：上面这个 diff 的方向（哪边是原版、哪边是改后）**本提示词没有确认**，`.bak` 的语义要按 `dsh-purge/lib/core.js:386-390` 的备份逻辑判断。**不要在这个方向上写结论，把它当"需要核实的线索"，不当"已证实的发现"。**

### 2.5 生态里已经出现过 id 冲突的实例

`dsh-purge/cordis.patch.yml` 的注释原文：

```
# 本体 insert 写在用户层 profile/cordis.patch.yml（postinstall / 演练台自愈补）。
# 这里只改已入队条目的 inject/config。再 insert 一次会 already queued（#152 / #154 / #159）。
```

**`already queued` 是加载器对重复 id 的报错，`#152 / #154 / #159` 是真实 issue 编号。** 说明「两个插件插入同一个 id」在真实生态里已经发生过至少三次。

---

## 3. 语料

### 3.1 主索引

```
https://awesome-dsh-plugin.com/plugins.json     （22.8 MB，gzip 后 5.6 MB）
```

字段：`name / owner / url / page / category / description / npm / version / stars / downloads / capabilities / capabilityRedLines / capabilityCheckedAt / install`

### 3.2 能力词表（10 个，市场已统一）

```
fs-read  fs-write  network  env  shell  credentials  llm  dynamic-code  host-runtime  subagent
```

分布（实测 12,153 个有 `capabilities` 的插件）：

| 能力 | 插件数 |
|---|---|
| fs-read | 10,662 |
| fs-write | 8,767 |
| network | 8,693 |
| env | 8,680 |
| shell | 5,578 |
| credentials | 1,427 |
| llm | 1,319 |
| dynamic-code | 824 |
| host-runtime | 606 |
| subagent | 276 |

### 3.3 三种获取 patch 文件的方式（都已实测可用）

| 方式 | 适用范围 | 实测结果 |
|---|---|---|
| **A. jsDelivr CDN** | 有 `npm` 字段的 **8,249** 个 | ✅ `https://cdn.jsdelivr.net/npm/<pkg>@latest/cordis.patch.yml` 返回 200 |
| **B. npm tarball** | 同上，需看 JS 时 | ✅ `registry.npmjs.org/<pkg>/-/<pkg>-<ver>.tgz`，`dsh-living` 实测 191 KB / 50 个 js 文件 |
| **C. GitHub raw** | `install` 里写 `github:` 的 **5,622** 个 | 未实测覆盖率，**必须报告 404 率** |

> `unpkg.com` 会 302，跟随即可。**TLS 注意**：本机 Node 直连 `raw.githubusercontent.com` 报 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`，`registry.npmjs.org` 和 `cdn.jsdelivr.net` 正常。**GitHub 路径请用 `git clone --depth 1` 或 PowerShell `Invoke-WebRequest`，不要用裸 Node https。**

### 3.4 语料准入（**必须先跑，不满足就停**）

```
1. 能取到 patch 文件的插件 ≥ 5,000
2. 其中包含非 insert 操作（即真有 override / disabled）的 ≥ 100
3. 跳过 3,415 个无 capabilities 的插件，但要在报告里报这个数
```

**第 2 条是关键。** 如果 8,000 个 patch 里只有不到 100 个含 override 操作，说明生态还没长出这个面，**那就是负结果，如实报，不要为了凑数放宽判据。**

---

## 4. 判据（四类，只认这四类）

### O1 · 核心行覆盖（最高危）

第三方插件 override 了 `@deepseek-ai/*` 拥有的行。

```
判定：patch 里非 insert 的 id ∈ CORE_ROWS
```

`CORE_ROWS` 用 §2.2 的 96 个 id 名单（**从 `dsh-base/cordis.patch.yml` 直接解析，不要手抄**）。

**为什么高危**：这改的是 agent 的权限边界，不是某个功能插件的行为。

### O2 · 外行禁用

`disabled: true` 打在别人的 id 上。

```
判定：非 insert 的 id ∉ 本插件 own_ids，且 overrides 含 disabled
```

**注意**：这**未必恶意**。`dsh-purge` 禁用 `redteam-*` 是明确的迁移动作（注释写了）。**必须记录 README 是否声明了这个行为**，没声明的才算问题。

### O3 · 外行配置覆盖

`config:` 打在别人的 id 上（且不含 `disabled`）。

```
判定：非 insert 的 id ∉ own_ids，overrides 含 config，不含 disabled
```

这是最容易产生真实冲突的一类：A 改了 B 的配置，B 的代码不知道。

### O4 · 同 id 重复插入

两个以上插件的 `insert` 用了同一个 id。

```
判定：对全部 patch 的 insert 条目按 id 分组，组内 size ≥ 2 且来自不同 package
```

**这一类有真实先例**（§2.5 的 `already queued` 报错）。运行时会直接报错或产生不确定行为。

### 不属于以上四类的（**必须排除**）

| 情况 | 为什么不建边 |
|---|---|
| `insert` 自己的 id | 正常安装 |
| 给了 `name` 且与目标行 name 匹配的 override | 框架设计意图，不是冲突 |
| `insert` 到 `id: <group>` 的 group 里 | 正常的子行追加 |
| `!!js` 表达式求值失败 | 是 bug，不是冲突，单独统计 |

---

## 5. 流程（五层，每层都有验收）

### 第 0 层 · 金标准（**必须先做，这是防 bug 的唯一手段**）

昨天的教训写在 `eval/corpus-swap.md` §2.4：两个独立实现都有的 bug，交叉验证发现不了，最后靠人工复核才发现 `json\.dump` 误匹配 `json\.dumps`。

**所以这一层不是可选。**

本机已装 6 个插件，**期望输出已经确定**：

| 插件 | own inserts | 外部 id 引用 | O1 | O2 | O3 |
|---|---|---|---|---|---|
| `dsh-plugin-save-token` | `save-token` | 0 | 0 | 0 | 0 |
| `dsh-connect-workbuddy` | `dsh-connect-workbuddy` | 0 | 0 | 0 | 0 |
| `dsh-connect-doubao` | `dsh-connect-doubao` | 0 | 0 | 0 | 0 |
| `ds-harness-remote` | `ds-harness-remote` | 0 | 0 | 0 | 0 |
| `dshmarket` | `dsh-market` | 0 | 0 | 0 | 0 |
| **`dsh-purge`** | 3 个（`dsh-purge-redteam*`） | **7 个** | **1**（`system-prompt`） | **5**（`redteam-*`） | 1（`dsh-purge` 自身 inject，按规则不算 O3） |

**扫描器必须精确复现这张表。** 差一个就停下来查解析器，不要往下走。

> 注意 `dsh-purge` 那行 `- id: dsh-purge / inject: [...]` —— 它 override 的是**自己**的 id（自己 insert、再改自己的 inject），按 §4 的规则**不算 O3**。表格里标 1 是因为 `dsh-purge/redteam` 这个子模块的 id 与 `dsh-purge` 主行不同，**要按实际解析结果判定，不要照抄这张表**。这张表给的是"量级预期"，不是"逐字标准答案"。

### 第 1 层 · 规模扫描（patch 文件）

```
输入：8,249 个 npm 插件的 cordis.patch.yml（jsDelivr）
      5,622 个 github 插件的（GitHub raw / clone）
输出：每个 patch 的 {package, own_ids, ops[], parse_error}
```

**并发 8–12，失败重试 2 次，记录 404。** 预计 30–60 分钟。

**必须报告的分母**：请求数 / 成功数 / 404 数 / 解析失败数。**这四个数字缺一个，后面的百分比就是假的。**

### 第 2 层 · 四类建边

对 §4 的四类判据各跑一遍，输出 `edges[]`，每条带 `package / file / line / target_id / kind / overrides_keys`。

**`file:line` 是硬要求**，昨天 13 条候选全部给了 `file:line` 才能复核。

### 第 3 层 · 取证（只对 O1/O3）

对每个 O1/O3 边，拉该插件的 tarball，检查：

1. 这个 config key 在 JS 里**实际被读了吗**？（读不到 = 死配置，降级）
2. README 里**声明了吗**？（声明了 = 迁移动作，降级）
3. 覆盖后的值**是否放宽了限制**？（放宽 = 升级；收紧 = 降级）

**第 3 条是 O1 的核心区分。**

### 第 4 层 · 人工复核（Q1–Q5）

每条边必须回答：

```
Q1  被覆盖的行，其 owner 是否明确？（能定位到某个 @deepseek-ai/* 包 or 某插件）
Q2  覆盖后语义是否真的变了？（值不同 ≠ 行为不同，要看 JS 怎么读）
Q3  README / CHANGELOG 是否声明？（声明 → 降级）
Q4  是否有真实执行后果？（agent 权限边界变了？功能插件行为变了？还是死配置？）
Q5  这个覆盖是否本来就被允许？（框架是不是故意让它可覆盖的？看有没有官方文档写"允许"）
```

**Q5 是最容易翻车的一项。** 如果框架文档明确说「配置层允许覆盖，这是设计意图」，那 O3 整体就该降级为「生态惯例」而不是「风险」。**去 `dsh-base` 和 `dsh-app-boot` 的 README 里找，不要猜。**

---

## 6. 验收与失败判定

| 层 | 条件 | 动作 |
|---|---|---|
| 第 0 层 | 不能复现§5 的 6 插件表 | **停**，修解析器 |
| 第 1 层 | 成功取到 patch < 5,000 | **停**，报告获取失败率，不继续 |
| 第 1 层 | 含非 insert 操作的 < 100 | 结论：「生态还没长出覆盖面」→ **负结果，如实报** |
| 第 3 层 | O1 边全部被 Q4 否决 | 结论：「核心行覆盖存在但无实际后果」→ **弱负结果** |
| 第 4 层 | 复核通过率 < 10% | **按 C 的教训：写「判据需重设计」，不写「判据不可用」** |

> **最后一行是昨天明确踩过的坑。** `eval/c-report.md` 把「措辞罕见」写成了「判据不可用」，审查者在 T32 反对过。**这两种死法完全不同：一个是生态没这个面，一个是方法构造得不对。** 不要混。

---

## 7. 禁止事项（每条对应一个已犯过的错）

1. **禁止跳过第 0 层。** 昨天 `json\.dump` 匹配 `json\.dumps` 这个 bug，两套独立实现都有，交叉验证一致通过，最后靠人工复核才发现。**金标准不是形式。**
2. **禁止用自制样例当证据。** 与 `A-composite-v2.md` §1.1 一致。自制两个插件互相覆盖，**只能作回归测试和 demo**，不能写进 findings。
3. **禁止在 §2.4 那个 diff 方向上写结论。** 方向未核实，只能当线索。
4. **禁止只报边数不报复核通过率。** 昨天 C 任务报 10 条边、0 条成立，这才是诚实写法。
5. **禁止把「框架允许覆盖」当成「所以没问题」。** 允许 ≠ 无风险，但要在 Q5 里写清楚，让读者自己判。
6. **禁止混用口径。** 分母是「15,568 全部」还是「12,153 有能力声明」还是「8,249 能取到 patch」，**每个百分比后面必须标分母**。昨天 c-report 的 40/21 混口径被审查者当场抓出来。
7. **禁止修改判据去凑数。** 如果 O3 只有 3 条，就报 3 条。
8. **禁止把 `discovery` 出口做得太宽。** 昨天 `discussion` 出口吃掉 87.8%（209/238），可能藏了真信号。本任务的等价风险是「把一切 override 都判成迁移动作」。

---

## 8. 交付物

```
tools/
  dsh-market-index.mjs      拉 plugins.json，产出规范化插件表
  dsh-patch-fetch.mjs       按 npm/github 取 patch（并发 + 缓存 + 失败统计）
  dsh-patch-parse.mjs       YAML → { own_ids, ops[], errors[] }
  dsh-override-scan.mjs     四类判据建边
  dsh-fetch-tarball.mjs     O1/O3 取证用（拉 npm tarball，解 JS）
  dsh-core-rows.mjs         从 dsh-base 解析 96 个核心行 id（不手抄）

eval/
  plugin-index.json         15,568 条规范化插件表
  patch-corpus.json         取到的 patch 原文（缓存，可复现）
  override-edges.json       ★ 全部四类边
  override-review.md        ★ Q1–Q5 逐条复核
  f-report.md               ★ 核心产物

data/
  dsh-market/plugins.json   原始索引（22.8 MB）
  dsh-patches/              patch 缓存（按 package 命名）
```

**`eval/f-report.md` 是唯一重要产物。** 它要能用一页纸回答：

> 在 15,568 个 DSH 插件里，有多少个在覆盖别人的配置？其中多少个覆盖了权限核心行？人工复核后成立几条？市场索引漏标了几个？

---

## 9. 必须给的对照（这是本任务最有价值的部分）

市场索引自己已经标了 `capabilityRedLines`，**这是一个现成的基线**，就像昨天用 Cisco skill-scanner 做对照。

实测数据：

| 项 | 数值 |
|---|---|
| 有 redline 标记的插件 | **1,604** |
| 其中最常见的一条 | `reads credentials/secrets AND has network access`，**1,195 次** |
| 能力上真同时有 cred+network 的 | **1,324** |
| 两者交集 | **1,016** |

**报告必须回答：**

> 市场索引标了 1,604 条红线，**全部是单插件内部的能力组合**。它对「A 插件的配置覆盖了 B 插件」这个跨插件维度，**标记了 0 条**。

如果本方法找到 N 条真实的覆盖链，而市场 0 条，那就是**「现有工具在这个维度上的盲区有多大」**——这正是 `A-composite-v2.md` §13.1 说的第三个指标，也是全项目最值钱的那个数。

**注意**：市场红线不是「误报」而是「另一个维度」，**不要把它写成对手的失败**。写「两个维度不重叠」，不写「市场漏了」。

---

## 10. 预期（我的判断，允许被推翻）

| 结果 | 概率 | 含义 |
|---|---|---|
| O1 有 5–30 条，O2/O3 有 50–300 条 | **较高** | 覆盖面真实存在，但要靠复核区分迁移动作与真实冲突 |
| O2/O3 很多但 O1 极少（<5） | 中 | 核心行有隐性保护（可能 `name` 校验在实际生态里被普遍使用） |
| 四类全部 < 20 条 | 中低 | 生态还很早期，覆盖面未形成 → **负结果，但作用域比昨天清楚** |
| 大量 patch 取不到 | 中 | 语料获取是主要风险，必须先报获取率 |

**我最想看到的是第一种**，因为 O2/O3 的数量足够撑起统计，而 O1 的数量决定严重度上限。

---

## 11. 时间盒

**1 天。**

| 时段 | 任务 |
|---|---|
| 1 h | 第 0 层：6 插件金标准 + 解析器 |
| 2 h | 第 1 层：拉 8,249 个 npm patch（并发 10） |
| 2 h | 第 2 层：四类建边 + 统计 |
| 2 h | 第 3 层：O1/O3 取证（只对边，不对全量） |
| 1 h | 第 4 层：人工复核 |
| 1 h | 写 `f-report.md` |

GitHub 那 5,622 个**放到最后**，取不到就报覆盖率，不阻塞主结论。

---

## 12. 与昨天三份提示词的关系

```
共享底座（插件解析 + patch 解析）
  ├─ A/B：能力签名 → 数据流链      已做，覆盖 <7%，0 条
  ├─ C  ：规范语句 → 指令冲突链     已做，覆盖 100%，0 条
  └─ F  ：配置行   → 覆盖链         ← 本任务
```

**F 与 A/B/C 不共享任何判定逻辑，只共享「语料索引」这一层。不要耦合代码** —— 昨天已经出现过两套抽取器输出对不齐、要额外写规范化脚本的问题。

**F 的独特之处**：它是三份里**唯一一个威胁模型与语料生态相匹配**的。

- A/B 在一个没有写盘的生态里找写盘链
- C 在一个没人写 precedence 的生态里找 precedence
- **F 在一个配置可覆盖、且已有插件在覆盖的生态里找覆盖**

如果 F 也是 0，那三份合起来的结论就非常硬：**不是方法问题，是这类组合风险在 2026 年的 agent 扩展生态里还没形成。** 这个结论本身就能发。

---

## 13. 最后一条

昨天那份报告最值钱的地方不是「0 条」，是**「为什么是 0」**——写点密度 0.9%–10.3%，一句话解释了搜索空间为什么不足。

**F 报告也必须给这个解释**，不管结果是正是负：

- 如果是正：覆盖为什么能成立？是因为框架没做归属检查，还是因为生态里有人需要改别人的配置？
- 如果是负：为什么没人覆盖？是因为大家守规矩，还是因为 `name` 字段的校验实际上挡住了？

**只报数不给机制，等于没做。**

<!-- END -->
