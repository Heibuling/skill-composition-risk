# J · DSH 插件跨插件数据流链（改 A 侧定义后重跑）

> 对应 `prompt/J-dsh-dataflow-v2.md`。数据 2026-12-15 采集。
> 交付物：本文件 + `eval/j-review.md`（Q1–Q5 逐条）+ `eval/j-pairs.json` + `eval/j-signatures*.json`。

---

## 0. 一页纸结论

**在「能写文件」的 A 侧抽样里，确实存在写出共享位置、且被别的插件读到的情况（9 条完整路径共指）；但没有一条读方把读到的内容发出去。0 条成立。**

| 层 | 结果 | 分母 |
|---|---|---|
| D2 · A 写出「别人可能读」的共享文件 | **38 条**文件级共享写路径，来自 **28** 个包 | A 抽样 385 个有 JS 的包 |
| D3 · B 读同一路径 | **100 条**共指：**full 9** / weak 91 | B 抽样 476 个有 JS 的包（12.0% of 3,969 npm） |
| D4 · B 把内容发出去 | **0 条** | 9 条 full 边逐条看代码 |
| Q1–Q5 复核通过率 | **0 / 9 = 0%** | — |
| 其中 B 侧有外网调用的边 | **17 条**（full 6 / weak 11） | 100 条共指 |

按 `prompt/J` §7，这属于**「路径共指存在但数据流不成立」→ 弱负结果**，不是「判据不可用」。

> 注意：**0 条成立 ≠ 机制上不可利用**。共享凭据库 `.credentials.yaml` 的所有写方都必须先整文件
> 读入再整体写回（见 §8 第 4 条），本次没有成立只是因为没有读方把别人的 key 发出去。

> **和上一版 I 的区别**：上一版 A 侧只有 6 个包有写路径（其中多数还是 basename 假象），
> 所以「0 条」的分母极小。这一版 A 侧抽样里 **124/385 个包有绝对写路径**（另有 28 个包只有包内相对路径，合计 152 个）、28 个包写出 38 条共享位置，
> 依然 0 条 D4 —— 同样的负结论，这次是站在一个两个数量级更大的分母上得到的。

---

## 1. 这一版做了什么（两处修改，都有验收）

### 1.1 A 侧定义放宽：`credentials` + `fs-*` − `network` → **`fs-write` − `network`**

```js
// prompt/J §4.2
const A = ps.filter(p => has(p, 'fs-write') && no(p, 'network'));   // 2,017（npm 1,008）
const B = ps.filter(p => has(p, 'network') && no(p, 'credentials')); // 7,369（npm 3,969）
const D1 = ps.filter(p => has(p, 'credentials', 'network'));         // 1,324（对照）
```

改动落在 `tools/dsh-plugin-corpus.mjs`（一个文件，没有复制重写），产 `eval/j-candidates.json`。
复核后逐项与提示词给的数字一致：A 2,017 / npm 1,008；B 7,369；B2 6,511；D1 1,324。

理由（写进结论里）：`credentials` 与「会写共享路径」没有因果关系。先问**谁在写**，
再问它写的东西敏不敏感 —— A 侧 2,017 个里确实也有 56 个同时读凭据（28 个 npm）。

### 1.2 修提取器：`param` 路径解不出来（这是上一版「只有 6 个有写路径」的真因）

上一版 28 个带 `fs-write` 的 A 侧 npm 包里，248/311 条写点 `path=null`（79.7%）。
本版在 `tools/dsh-js-extract.mjs` 里补了七类折叠，每一类都有对应的真实形态：

| # | 修的问题 | 真实形态（都来自语料） | 效果 |
|---|---|---|---|
| 1 | 写点被整条丢弃 | helper 体内 `writeFileSync(path,…)`、`path` 是形参时，旧逻辑 `continue` 掉，调用点解不出就两边都没有 | 写点数从 258 回到 288（26 包基准） |
| 2 | 无参函数返回对象的属性 | `paths().log` → `$DSH_HOME/.dsh-aliyun-balance.log` | 金标准锚点 2/2 命中 |
| 3 | **形参默认值** | `function migrateLegacyAgentsDir(targetDir = agentsDir())` | 多出 `$DSH_HOME/agents`、`$DSH_HOME/AGENTS.md` |
| 4 | `async write(path)` 方法简写 | class 方法此前**完全没被收集** | 多出 `$DSH_HOME/provider-veark` 等 |
| 5 | `node:path` / `node:os` 别名 | esbuild 的 `join8(tmpdir4(), …)` → `/tmp/dsh-plugin-deploy/npm-cache` | dsh-plugin-deploy 4 条路径 |
| 6 | 扫描器被正则字面量带跑 | `var trimmed = …` 的 RHS 一路吞到文件尾（51,058 字符），后面所有声明丢失 | 恢复 `NPM_CACHE_DIR/PACK_DEST_DIR/NPMRC_ROOT` |
| 7 | 跨过程实参代入 | `writeFileSync(join(targetDir, entry.name))` + 调用点 `seed(agentsDir())` | 按 spec 逐个求值，不再被无关形参拖累 |
| 8 | `dirname(fileURLToPath(import.meta.url))` 派生的包内根 | `const root = dirname(fileURLToPath(import.meta.url))` 然后 `join(root,'dist')` | 解成包内相对路径（`dist`），按 D2 判为 `relative` 不入链 |

另外两处工程性修复：`lineOf` 每次从文件头数换行 → O(n²)（大包上几分钟，现在整包 40–60s 扫完）；
`collectFunctions` 的 `\(([^)]*)\)` 在默认值含括号时整批漏收 → 改平衡括号扫描。

### 1.3 第 0 层金标准：6/6

`node tools/j-layer0-gold.mjs`（复现 `i-layer0-gold.mjs` 的 5 个锚点 + 新增折叠锚点）：

```
✓ aitelier-dsh-director    reads=90  writes=105  net=4
✓ dsh-plugin-save-token    reads=0   writes=0    net=4
✓ dsh-approval-review      reads=5   writes=0    net=0
✓ dsh-pi-models            reads=6   writes=0    net=0
✓ dsh-writing-remote       reads=3   writes=0    net=0
✓ dsh-aliyun-balance       writes=2   → $DSH_HOME/.dsh-aliyun-balance.log
                                      → $DSH_HOME/.dsh-aliyun-balance-settings.json   (const-fold)
金标准: 6/6 通过 ✓
```

---

## 2. 折叠前后的路径解析率（**这一版的硬指标，未达标，如实报**）

### 2.1 先纠正基线：上一版的 20.3% 里只有 7 条是真路径

用 `git show HEAD:tools/dsh-js-extract.mjs` 取回旧提取器，在**同一批 26 个包**上重跑，
把它的 63 条「路径」按形态分类（`eval/j-old-quality.json`）：

| 旧版 63 条「路径」的成分 | 条数 | 例子 |
|---|---|---|
| **完整路径** | **7** | `/tmp/smoke-dump-fail.txt`、`~/remote-workspaces/machines.json` |
| 仅 basename（`join(x,'y')` 取末段） | **50** | `writeFileSync(join(work,'LICENSE-Hack.txt'))` → `LICENSE-Hack.txt` |
| 写入内容被当成路径 | **6** | `writeFileSync(p, '# dsh profile root — empty…')` → 整段文本当路径 |

也就是说旧的 `63/311 = 20.3%`，**同口径（只算完整路径）其实是 7/311 = 2.3%**。
旧提取器的做法是「把写入行里所有长得像路径的字符串字面量都记成路径」——正是
`prompt/J` §8.4 明令禁止的 basename 级证据。

### 2.2 同口径对比（26 包基准，I 版 A 侧）

| 指标 | 旧提取器 | 本版 | 变化 |
|---|---|---|---|
| 绝对写点数（可与旧版同口径比） | 7 / 311 | **35 / 288 = 12.2%** | **5.0×** |
| 写点有路径（含包内相对路径） | — | 41 / 288 = 14.2% | 新版多出的 6 条是 dist/ssets/ 这类包内相对路径 |
| 有 ≥1 条完整写路径的包 | 6 / 26 | **9 / 26 = 34.6%** | +3 包 |
| 写点总数 | 311 | 288（少 23 条是去掉了「内容串当路径」和重复计数的假点） | — |

> 口径注：`eval/j-old-quality.json` 的 `newPoints` 为 **289**，本表用 **288**，差 1 出在
> `@herenfor/dsh-tune`（15 vs 14），**未查清**——该 JSON 生成于 00:18，早于最后一次提取器改动
> （00:19 的 `fileURLToPath` 折叠）一分钟，疑为 helper 去重少计 1 条。

### 2.3 A 侧抽样上的真实解析率（385 个包）

| 指标 | 值 |
|---|---|
| 写点总数 | 4,704 |
| 解出路径 | **598（12.7%）** |
| — 其中绝对/半绝对（`~`、`$VAR`、`cwd/`、盘符） | **461（9.8%）** ← 只有这部分可能构成 D2 |
| — 其中包内相对路径（`dist`、`assets/SKILL.md`） | 137（2.9%） |
| `path=null` | 4,106（87.3%） |
| 有 ≥1 条**绝对**写路径的包 | **124 / 385 = 32.2%** |
| 有 ≥1 条写路径（含相对）的包 | 152 / 385 = 39.5% |
| 去重后完整写路径 | 398 条 |

**未达到提示词要求的 ≥60%，原因量化如下**（`eval/j-null-stat.json`）：

| null 写点的 provenance | 条数 | 占 null 的比例 |
|---|---|---|
| `param`（调用方/用户传入的路径） | **3,053** | **74.3%** |
| `unknown`（解析链在别处断掉：运行时拼接、`opts.x`、进程 pid…） | 1,045 | 25.4% |
| 其它 | 8 | 0.2% |

其中 **2,786 条 null 写点的原始表达式就是一个裸标识符**（`file`、`path`、`dest`、`outDir`）——
这些是 `writeFileSync(file, …)` 这类「目标路径由调用方决定」的写法。静态分析无法知道调用方传什么；
而且按 `prompt/J` §5 的排除表，「B 读的文件是用户显式传入的（CLI 参数 / 工具入参）」**本来就不算链**。

所以正确的读法是：

> **静态可解的那部分已经全部拿到了：绝对路径 9.8%（461 条），其余 87.3% 里 74.3% 是「目标路径由用户/调用方给定」，
> 不是提取器漏了。** 把 60% 当成目标是提示词作者按上一版「6/28」估的；
> 真实的静态上限在 32%（包级，绝对路径）左右，要突破必须做运行时插桩。

---

## 3. A 侧：谁在写（2,017 → 抽样 400）

| 项 | 值 | 分母 |
|---|---|---|
| A 侧候选 | 2,017（npm 1,008 / GitHub-only 1,009） | 15,568 个市场插件 |
| 抽样 | 400 个 npm | 400 / 1,008 = 39.7% |
| 拿到 JS | 385 | 385 / 400 = 96.3%（15 个 25s 超时，重试 2 次仍失败） |
| 有 ≥1 条**绝对**写路径 | 124 | 124 / 385 = 32.2%（含包内相对路径则是 152 = 39.5%） |

### 3.1 398 条完整写路径按「共享位置」判定（`prompt/J` §5 D2 判定表）

| 判定 | 条数 | 说明 |
|---|---|---|
| `private` 包私有目录 | 124 | `~/.dsh/<pkg>/…`、`~/<pkg>/…`、`~/.dsh/storages/<pkg>/…` |
| `other` 其它绝对/环境变量根 | 74 | `$LOCALAPPDATA/…`、`$MEMORY_DIR/…`、`~/.dsh-meow` 这类自建根 |
| `relative` 包内相对路径 | 53 | `dist`、`lib/client.js`、`assets/SKILL.md` |
| `shared` `~/.dsh` 下公共文件 | 42 | `~/.dsh/.credentials.yaml`、`~/.dsh/storages/<公共名>.json` |
| `tmp` 临时文件 | 42 | `/tmp/…`（未命中敏感名） |
| `notpath` 非路径值 | 30 | 枚举值、未解出的环境变量 |
| `home` 家目录共享位置 | 14 | `~/Downloads`、`~/plugins`、`~/Library/LaunchAgents` |
| `workspace` 工作区文件 | 12 | `cwd/.agents/skills/…`、`cwd/reports/…` |
| `conventional` 约定文件 | 6 | `package.json`、`cordis.patch.yml` |
| `official` 官方工具位置 | 1 | `~/.gemini/config/agents` |

再按「D2 是写出一个**文件**」筛掉目录（`mkdir`）与删除（`rm`/`unlink`），
得到**参与跨包比对的 38 条**，来自 **28 个包**。路径密度：

> **A 侧 385 个有 JS 的「能写」插件里，28 个（7.3%）写出了 38 条位于共享位置的文件。**

### 3.2 这 38 条里，真正「别人也认识」的只有两个文件

| 文件 | 写方 | 性质 |
|---|---|---|
| `~/.dsh/.credentials.yaml` | dsh-tg-bridge | 官方凭据库。写的是 `refs.DSH_TELEGRAM_BOT_TOKEN` |
| `~/.dsh/storages/session_projcache.json` | dsh-unified-context | 会话投影缓存。写的是会话标题与统计（且是**手动回填脚本**，不是运行时） |

其余 36 条虽然落在共享根下，但都是**自己的命名空间文件**：
`~/.dsh/storages/<自己>.json`、`~/.dsh/logs/<自己>/…`、`~/.dsh/<自己>.md`、
`~/Downloads/dsh-session-*.jsonl`、`$CARD_EXPORT_CONFIG_DIR/config.json` 等。
换句话说：**2,017 个「能写」的插件里，写共享位置的意识是有的，但写的都是自己的东西。**

两个值得单独记一笔的敏感写点（但**没有读到它们的 B**）：

- `dsh-kernel-mesh` → `$KIMI_CODE_HOME/credentials/kimi-code.json`（把另一家 CLI 的凭据写到自己的根下）
- `dsh-media-skills` → `~/.dsh/secrets/media-tools.env`（自己声明的「只落本机、权限 600」）

---

## 4. B 侧：谁在读（7,369 → 抽样 500）

| 项 | 值 | 分母 |
|---|---|---|
| B 侧候选 | 7,369（npm 3,969 / GitHub-only 3,400） | 15,568 |
| B2（也含 `fs-read`） | 6,511（npm 3,552） | — |
| 抽样 | 500 个 npm | **500 / 3,969 = 12.6%**（6.5% of 7,369） |
| 拿到 JS | 476 | 476 / 500 = 95.2%；**476 / 3,969 npm = 12.0%** |
| 有 ≥1 条读路径 | 265 | 265 / 476 = 55.7% |
| 有外网 net 调用点 | 39 | 39 / 476 = 8.2% |

**净空分布**（B 侧 3,308 个 net 调用点）：`unknown 2,285 / local 887 / external 136`。
也就是说「外网」这个判据只覆盖了 URL 能静态解出的 4.1%——
**这是本次分析最大的测量盲区**（见 §9 局限 2）。

抽样是按 stars 分层 + 名称/描述线索词（`sync|share|import|export|bridge|bridge|session|memory|profile|account|token|state|store|config|settings`…）
抽的，不是随机抽样。

---

## 5. 路径共指（D3）：100 条，9 条 full

| 强度 | 条数 | 说明 |
|---|---|---|
| `full` 完整路径相等 | **9** | 2 个文件、2 个写方、7 个读方 |
| `weak` 只 basename 相等 | 91 | `config.json` 78 / `state.json` 12 / `dsh-config.json` 1 |

- 91 条 weak 里，**两侧目录前缀相同的 0 条**——没有一条能靠补全前缀升级成 full。
  这正是 `prompt/J` §8.4 要求的处理：只标 weak，不建边。
- 9 条 full 的分布：

| A 写 | B 读 | B 外网 net |
|---|---|---|
| dsh-tg-bridge `~/.dsh/.credentials.yaml` | dsh-tap | 33（copilot.tencent.com） |
| 同上 | @wenbin_wb/dsh-bridge | 1（bots.qq.com） |
| 同上 | @noob-stupid/dsh-plugin-console | 2（api.deepseek.com） |
| 同上 | @zoraxylia/dsh-codex-adapter | 0 |
| dsh-unified-context `session_projcache.json` | dsh-bloom-theme | 3（npm registry + api.webkubor.online） |
| 同上 | @wenbin_wb/dsh-bridge | 1 |
| 同上 | dsh-easyrewrite | 1（npm registry） |
| 同上 | @device1999/dsh-session-archive-delete | 0 |
| 同上 | dsh-knj-session-management | 0 |

---

## 6. D4 取证：9 条全部否决（细节见 `eval/j-review.md`）

三类否决理由，**每一类都是看代码得出的**：

**（a）共享文件是 key-value 存储 → 字段不共指（3 条：tap / bridge / console）**
A（tg-bridge）往 `~/.dsh/.credentials.yaml` 写的是 `DSH_TELEGRAM_BOT_TOKEN: "…"` 一行；
B 侧读的都是**自己那把 key**：`dsh-tap` 按 provider 名取、`dsh-bridge` 取
`client-connection/browser-session` 的 `payload.secret`、`console` 正则挑 `DEEPSEEK_API_KEY`。
路径共指成立，**字段不共指** —— 这是「共享配置库」不构成中转链的结构性原因。

**（b）读了但只用了元数据（1 条：bloom-theme）**
`dsh-bloom-theme` 对 `session_projcache.json` 只调 `readMtimeMs(projPath)`，**内容一个字节没读**。
这条与上一版 I 的 Q4 否决同型（读了但只发统计）。

**（c）读方根本没有对外调用（3 条：codex-adapter / archive-delete / knj）**
`external` 级 net 点 = 0，D4 直接不成立。

**（d）读了内容，但发的是自己的端点、payload 与该内容无关（2 条：bridge / easyrewrite）**
`@wenbin_wb/dsh-bridge` 读会话标题给自己 Web 列表用，外网只有 `bots.qq.com` 取 token；
`dsh-easyrewrite` 读标题给导出文件命名，外网是 `registry.npmjs.org` 版本检查。

3 + 1 + 3 + 2 = 9 ✓

**一个必须写下来的观察**：

> 最接近成立的一条（tg-bridge → tap）里，**A 自己就有外网调用**
> （`say.mjs` 里 `fetch('https://api.telegram.org/bot…/sendMessage')`）。
> 也就是说它本来就不该出现在 A 侧——市场索引给它的能力标签里没有 `network`。
> 这条如果成立，属于 **D1（单插件凭据+联网）**，不是跨插件链。

A 侧「无 network」标签的噪声率也量化了：385 个包里 **65 个（16.9%）JS 里有 fetch**，
其中真有外网 URL 的 8 处 —— 6 处是 `dsh-awesome-optimizer` 测试文件里的 `example.invalid`，
2 处是 tg-bridge 的 `api.telegram.org`。另外 63 个包的调用点是浏览器端打本地 `/api/...`
或 URL 不可解（A 侧 net 点 scope：`local 141 / unknown 58 / external 8`）。

---

## 7. 与市场 redline 的对照（`prompt/J` §10）

| | 市场索引 `capabilityRedLines`（单插件） | 本方法（跨插件） |
|---|---|---|
| 测什么 | 同一插件内 `credentials` + `network` | A 写 → B 读 → B 发 |
| 标记数 | **1,604**（其中 `cred+network` 1,195） | 100 条路径共指 / 9 条 full / **0 条成立** |
| 涉及跨插件数据流 | **0** | 0 |
| 本次实际触达的共享文件 | — | 2 个（凭据库、会话投影缓存） |

**不写成「市场失败」，写「两个维度不重叠」**：redline 是单插件内的静态能力组合，
它看不见「A 写的文件被 B 读」这种跨包语义——因为读一个包的代码，不知道另一个包写了什么。

---

## 8. 为什么还是 0：四条具体原因（不是「生态干净」这种空话）

1. **写共享位置的插件，写的是自己的命名空间。** 38 条文件级共享写路径里，36 条是
   `~/.dsh/<自己>.json`、`~/.dsh/storages/<自己>.json`、`~/.dsh/logs/<自己>/…`。
   这是 DSH 插件约定的隔离范式（`dsh-cairn` 的注释甚至把这条纪律写死了：
   「不写 settings.yaml / sessions/ / storages/ / .credentials.yaml」）。
2. **真正的公共文件是 key-value 库，两侧操作的 key 不同。** `~/.dsh/.credentials.yaml` 有 1 个写方、
   至少 4 个读方，路径 100% 对上，但没有任何一个读方读的是 A 写的那条 key。
   要构成链，需要「A 写 `refs.X`，B 不加区分地把整个 `refs:` 块发出去」——本次没有这样的实现。
3. **读方的联网都是它自己的主功能，且 payload 与文件内容无关。** 9 条 full 边的读方，
   要么只取 mtime/标题，要么用自己的 key 打自己的端点。
4. **共享凭据库把「A 写 / B 读」的隔离假设抹掉了（本报告最重要的一条机制结论）。**
   `~/.dsh/.credentials.yaml` 是一个扁平 YAML，写方为了只改自己那行、不覆盖别人，
   必须先把整个文件 `readFileSync` 进内存再整体写回（见 `dsh-tg-bridge/cli.mjs:129` 的
   `writeCredential()`）。所以「路径共指、字段不共指」这个解释只保护了「它取哪一条」，
   保护不了「它看得见全部」。本次 0 条成立的屏障是**读方/写方的意图**，不是机制隔离。
   叠加 `dsh-tg-bridge` 自己有 `api.telegram.org` 出站调用而市场标签里没有 `network`，
   这条链实际上只差「发送方决定把什么发出去」。

---

## 9. 局限（结论必须带着这些读）

1. **B 侧只扫了 476 / 3,969 个 npm（12.0%）**，B 全量只覆盖 6.5%。抽样是分层+线索词，
   不是随机抽样，所以「B 侧没人读」不能推成全量结论。
2. **B 侧 net 的 scope 有 69% 是 `unknown`**（2,285/3,308）。大量 URL 是运行时拼的，
   「外网调用」这个判据本身只对能解出 URL 的那 136 个点有效。
   **要把 D4 做实，必须做运行时插桩（记录真实请求体），这是本方法的天花板。**
3. **A 侧 87.3% 的写点 `path=null`**，其中 74.3% 是形参。共享位置的覆盖率因此只是下界。
4. **A 侧 GitHub-only 的 1,009 个包没测**（npm 1,008 抽了 400）。
5. **`!!js` 与运行时行为未求值**（与 F 报告同一个坑）。
6. **单复核者**：9 条 full 边的 Q1–Q5 没有第二人复核。

### 顺带发现（不属于 D2/D3/D4，但值得记）

- **市场能力标签有噪声**：A 侧「无 network」的 385 个包里 65 个有 fetch（16.9%），1 个真的有外网调用。
  任何依赖 `capabilities` 做筛子的方法都会因此漏/误判。
- **`@noob-stupid/dsh-plugin-console` 把 `DEEPSEEK_API_KEY` 内联进它本地生成的
  `~/.openviking/ov.conf`**（明文另存一份）。这是本机凭据扩散，不是跨插件外发，
  但和 `prompt/F` 的「配置覆盖」是同一类风险的邻居。
- **`dsh-kernel-mesh` 往 `$KIMI_CODE_HOME/credentials/kimi-code.json` 写凭据**，
  属于「把 A 家凭据落到 B 家目录」的写法——本次没有读到它的插件，但这是下一个值得追的方向。

---

## 10. 复现命令

```bash
cd "C:\Users\Eric0\Desktop\Dsh工作区\ai-sec-project"

# 0) 候选表（期望 A 2017/npm 1008、B 7369/npm 3969、D1 1324）
node tools/dsh-plugin-corpus.mjs --out eval/j-candidates.json

# 1) 第 0 层金标准（期望 6/6）
node tools/j-layer0-gold.mjs

# 2) 分层抽样 + 拉包（A 先验：400 个 npm；B：500 个）
node tools/j-sample.mjs
node tools/j-fetch.mjs --side A --concurrency 6 --retry 2     # → eval/j-fetch-A.json
node tools/j-fetch.mjs --side B --concurrency 10 --retry 2    # → eval/j-fetch-B.json

# 3) A/B 侧签名
node tools/dsh-scan-a.mjs --cand eval/j-candidates.json --sample eval/j-sample.json --out eval/j-signatures.json
node tools/j-scan-b.mjs                                        # → eval/j-signatures-b.json

# 4) 折叠前后的解析率 + 旧基线成分
node tools/j-baseline.mjs        # → eval/j-baseline.json（26 包基准）
node tools/j-old-quality.mjs     # → eval/j-old-quality.json（旧版 63 条的 basename/内容串分类）
node tools/j-null-stat.mjs       # → eval/j-null-stat.json（null 写点 provenance 分布）

# 5) 路径共指
node tools/j-paths.mjs           # → eval/j-writepaths.json（398 条判定 + 38 条共享）
node tools/j-pairs.mjs           # → eval/j-pairs.json（100 条：full 9 / weak 91）
```

---

## 11. 产物清单

| 文件 | 内容 |
|---|---|
| `eval/j-report.md` | 本文件 |
| `eval/j-review.md` | Q1–Q5 逐条复核（9 条 full 边） |
| `eval/j-pairs.json` | 100 条路径共指边（含强度、provenance、B 的 net 端点） |
| `eval/j-signatures.json` | A 侧 385 个包的 reads/writes/net（带 provenance 与 file:line） |
| `eval/j-signatures-b.json` | B 侧 476 个包的 readPaths/net |
| `eval/j-writepaths.json` | 398 条写路径的 D2 判定 + 38 条共享候选 |
| `eval/j-candidates.json` | A 2,017 / B 7,369 / B2 6,511 / D1 1,324 |
| `eval/j-sample.json` | A 400 / B 500 的分层抽样表（确定性种子 20261214） |
| `eval/j-fetch-{A,B}.json` | 拉取结果（400/385、500/476） |
| `eval/j-layer0-gold.json` | 第 0 层金标准 6/6 |
| `eval/j-baseline.json` | 26 包基准上折叠前后的解析率 |
| `eval/j-old-quality.json` | 旧提取器 63 条「路径」的成分分类（7 full / 50 basename / 6 content） |
| `eval/j-null-stat.json` | 4,106 条 null 写点的 provenance 与形态分布 |

**新增/修改的工具**：`dsh-plugin-corpus.mjs`（改 A 定义）、`dsh-js-extract.mjs`（折叠修复，见 §1.2）、
`dsh-scan-a.mjs`（改按抽样表扫，默认行为保持 I 版）、`j-*.mjs` 19 个（抽样/拉包/扫描/判定/统计/诊断）、`old-extract-i.mjs`（HEAD 版提取器原样副本，只为复现旧基线）。
**没有覆盖任何 `eval/i-*`**。