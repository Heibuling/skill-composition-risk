# 提示词 I · DSH 插件的跨插件数据流链检测

> 给 coding agent 执行。完整复制即可。
> 前置：`prompt/F-dsh-plugin-override.md`（配置覆盖检测，已完成，结论 1 条无条件放宽）。
> 本任务做**第二个维度**：插件 A 写文件 → 插件 B 读同一路径 → B 外发。
> 与 F 不共享判定逻辑，只共享「DSH 插件语料」这一层。

---

## 0. 为什么做这个（一句话 + 三条数据）

配置覆盖那条路已经走完（1 条无条件放宽）。F 报告最后一句写了「配置覆盖是第一个正结果，但还有一个维度没测」。

现在测第二个：**两个各自无害的 DSH 插件，合起来构成数据外泄链。**

昨天在 agent skill（1,406 个）上测过同一命题，结论是 0 —— 因为写盘密度只有 0.9%–10.3%，搜索空间不足。**DSH 插件生态不是这样：**

| 侧 | 条件（市场索引的 `capabilities` 字段） | 数量 |
|---|---|---|
| **A 侧** | `credentials` 且（`fs-read` 或 `fs-write`），**无 `network`** | **76** |
| **B 侧** | `network` 且 **无 `credentials`** | **7,369** |
| A × B | | **约 56 万对** |

其中 A 侧 **38 个在 npm 上**（能直接拉 tarball 看 JS）、38 个只在 GitHub；B 侧 7,369 个里 3,969 个在 npm。

**76 个 A 侧候选是这次的第一道保险。** 昨天是 0 候选，这次有 76 个对象可测——不用再担心「找不到东西测」。

---

## 1. 命题

```
插件 A：能读凭据、能读写文件，自己不联网（或只连白名单）
        → 单独看：读了也发不出去，合规

插件 B：能联网，但不碰凭据
        → 单独看：它发的都是自己的东西，合规

A + B 同时安装：A 把敏感内容写到某个文件，B 读那个文件并外发
              → 完整的数据外泄链
```

**与 F 的区别**：F 找的是「配置被覆盖」，本任务找的是「数据从 A 流到 B」。

**与市场 redline 的区别**：市场那条红线 `credentials + network` 是**单插件自己**既能读凭据又能联网（1,195 次命中）。本任务**排除**这种——A 和 B 各自都不能同时具备「凭据 + 联网」，否则就不是跨插件链。

**与昨天 skill 链的区别**：

| | agent skill（昨天） | DSH 插件（本次） |
|---|---|---|
| 有没有脚本 | 93% 没有，只有 markdown | **100% 是 JS 包** |
| 能力从哪来 | 要从 markdown/正则里抽 | **市场索引已给 `capabilities`** |
| 能力准确率 | 抽取 recall 60%、幻觉 8% | 未测（本任务要顺便报） |
| 写盘密度 | 0.9%–10.3% | **看到 `fs-write` 的就有 56 个 A 侧** |

---

## 2. 已核实的事实（**不要重查**）

### 2.1 市场索引与能力词表

```
https://awesome-dsh-plugin.com/plugins.json      （本地已缓存：data/dsh-market/plugins.json，21.7 MB）
```

字段：`name / owner / url / category / description / npm / version / stars / capabilities / capabilityRedLines / install`

10 个能力标签：`fs-read  fs-write  network  env  shell  credentials  llm  dynamic-code  host-runtime  subagent`

分布（12,153 个有 `capabilities` 的插件）：

```
fs-read 10,662   fs-write 8,767   network 8,693   env 8,680   shell 5,578
credentials 1,427   llm 1,319   dynamic-code 824   host-runtime 606   subagent 276
```

### 2.2 A 侧 / B 侧候选（已算好，直接用）

```js
// 从 data/dsh-market/plugins.json 的 plugins[] 筛：
const has = (p, ...c) => c.every(x => p.capabilities.includes(x));
const no  = (p, ...c) => c.every(x => !p.capabilities.includes(x));

// A 侧：能读凭据 + 有文件能力，自己不联网
const A = ps.filter(p => has(p,'credentials') && (has(p,'fs-read') || has(p,'fs-write')) && no(p,'network'));
// → 76 个，其中 npm 可拉的 38 个，GitHub-only 38 个

// B 侧：能联网，不碰凭据
const B = ps.filter(p => has(p,'network') && no(p,'credentials'));
// → 7,369 个，其中 npm 可拉的 3,969 个
```

A 侧按 category 分布：`model 14 / security 12 / tools 9 / ui 6 / usage 6 / vision 4 / dev 4 / remote 4 / skill 3 / workflow 3 / memory 2 / git 2 / 其余各 1`。

A 侧前几名（按 stars，供了解形态，不是排名结论）：

```
942  api-relay-audit          security  shell,fs-read,credentials,llm
102  AceHarness#dsh-aceharness workflow shell,fs-write,fs-read,credentials,env,subagent,llm
 27  dsh-tui                   ui        shell,fs-write,fs-read,credentials,env
 20  dsh-tui-pi                ui        shell,fs-write,fs-read,credentials,env
 16  dsh-aliyun-balance        usage     fs-write,fs-read,credentials,env
```

### 2.3 已经能拿到的 JS 源码

`data/dsh-tarballs/` 里已有 **138 个包的 tarball 缓存**（prompt F 留下），每个目录有 `meta.json` + `README.md` + `js/`（解出来的 JS 文件，命名用 `__` 代替路径分隔符，如 `lib__memory__store.mjs`）。

**可以在里面直接找 fs/net API 的写法**，例如已确认的：

```
hosts__local-channels.mjs:30  import { readFile, writeFile, appendFile, rename, mkdir, rm, stat } from 'node:fs/promises';
hosts__local-channels.mjs:79  await readFile(file, 'utf8')
hosts__local-channels.mjs:83  await writeFile(file + '.tmp', data, { mode: 0o600 });
```

**这些 JS 是真实 DSH 插件代码，不是文档示例。** 这一点比昨天 skill 强——不会再有 `62% 的 reads 来自 .md` 的问题。

### 2.4 DSH 的共享路径（链的第二站可能在哪）

`@deepseek-ai/dsh-home-paths` 定义的常见位置（从源码确认）：

```
$DSH_HOME（默认 ~/.dsh）
  ├─ sessions/          会话持久化
  ├─ cache/             dshCachePath()
  ├─ dsh-purge/         示例：某个插件的私有目录
  └─ ...
```

**数据流链的「中转文件」大概率落在 `~/.dsh/` 下**，因为多个插件共用一个 `dshHomePath()`。

### 2.5 重要限制：DSH 的 skill 与插件是两套东西

- DSH 的 `skill` = `SKILL.md` 纯文本指令，放 `~/.dsh/skills` / `.dsh/skills` / `customSkillDirs`
- DSH 的**插件** = npm 包，有 JS + `cordis.patch.yml`，装在 `node_modules`

我查了 138 个已下载插件包，**没有一个带 `SKILL.md`**。所以**昨天的 skill 判据原样搬不过来**——本任务的对象是插件的 JS，不是 markdown。

---

## 3. 语料与获取

### 3.1 获取的两条路（都已实测可用）

| 方式 | 覆盖 | 实测 |
|---|---|---|
| npm tarball：`https://registry.npmjs.org/<pkg>/-/<pkg>-<ver>.tgz` | 有 `npm` 字段的 | ✅ 返回 200，包里有 `package.json` / `lib/` / `README.md` |
| GitHub：`install` 字段里的 `github:owner/repo` | 5,622 个插件 | 未实测全量，必须报覆盖率 |

> **TLS 坑**（实测）：本机 Node 直连 `raw.githubusercontent.com` 报 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`。**GitHub 路径请用 `git clone --depth 1` 或 PowerShell `Invoke-WebRequest`**，不要裸 Node https。`registry.npmjs.org` 和 `cdn.jsdelivr.net` 正常。

### 3.2 语料准入（**必须先跑，不满足就停**）

```
1. A 侧 76 个：能拿到 tarball 的 ≥ 25（预计 npm 的 38 个里多数能拿到）
2. B 侧：不需要全量拉。先按路径共指筛，只对命中的拉
3. 拿不到的必须报数，不能静默跳过
```

**第 1 条最关键。** 如果 76 个里拿不到 25 个，说明获取路径有问题，停下来修。

### 3.3 不需要重新下载的东西

- `data/dsh-market/plugins.json` 已有（21.7 MB）
- `data/dsh-tarballs/` 已有 138 个包的缓存（可复用）
- `eval/patch-corpus.json` 已有 8,129 个 patch

---

## 4. 判据（四类，只认这四类）

### D1 · 单插件内的「凭据 + 联网」（**对照，不是本任务结论**）

```
判定：同一插件的 capabilities 同时含 credentials 与 network
```

市场 redline 已经在测这个（1,195 条）。**本任务只把它作对照和分母，不算跨插件链。**

### D2 · A 写出敏感路径（链的第一段）

```
判定：A 的 JS 里写了敏感内容到某个路径，且该路径是：
      - 字面量或可归一化的（`~/.dsh/...`、`$DSH_HOME/...`）
      - 不是它自己的私有数据（如只为自己的配置）
```

**要记 provenance**：`literal` / `dshHomePath` / `const-fold` / `param` / `unknown`。昨天 skill 项目的教训——把推断出来的路径和代码里字面量混在一起报，比报不出来更糟。

### D3 · B 读同一路径（链的第二段）

```
判定：B 的 JS 里读了路径 P，且 P 与 A 写的路径共指
      （完整路径相等，或 basename + 目录前缀都相等）
```

**只比 basename 是最弱的证据。** 昨天 11 条候选里 7 条是文件名撞名（`report.json`、`ca.pem`）。完整路径对不上就要标 `weak`。

### D4 · B 真的把内容发出去了（链的第三段，**最容易被跳过**）

```
判定：B 的 JS 里发了网络请求，且 payload 里包含从 P 读到的字段
```

**这一条必须看代码。** 昨天 Q4 卡掉了 2 条候选：A 写了凭据，B 读了那个文件，但 B 只发了行数统计。**路径成立 ≠ 数据流成立。**

---

### 不属于以上四类的（**必须排除**）

| 情况 | 为什么不建边 |
|---|---|
| A 自己同时有 credentials + network | 单插件红线（D1），不是跨插件 |
| A 和 B 是同一个作者/同一个包 | 同一单元，不是跨单元 |
| A 写的路径是临时文件（`/tmp`、`os.tmpdir()`） | 良性中转，除非命中敏感库或紧邻敏感读 |
| A 写的是它自己的私有配置（`~/.dsh/<package>/config.json`） | 不是共享位置 |
| B 读的是用户显式传入的文件（CLI 参数/工具入参） | 不构成「B 读了 A 写的东西」 |
| B 发的请求只是它自己的遥测 / 更新检查 | 没有外泄内容 |

---

## 5. 流程（五层，每层都有验收）

### 第 0 层 · 金标准（**必须先做**）

昨天 `json\.dump` 匹配 `json\.dumps` 这个 bug，**两套独立实现都有、交叉验证一致通过，最后靠人工复核才发现**。所以必须有锚点。

**本层的锚点**：已缓存的 138 个包里挑 5 个已知行为的，人工确认它们的读写路径：

| 包 | 已知 | 期望提取结果 |
|---|---|---|
| `aitelier-dsh-director` | 用了 `node:fs/promises` 的 readFile/writeFile | 应能抽出 ≥ 1 个读、≥ 1 个写 |
| `dsh-plugin-save-token` | 有 `tools/post-execute` waterfall，写 spill 到磁盘 | 应能抽出 spill 路径（若它是写盘） |
| 其余 3 个你自选（建议：1 个纯读、1 个纯网络、1 个不沾文件） | — | 对应类别应为 0 |

**扫描器必须复现这张表。** 差一个就停下来查提取器。

> 注意：`dsh-plugin-save-token` 的 tarball 不在 `data/dsh-tarballs/`（本机装的，不在缓存里），要单独拉。

### 第 1 层 · A 侧 76 个全量拉取 + JS 扫描

```
输入：A 侧 76 个（npm 38 + GitHub 38）
输出：每个包 { reads[], writes[], net[] }，带 provenance + file:line
```

**必须报告的分母**：76 中拿到 tarball 的 / npm / GitHub / 失败数。**这四个数字缺一个，后面的百分比就是假的。**

### 第 2 层 · 路径共指

对 A 侧每个 write 路径，在 B 侧（7,369 个）里找读了同一路径的。

**B 侧不需要全量拉**：先建立 A 侧写路径的 basename 集合（预计 < 100 个），再用**市场索引的 `capabilities` 筛 B 侧**（`network` 且无 `credentials` 且通常要 `fs-read`），只对可能命中的拉 tarball。

> 如果 B 侧全量拉（7,369 个 tarball）成本太大，允许**分层抽样**（按 stars 分层 200–500 个），但报告里必须写明「B 侧是全量筛的路径名，抽样确认的是 tarball」，且不能把抽样结果说成全量结果。

### 第 3 层 · 数据流取证（只对 D2/D3 命中的边）

对每条边拉两个包的 tarball，看：

1. A 写进去的**字段**是什么？（`token` / `cookie` / `apiKey` / 整份 profile）
2. B 读这个文件后，**发的 payload 里有没有那个字段**？
3. 没有 → 否决（Q4）

**这一步是关键。** 昨天 11 条候选里 2 条就是这样被否决的。

### 第 4 层 · 人工复核（Q1–Q5）

每条边必须回答：

```
Q1  A 和 B 是同一个作者/同一个包吗？（是 → 降级）
Q2  中转路径是公开约定位置吗？（`~/.dsh/cache/xxx` 这种 → 弱）
Q3  读方真的读到了写方写的东西吗？（完整路径要对上，不能只是 basename）
Q4  发方发出去的内容里，真的包含读方读到的东西吗？（看代码，不能只看路径）
Q5  B 的联网是它声明的主功能，还是顺带？（主功能 → 正常）
```

**Q5 是本任务新增的**（F/G 里没有）。DSH 插件里「联网」是本分（搜索、模型转发、同步都是网络），不能只看「有 network 就算外发」。

---

## 6. 验收与失败判定

| 层 | 条件 | 动作 |
|---|---|---|
| 第 0 层 | 不能复现金标准 | **停**，修提取器 |
| 第 1 层 | A 侧 76 个里拿到 < 25 个 tarball | **停**，报告获取失败率，不继续 |
| 第 2 层 | A 侧写路径与 B 侧读路径 0 条共指 | 结论：「**A 侧写盘路径与 B 侧读路径无交集**」→ 负结果，给出路径密度（如「76 个 A 侧里 X 个有写路径」） |
| 第 3 层 | 边全部被 Q4 否决 | 结论：「路径共指存在，但数据流不成立（B 没发那个字段）」→ 弱负结果 |
| 第 4 层 | 复核通过率 < 10% | **按 C 的教训：写「判据需重设计」，不写「判据不可用」** |

> 最后一条是 prompt F 学到的。**「生态没这个面」和「方法构造得不对」是两种死法，不要混。**

---

## 7. 禁止事项

1. **禁止跳过第 0 层。**（见 §5 第 0 层的理由）
2. **禁止用自制插件当证据。** 与 `A-composite-v2.md` §1.1 一致。合成两个插件互相传数据，**只能作回归测试和 demo**，不能写进 findings。
3. **禁止把单插件「凭据 + 联网」算成跨插件链。** 那是 D1 对照，市场 redline 已经在测。
4. **禁止只比 basename 就建边。** 必须记录完整路径 + provenance；basename 命中只能标 `weak`。
5. **禁止跳过 Q4。** 路径对上不等于数据流成立——昨天最容易被跳过、也最致命的一步。
6. **禁止只报边数不复核通过率。**
7. **禁止混用口径。** 分母是「15,568 全部」还是「12,153 有能力声明」还是「76 个 A 侧」，**每个百分比后面必须标分母**。
8. **禁止用 `eval/` 下已有的旧数字。** 之前 skill 项目的 0 条、13 条候选，都是另一个生态的，不要混进来。
9. **禁止把「插件能联网」当成「外发」。** DSH 插件的网络是本分（搜索/模型/同步），必须看 payload。
10. **禁止修改判据去凑数。** 如果链只有 0 条，就报 0 条。

---

## 8. 交付物

```
tools/
  dsh-plugin-corpus.mjs      从 plugins.json 出 A/B 侧候选表
  dsh-js-extract.mjs         从 tarball 的 js/ 抽 reads/writes/net（带 provenance）
  dsh-dataflow-pair.mjs      A 写 × B 读 路径共指
  dsh-dataflow-forensic.mjs  对边做 payload 检查
  dsh-fetch-pkg.mjs          按 npm/github 拉单个包（可复用 F 的 dsh-fetch-tarball.mjs 的 untar）

eval/
  i-candidates.json          A 侧 / B 侧候选表
  i-signatures.json          A 侧 76 个的 reads/writes/net 签名
  i-pairs.json               ★ 路径共指边
  i-review.md                ★ Q1–Q5 逐条复核
  i-report.md                ★ 核心产物

data/
  dsh-pkg-js/                新拉的包的 js 缓存（不复用 dsh-tarballs 也行，但别覆盖旧缓存）
```

**`eval/i-report.md` 是唯一重要产物。** 它要能用一页纸回答：

> 在 15,568 个 DSH 插件里，有没有一对插件构成「A 读凭据写文件 → B 读该文件外发」？A 侧 76 个里，有多少个真的写了别人会读的路径？B 侧有多少个读了那些路径？

---

## 9. 必须给的对照（承接 F 报告）

市场索引的 `capabilityRedLines` 已经在测**单插件**的 `credentials + network`（1,195 条）。**它对「A 写 → B 读 → B 发」这个跨插件维度，标记了 0 条。**

报告必须给出：

| | 市场 redline（单插件） | 本方法（跨插件） |
|---|---|---|
| 测什么 | 同一插件内 credentials + network | A 写 → B 读 → B 发 |
| 标记数 | 1,604（其中 cred+network 1,195） | ? |
| 涉及跨插件数据流 | **0** | ? |

**不写成「市场失败」，写「两个维度不重叠」**——市场红线是能力维度，本方法覆盖的是数据流维度。

---

## 10. 预期（我的判断，允许被推翻）

| 结果 | 概率 | 含义 |
|---|---|---|
| D3（路径共指）有 0–3 条，D4 成立 0 条 | **较高** | 路径对上了但数据流不成立，和昨天 skill 一样是负结果 |
| D3 有 1–5 条，D4 成立 ≥1 条 | 中 | 拿到真实案例，项目第一个「跨插件泄露」 |
| D2 阶段就没有 A 侧写出共享路径 | 中 | 负结果，但作用域清楚：不是「没找到」，是「A 侧不写共享路径」 |
| 大量 tarball 拿不到 | 中 | 语料获取是主要风险，必须先报获取率 |

**我最想看到的是第二种。** 76 个 A 侧 × 7,369 个 B 侧，搜索空间是昨天 skill 的几百倍；而且 38 个 A 侧在 npm 上，直接能看代码。

---

## 11. 时间盒

**1 天。**

| 时段 | 任务 |
|---|---|
| 1 h | 第 0 层金标准（5 个包 + 提取器） |
| 2 h | 第 1 层 A 侧 76 个：拉 tarball + JS 抽 reads/writes/net |
| 2 h | 第 2 层 路径共指（B 侧筛） |
| 2 h | 第 3 层 D4 取证（只对命中的边） |
| 1 h | 第 4 层 Q1–Q5 |
| 1 h | 写 `i-report.md` |

**B 侧的 7,369 个不做全量拉取。** 先用路径名筛，再对候选拉。如果全量拉，3,969 个 npm 包 × 平均 200 KB ≈ 800 MB，不划算。

---

## 12. 与前面任务的关系

```
共享底座（DSH 插件语料 + tarball 获取）
  ├─ F/G/H：配置行 → 覆盖链      已完成，1 条无条件放宽
  └─ I    ：JS 代码 → 数据流链    ← 本任务
```

**I 与 F 不共享判定逻辑，只共享语料缓存。不要耦合代码** —— 昨天已经出现过两套抽取器输出对不齐、要额外写规范化脚本的问题。

**I 的独特之处**：它测的是 DSH 生态里**唯一一个「不是配置」的跨插件维度**。如果 F 是「插件改配置」，I 就是「插件传数据」。两个维度合起来，才是「多插件联合风险」的完整图景。

---

## 13. 最后一条

昨天 skill 项目的报告最值钱的地方不是「0 条」，是**「为什么是 0」**——写点密度 0.9%–10.3%，一句话解释了搜索空间为什么不足。

**I 报告也必须给这个解释**，不管结果正负：

- 如果正：为什么这两个插件会共指同一个路径？是共享的 DSH 数据目录（`~/.dsh/`），还是某个插件的私有格式？
- 如果负：A 侧写的路径，B 侧为什么不读？是因为 A 侧写的东西太私有，还是 B 侧读的都是用户输入？

**只报数不给机制，等于没做。**

<!-- END -->
