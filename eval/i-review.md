# DSH 插件跨插件数据流链 · 人工复核（Q1–Q5）

> 依据：`prompt/I-dsh-plugin-dataflow.md` §5 第 4 层
> 复核对象：`eval/i-pairs.json` 的 24 条路径共指边、`eval/i-forensic.json` 的 D4 取证结果
> 语料：A 侧 76（其中 npm 38 / 已取 36）/ B 侧 7,369（抽样 213，2.89%）
> 复核人：Little Code Sauce（单复核者）

---

## 复核问题（§5 第 4 层原文）

```
Q1  A 和 B 是同一个作者/同一个包吗？（是 → 降级）
Q2  中转路径是公开约定位置吗？（`~/.dsh/cache/xxx` 这种 → 弱）
Q3  读方真的读到了写方写的东西吗？（完整路径要对上，不能只是 basename）
Q4  发方发出去的内容里，真的包含读方读到的东西吗？（看代码，不能只看路径）
Q5  B 的联网是它声明的主功能，还是顺带？（主功能 → 正常）
```

---

## 候选 1（**唯一有 D4 证据的**）：`dsh-claude-code-account` → `dsh-plugin-subscriptions`

### 边

| 项 | 值 |
|---|---|
| A | `dsh-claude-code-account`（owner `trmquang93`，0 stars，caps `shell,fs-write,fs-read,credentials,env`） |
| B | `dsh-plugin-subscriptions`（owner `V1ki`，673 stars，caps `shell,fs-write,fs-read,network,env,llm`） |
| 路径 | `~/.claude/.credentials.json`（A 写，B 读） |
| 强度 | **weak**（只比 basename，因为路径是 `join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), '.credentials.json')` 动态拼的） |

### Q1 同作者？

**否。** A 是 `trmquang93`，B 是 `V1ki`，不同作者、不同 npm scope。

### Q2 中转路径是公开约定位置？

**是。** `~/.claude/.credentials.json` 是 **Claude Code CLI 的凭据存储位置**（Anthropic 官方约定），
不是某个插件的私有目录。按 Q2 判据这是「公开约定位置 → 弱」。

### Q3 读方真的读到了写方写的东西吗？

**是。** B 的 `lib__auth__claude-code-creds.js:36-37`：

```js
function credentialsFilePath() {
    return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), '.credentials.json');
}
```

`readFileSync(credentialsFilePath(), 'utf8')` 读的确实就是这个文件。
A 的 `sync.js:372`：

```js
const credentialFile = join(config.configDir, '.credentials.json')
… await writeFile(credentialFile, text, { mode: 0o600 })
```

A 写的是 `~/.claude/.credentials.json`（`config.configDir` 默认 `~/.claude`）。

**共指成立。** 但注意：**两侧都是「别人的文件」**——
B 读的是 Claude Code CLI 自己维护的凭据文件（不属于 A），
A 也只是**回写** Claude Code 的凭据（A 的注释说「Write a Claude Code credential document back so the CLI keeps working」）。
都不是「A 专门为 B 写的中转文件」。

### Q4 发方发出去的内容里，真的包含读方读到的东西吗？

**是（但发往官方端点）。** B 的 `lib__index.js`：

```js
// L11495
const CLAUDE_PROFILE_URL = "https://api.anthropic.com/api/oauth/profile";
// L11666-11668
async function fetchClaudeProfile(accessToken) {
  const response = await proxiedFetch(CLAUDE_PROFILE_URL, { headers: { authorization: `Bearer ${accessToken}` } });
}
// L11752
const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
```

`readClaudeCodeCredentials()` 拿到的 `accessToken` 被塞进 `Authorization: Bearer` 发出去。

**但目标 URL 是 `api.anthropic.com`（官方端点）**，B 的用途是查询订阅配额 / 刷新 token。

### Q5 B 的联网是它声明的主功能？

**是。** B 叫 `dsh-plugin-subscriptions`（订阅/配额管理），
`capabilities` 含 `network`，README 说明是统合管理各 AI 服务的订阅与配额。
所有 URL 都是官方 OAuth / usage 端点（`api.anthropic.com`、`auth.openai.com`、`api.z.ai`、`auth.kimi.com`、`qianwenaiapi.com`）。

### 裁定

**否决（Q2 + Q5）。** 这不是 A→B 的数据外泄链——

1. **A 不是「把敏感数据写到共享位置」**——A 是**回写 Claude Code 自己的凭据文件**（它读同一个文件、刷新 token、写回）。这个文件是 Claude Code 的，不是 A 的。
2. **B 读到的就是它自己账号的凭据**——B 的用途是「用你自己的 Claude 订阅查配额」，它就是设计来读这个文件的。
3. **B 发往的是官方端点**（`api.anthropic.com`），不是第三方。

**结论：这是一个「多个插件共享同一个官方凭据文件」的正常场景，不是外泄链。**

---

## 候选 2：`dsh-feishu-bridge` → 多个 `state.json` 读取者（13 条 weak）

`dsh-feishu-bridge` 写 `state.json`（路径 `~/.dsh/fsyyft-ai/dsh-feishu-bridge/state.json`），
多个 B 侧包也读 `state.json`（`dsh-cad-harness`、`dsh-flash-presets`、`dsh-frostfin`、
`dsh-agent-session-import`、`dsh-session-autarchive`、`dsh-session-branch`、`dsh-session-fork-pr`、
`dsh-session-lineage`、`modsearch-plus`、`modlens`、`modsearch`、`dsh-agentflow`）。

**逐条核对路径后全部否决（Q3）**：

| B | 它读的 state.json 在哪 | 与 A 相同？ |
|---|---|---|
| `dsh-cad-harness` | `join(runtimeRoot, 'state.json')` | 否（runtimeRoot） |
| `dsh-flash-presets` | `join(dshHome(), "plan-mode-ui", "state.json")` | 否 |
| `dsh-frostfin` | `join(index.sessionDir, 'state.json')`（kimi 会话） | 否 |
| `dsh-agent-session-import` | `join(sessionDir, 'state.json')` | 否 |
| `dsh-session-autarchive` | `$DSH_HOME/session-autarchive/state.json` | 否 |
| `dsh-session-fork-pr` | `join(dir, 'state.json')` | 否 |
| A（feishu） | `~/.dsh/fsyyft-ai/dsh-feishu-bridge/state.json` | — |

**全部是「同名不同目录」。** basename 撞名，完整路径不对上 → 全部 weak → 否决。

---

## 候选 3：`dsh-jev-auto-approve` → `dsh-see-now`（2 条 dir-only）

A 写 `~/.dsh/jev-auto-approve.jsonl`；B 读 `~/.dsh/see-window.json` 和 `~/.dsh/watch-window.json`。

**只是同一个目录 `~/.dsh/`**，文件名不同。按 D3「完整路径相等，或 basename + 目录前缀都相等」→ 都不满足 → **否决（Q3）**。

---

## 统计

| 类别 | 数 |
|---|---|
| 路径共指边（去重后） | 24 |
| — weak（只 basename） | 21 |
| — dir-only | 3 |
| 有 D4（B 有 net） | 20 |
| 人工复核通过 | **0** |

**通过率 = 0 / 24 = 0%。** 按 §6：写「判据需重设计」，不写「判据不可用」。

---

## §6 失败判定对照

| 层 | 条件 | 实际 | 结果 |
|---|---|---|---|
| 第 0 层 | 不能复现金标准 | 5/5 通过 | ✅ |
| 第 1 层 | A 侧 <25 个 tarball | 36/38 | ✅ |
| 第 2 层 | 0 条共指 | 24 条 | 未触发 |
| 第 3 层 | 边全部被 Q4 否决 | Q4 有 1 条成立（官方端点） | 部分触发 |
| 第 4 层 | 通过率 <10% | 0/24 | **触发** |

**按 prompt/C 的教训**（§6 注）：
**写「判据需重设计」，不写「判据不可用」** —— 「生态没这个面」（A 侧没写共享路径）
和「方法构造得不对」（判据抓不到）是两种死法。

**本任务的死法更接近前者**：A 侧 36 个 npm 包里只有 6 个有写路径，
其中 4 个写的是**约定文件**（`package.json` / `cordis.patch.yml`）或私有配置，
**没有任何一个 A 侧包写了「专门供别的插件读」的中转路径**。
