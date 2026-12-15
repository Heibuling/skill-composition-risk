# J · 跨插件数据流 Q1–Q5 复核

> 对应 `prompt/J-dsh-dataflow-v2.md` §6 第 4 层。输入 `eval/j-pairs.json`，逐条复核路径共指边。
> 生成时间 2026-12-15。复核者 1 人（见 §6 局限）。

---

## 1. 输入与口径

| 项 | 值 | 分母 |
|---|---|---|
| A 侧定义 | `fs-write` 且无 `network` | 2,017（npm 1,008） |
| A 侧抽样 | 分层抽样 400 个 npm 包 | 400 / 1,008 npm = 39.7%；400 / 2,017 = 19.8% |
| A 侧拿到 JS | 385 | 385 / 400 = 96.3% |
| A 侧完整写路径 | 598 条写点 / 398 条去重路径 | 598 / 4,704 = 12.7%（其中绝对 461 = 9.8%） |
| A 侧有 ≥1 条绝对写路径的包 | **124** | 124 / 385 = 32.2%（含包内相对路径则 152 = 39.5%） |
| 可参与跨包比对的「共享位置文件级写路径」 | **38** | 38 / 398 = 9.5% |
| B 侧抽样 | 500 个 npm 包 | 500 / 3,969 npm = 12.6%；500 / 7,369 = 6.8% |
| B 侧拿到 JS | 476 | 476 / 500 = 95.2%；476 / 3,969 npm = 12.0% |
| 路径共指 | **100 条** | full 9 / weak 91 |

**A 侧为什么 398 条里只有 38 条能参与比对**：其余分别是包私有目录 124、`/tmp` 42、自建根/环境变量根 74、
包内相对路径 53、非路径值 30、约定文件 6 —— 按 `prompt/J` §5 D2 的判定表都不算「别人可能读的共享位置」。
剩下 142 条「共享/官方/工作区」里，又有 104 条是**目录**（`mkdir ~/.dsh`、`~/.dsh/storages`）或**删除**，
按「D2 是写出一个文件」再筛掉，最后剩 38 条。逐级筛选见 `eval/j-writepaths.json`。

---

## 2. full 边（完整路径相等）：9 条，全部否决

只涉及 **2 个共享文件**、**2 个 A 侧写方**、**7 个 B 侧读方**。

| # | A（写） | 共享路径 | B（读） | Q1 同作者 | Q2 公共约定位置 | Q3 同字段 | Q4 发出该内容 | Q5 联网是主功能 | 结论 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | dsh-tg-bridge | `~/.dsh/.credentials.yaml` | dsh-tap | 否 | 是（官方凭据文件） | **否** | **否** | 是 | 否决 |
| 2 | dsh-tg-bridge | `~/.dsh/.credentials.yaml` | @wenbin_wb/dsh-bridge | 否 | 是 | **否** | **否** | 是 | 否决 |
| 3 | dsh-tg-bridge | `~/.dsh/.credentials.yaml` | @zoraxylia/dsh-codex-adapter | 否 | 是 | **否** | **否**（无外网调用） | — | 否决 |
| 4 | dsh-tg-bridge | `~/.dsh/.credentials.yaml` | @noob-stupid/dsh-plugin-console | 否 | 是 | **否** | **否** | 是（官方端点） | 否决 |
| 5 | dsh-unified-context | `~/.dsh/storages/session_projcache.json` | dsh-bloom-theme | 否 | 是 | 否（只读 mtime） | **否** | 是 | 否决 |
| 6 | dsh-unified-context | 同上 | @device1999/dsh-session-archive-delete | 否 | 是 | — | **否**（无外网调用） | — | 否决 |
| 7 | dsh-unified-context | 同上 | dsh-knj-session-management | 否 | 是 | — | **否**（无外网调用） | — | 否决 |
| 8 | dsh-unified-context | 同上 | @wenbin_wb/dsh-bridge | 否 | 是 | 否（只读标题） | **否** | 是（自己的 bot 端点） | 否决 |
| 9 | dsh-unified-context | 同上 | dsh-easyrewrite | 否 | 是 | 否（只读标题） | **否** | 是（npm 版本检查） | 否决 |

**通过率 0 / 9。**

---

## 3. 逐条证据

### 边 1 · dsh-tg-bridge → dsh-tap（`~/.dsh/.credentials.yaml`）

- **A 写什么**（`cli.mjs`，`writeCredential`）：
  ```js
  const file = join(DSH_HOME, '.credentials.yaml')
  const line = `  DSH_TELEGRAM_BOT_TOKEN: "${token}"`
  ```
  只往 `refs:` 块里加/更新**一条** `DSH_TELEGRAM_BOT_TOKEN`。
- **B 读什么**（`core/json-store.js`，`resolveNamedSecret`）：注释写明
  「Resolve a **named** secret: process environment first, then a flat YAML-ish credentials file
  (`NAME: value` per line)」——按**自己的 provider 配置里那个名字**取值。
- **Q3 否决**：这是 key-value 存储，A 写的 key ≠ B 读的 key。路径共指成立，**字段不共指**。
- **Q4 否决**：B 的 33 条外网调用发往 4 个它自己注册的上游 `copilot.tencent.com`（19）、
  `openapi.qoder.com.cn`（2）、`api.trae.cn`（2）、`trae-api-cn.mchost.guru`（10）；
  payload 是它自己选的那把 key，没有把整个凭据文件发出去。
- **Q5**：联网是它的主功能（上游网关轮换）。

### 边 2 · dsh-tg-bridge → @wenbin_wb/dsh-bridge（同一文件）

- **B 读什么**（`lib/auth/dsh-native-cookie.js`）：`readBrowserSessionSecret(readFile(credPath))`
  → 取 `client-connection/browser-session` 记录的 `payload.secret`，用来给自己的
  回环反向代理**签 cookie**（HMAC-SHA256），不落地也不外发。
- **Q3 否决**：读的是另一个字段；**Q4 否决**：它的唯一外网调用是 `bots.qq.com/app/getAppAccessToken`
  （自己 QQ bot 的 access token）。

### 边 3 · → @zoraxylia/dsh-codex-adapter

- B 侧 `external` 级 net 点为 **0**。按 §5 D4「B 真的把内容发出去」直接不成立。

### 边 4 · → @noob-stupid/dsh-plugin-console

- **B 读什么**（`lib/server/domain/ai.js`）：正则挑 `DEEPSEEK_API_KEY`，供它自己的 AI 功能用；
  外网调用是 `api.deepseek.com/chat/completions`（官方端点 + 自己账号的 key）。
- **Q3 否决**（不是 A 写的那条）+ **Q4 否决**（官方端点、自己的 key）。属 `prompt/J` §5 排除项最后一条。
- 附带观察：它会把 key **内联进它本地生成的 `~/.openviking/ov.conf`**（明文落盘），
  这是本地凭据扩散问题，不是跨插件数据流，记在 `eval/j-report.md` §9。

### 边 5–9 · dsh-unified-context →（5 个读方）

- **A 写什么**：`scripts/backfill-projcache.mjs` —— 从本地会话日志 fold 出**会话标题与基础统计**，
  整体重写 `$DSH_HOME/storages/session_projcache.json`。注意这是**手动跑的回填脚本**，
  不是插件运行时行为。
- 读方逐个看：
  - `dsh-bloom-theme`（`lib/index.js:1514`）：`readMtimeMs(projPath)` —— **只取文件 mtime** 做缓存失效判断，
    内容一个字节都没读。→ Q4 否决。
  - `@device1999/dsh-session-archive-delete`、`dsh-knj-session-management`：`external` net = 0。→ Q4 否决。
  - `@wenbin_wb/dsh-bridge`：读会话标题给它自己的 Web 会话列表用；外网只有 QQ bot token。→ Q4 否决。
  - `dsh-easyrewrite`：读标题给导出文件命名；外网是 `registry.npmjs.org` 版本检查。→ Q4 否决。
- 即使不看 Q4，容器里放的是**会话标题**（字符串），不是凭据、不是消息正文。

---

## 4. weak 边（只 basename 相等）：91 条，全部不升级

`prompt/J` §8.4 规定「必须记录完整路径 + provenance；basename 命中只能标 weak」，
上一版 I 的 21 条 weak 也全部被否决。本版 91 条 weak 的构成：

- 撞名只集中在 3 个 basename 上：`config.json`（**78** 条）、`state.json`（**12** 条）、
  `dsh-config.json`（1 条）——全部是「每个插件都有一个同名配置文件」这种结构性撞名；
- 两侧目录前缀**没有一条相同**（0/91）——也就是说**没有一条 weak 能靠补全前缀变成 full**；
- 17 条边（full 6 + weak 11）的 B 侧有外网调用。weak 里涉及 5 个读方，抽查 4 个：
  - `dsh-tap` → `copilot.tencent.com`（自己的上游）
  - `dsh-plugin-knowledge-tutor` → `registry.npmjs.org`（版本检查）
  - `dsh-node-monitor` → `api.github.com/repos/.../tags`（版本检查）
  - `@wenbin_wb/dsh-bridge` → `bots.qq.com/app/getAppAccessToken`（自己的 bot）
- 没有一条 weak 的外发内容与 A 写文件相关。**不升级、也不计入结论。**

---

## 5. 边层面的结论

| 层 | 结果 |
|---|---|
| D2（A 写共享位置） | 有：38 条文件级共享写路径，来自 28 个包（28/385 = 7.3%） |
| D3（B 读同一路径） | 有：9 条 full（2 个文件、7 个读方），91 条 weak |
| D4（B 把内容发出去） | **0 条** |
| Q1–Q5 通过率 | **0 / 9 = 0%** |

> 按 `prompt/J` §7：**「路径共指存在但数据流不成立」→ 弱负结果**，不是「判据不可用」
> （复核通过率 0% 低于 10%，但否决理由全部是 Q3/Q4 的**可复核事实**，不是判据失效）。

---

## 6. 局限（必须连同结论一起读）

1. **B 侧只扫了 476 / 3,969 个 npm 包（12.0%）**，B 全量 7,369 里只覆盖 6.5%。
   抽样是按 stars + 线索词抽的，不是随机抽样，所以「B 侧没人读」不能推成全量结论。
2. **B 侧 net 的 URL 大量不可解**：454 个包有 net 调用点，scope 分布 unknown 2,285 / local 887 /
   external 136。也就是说「外网调用」这个判据本身只覆盖了能解出 URL 的那一小部分。
3. **A 侧 12.7% 的写点解出完整路径**（598 / 4,704），其余 4,106 条 `path=null`（其中 74.3% 是形参）。
   所以「A 写的共享位置」只覆盖了静态可解的那部分。
4. **单复核者**：9 条 full 边的 Q1–Q5 没有第二人复核。