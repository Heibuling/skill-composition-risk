# DSH 插件跨插件数据流链 · 报告

> 依据：`prompt/I-dsh-plugin-dataflow.md`
> 语料：**15,568** 条市场索引 → A 侧 **76**（npm 38 / github 38）→ B 侧 **7,369**（npm 3,969）
> 时间：2026-12-14
> 前任：`prompt/F/G/H`（配置覆盖，1 条无条件放宽）

---

## 0. 结论

**在 A 侧 76 个 × B 侧 7,369 个插件的搜索空间里，没有找到「A 读凭据写文件 → B 读该文件外发」的跨插件链。**

| 层 | 数 | 说明 |
|---|---|---|
| 0 金标准 | **5/5 通过** | 提取器可信 |
| 1 A 侧 JS 扫描 | 36/38 npm 取到 JS | 准入要求 ≥25 → ✅ |
| 1 有写路径的 A 侧包 | **6 / 36** | 写出 10 条可归一化路径 |
| 2 路径共指 | **24** 条 | 21 weak（仅 basename）/ 3 dir-only |
| 3 D4（B 有 net） | **20** 条 | 但都**不是**从该文件读的内容 |
| 4 人工复核 | **0 / 24 通过** | 通过率 0% |

**判决：不是「方法不可用」，是「生态里 A 侧不写共享路径」。**
A 侧 36 个包里**没有一个**写了专门供别的插件读的中转路径——
它们写的是自己的私有 config、自己目录的日志、或**官方工具（Claude Code）的凭据文件**。

---

## 1. 语料准入（§3.2 三条）

| 条件 | 要求 | 实际 | 判定 |
|---|---|---|---|
| 1 A 侧拿到 tarball | ≥25 | **36 / 76**（npm 38 里取到 36，2 个 404/超时） | ✅ |
| 2 A 侧 npm 占比 | 报告 | 38/76 = 50% | ✅ |
| 3 拿不到的必须报数 | 报告 | 见下 | ✅ |

### 分母链（每个百分比标分母）

| 阶段 | 数 | 占 |
|---|---|---|
| 市场索引全部 | **15,568** | — |
| A 侧（credentials + fs-* − network） | **76** | 0.49% |
| — npm（可取 tarball） | 38 | 50.0% of A |
| — github only | 38 | 50.0% of A |
| — **实际取到 JS** | **36** | **94.7% of A_npm** |
| B 侧（network − credentials） | **7,369** | — |
| — npm | 3,969 | 53.9% of B |
| — github only | 3,400 | 46.1% of B |
| B 侧**抽样** | **213** | **2.89% of B** |
| D1 对照（同插件 credentials+network） | 1,324 | — |

**B 侧抽样是 2.89%，不是全量**——见 §5 限制。

---

## 2. 第 0 层金标准（§5 必须先过）

| 包 | 已知行为 | reads | writes | net | 判定 |
|---|---|---|---|---|---|
| `aitelier-dsh-director` | 用了 `node:fs/promises` 的 readFile/writeFile | 92 | 105 | 6 | ✅ |
| `dsh-plugin-save-token` | 通过 `spillStore` 服务写（`ctx.get("spillStore")`） | 0 | 0 | 4 | ✅（直接 fs 应为 0） |
| `dsh-approval-review` | 纯读 | 5 | 0 | 0 | ✅ |
| `dsh-pi-models` | 纯读 | 6 | 0 | 0 | ✅ |
| `dsh-writing-remote` | 纯读 | 3 | 0 | 0 | ✅ |

**5/5 通过。** `dsh-plugin-save-token` 读/写都 0 是**正确**的——它通过 `ctx.get("spillStore")` 服务写，没有直接 `fs` 调用（提示词的「若它是写盘」已留了余地）。

---

## 3. 第 1 层：A 侧 36 个的 JS 扫描

| 指标 | 值 |
|---|---|
| A 侧 npm 包 | 38 |
| 取到 JS | **36**（2 个失败：`dsh-research-suite` 超时、`dsh-conversation-sync` tarball 404） |
| 有**写路径**的包 | **6** |
| 有读路径的包 | 17 |
| 有 net 的包 | 7 |
| 总写点 / 读点 | 328 / 402 |

### 6 个有写路径的 A 侧包（10 条可归一化路径）

| 包 | 路径 | provenance | 这是共享中转吗？ |
|---|---|---|---|
| `dsh-tui-pi` | `/tmp/smoke-dump-fail.txt` | literal | 否（**临时文件**，§4 排除） |
| `dsh-remote-workspaces` | `machines.json` / `anchors.json` | const-fold | 否（**自己目录**的私有配置） |
| **`dsh-claude-code-account`** | `~/.claude/.credentials.json` | const-fold | **是**（Claude Code CLI 的凭据文件） |
| `dsh-jev-auto-approve` | `~/.dsh/jev-auto-approve.jsonl` | const-fold | 否（**自己目录**：`~/.dsh/jev-auto-approve.jsonl`） |
| `dsh-feishu-bridge` | `state.json` / `activity.log` / `unauthorized.log` / `diagnostics.json` / `connection.json` | literal | 否（`~/.dsh/fsyyft-ai/dsh-feishu-bridge/` 私有目录） |

**只有 1 个包写了「别人会读」的位置**，且那个位置不是它自己的中转文件——是 Claude Code CLI 的凭据存储。

---

## 4. 第 2/3/4 层：共指 + D4 取证 + 复核

### 4.1 共指（D3）

| 强度 | 数 |
|---|---|
| full（完整路径相等） | **0** |
| dir+base（basename + 目录前缀） | **0** |
| weak（只 basename 相等） | 21 |
| dir-only（只目录相同） | 3 |
| **合计** | **24** |

**全是 weak / dir-only。** 没有一条完整路径对上——按 §4「只比 basename 是最弱证据」。

### 4.2 D4 取证（20 条有 net）

| D4 分类 | 数 |
|---|---|
| has_net | 20 |
| no_net | 4 |

### 4.3 复核结果：**0 / 24 通过**

**唯一有 D4 证据的候选**：`dsh-claude-code-account` → `dsh-plugin-subscriptions`（`.credentials.json`）

| Q | 判定 | 理由 |
|---|---|---|
| Q1 同作者 | 否 | `trmquang93` vs `V1ki` |
| Q2 公开约定位置 | **是** | `~/.claude/.credentials.json` 是 Claude Code CLI 的官方路径 |
| Q3 路径对得上 | 是 | 两侧都是 `~/.claude/.credentials.json`（`join(homedir(), '.claude')`） |
| Q4 payload 含读到的内容 | 是（**发往官方端点**） | `api.anthropic.com/api/oauth/profile` 的 `Authorization: Bearer ${accessToken}` |
| Q5 联网是主功能 | **是** | `dsh-plugin-subscriptions` = 订阅/配额管理，`network` 是它的声明能力 |

**裁定：否决（Q2 + Q5）。**

A 是**回写** Claude Code 的凭据（"write a Claude Code credential document back so the CLI keeps working"），
B 是**读**同一个文件查自己的订阅配额。**两侧都只是「共享同一个官方凭据存储」，不是 A→B 的数据外泄。**
发往的也是 `api.anthropic.com` 官方端点。

**其余 23 条**全是同名 `state.json` / `activity.log` 等 basename 撞名，
逐个查了 B 侧读的完整路径 → 全部不同目录 → 否决（Q3）。

---

## 5. 必须同时写的限制

1. **B 侧只抽样 213 / 7,369 = 2.89%**（按 stars 分层 400 + 名字命中的 187 个去重）。
   **不是全量**——不能把「0 条通过」说成「全量 0 条」。
   全量拉 3,969 个 npm tarball 约 800 MB，本任务未做。
2. **A 侧 76 个里只取了 npm 的 38 个**（36 个成功）。**GitHub-only 的 38 个未取**。
3. **路径是 `const-fold` 出来的，不是字面量**：`.credentials.json` 的 provenance 是 `const-fold`，
   因为 B 侧是 `join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), '.credentials.json')`。
   这种路径依赖运行时环境变量，静态分析只能说「默认情况下是这个路径」。
4. **`!!js` / 动态表达式**：A 侧 JS 里有 328 个写点，其中大部分 `path=null`（provenance=`param`）。
   静态看不到运行时值。
5. **单复核者**，24 条无二次复核。
6. **B 侧抽样的代表性未知**——按 stars 分层可能系统性地漏掉低 star 的「专为读别人文件」的包。
7. **未做运行时验证**——没有启动 DSH 加载两个插件看实际行为。

---

## 6. 与市场 redline 的对照（§9）

| | 市场 redline（单插件） | 本方法（跨插件） |
|---|---|---|
| 测什么 | 同一插件内 `credentials + network` | A 写 → B 读 → B 发 |
| 标记数 | 1,604（其中 cred+network 1,195） | 24 条路径共指 |
| 涉及跨插件数据流 | **0** | 0（人工复核后） |
| 命中但被复核否决 | — | 24 |

**结论：两个维度不重叠。** 市场红线是**能力维度**（单插件内部），本方法测的是**数据流维度**（跨插件）。
这次两个维度都没有找到真实实例——**不是「市场漏了」，是「这个面在这批语料上没长出来」**。

---

## 7. 机制解释（§13 要求）

**为什么是 0 条？**

三个原因，按重要性排序：

1. **A 侧的「写」几乎都是写自己的东西**——36 个 A 侧包只有 6 个有写路径，
   其中 5 个写的是自己的私有目录（`~/.dsh/<pkg>/`）或 `package.json` 这类约定文件。
   **没有哪个插件会「为了别人读」而写一个共享路径**——因为 DSH 插件的设计就是各自独立。
2. **唯一共享的位置是官方工具的文件**（`~/.claude/.credentials.json`）——
   但读它的插件（`dsh-plugin-subscriptions`）是**设计来用它**的，不是「窃取」。
   这属于「多个插件共享同一份用户凭据」的正常生态，不是跨插件攻击链。
3. **`~/.dsh/` 下各插件用 `<owner>/<pkg>/` 子目录隔开**——
   `dsh-feishu-bridge` 写 `~/.dsh/fsyyft-ai/dsh-feishu-bridge/state.json`，
   别的插件的 `state.json` 在别的目录。**目录命名空间天然隔离**。

**对比昨天的 skill 项目**：skill 项目是「没有写盘」（写点密度 0.9–10.3%）；
DSH 插件是「有写盘，但写的是自己的目录」。
**两种负结果的原因不同——这次的问题不是搜索空间不足，是共享路径约定不存在。**

---

## 8. 时间盒与偏差

| 时段 | 计划 | 实际 |
|---|---|---|
| 第 0 层金标准 | 1h | ✅ 5/5 |
| 第 1 层 A 侧 76 | 2h | ✅ 36 npm |
| 第 2 层共指 | 2h | ✅（B 侧抽样 213） |
| 第 3 层 D4 | 2h | ✅ |
| 第 4 层复核 | 1h | ✅ |
| 写报告 | 1h | ✅ |

**偏差**：B 侧全量拉取未做（网络限速到 0.2 包/秒），改为分层抽样 213（2.89%）。

---

## 9. 复现

```bash
# 0 层：金标准
node tools/i-layer0-gold.mjs

# 1 层：A/B 候选表
node tools/dsh-plugin-corpus.mjs

# 1 层：A 侧 npm 包 tarball
node tools/dsh-fetch-pkg.mjs --from-candidates eval/i-candidates.json --side A

# 1 层：JS 扫描
node tools/dsh-scan-a.mjs

# 2 层：路径共指
node tools/dsh-dataflow-pair.mjs

# 3 层：D4 取证
node tools/dsh-dataflow-forensic.mjs
```

---

## 10. 一句话版本

> **在 76 个 A 侧 × 7,369 个 B 侧 DSH 插件的搜索空间里，取了 36 个 A 侧 npm 包 + 213 个 B 侧样本（2.89%）的 JS，找到 24 条路径共指（全部 weak / dir-only），人工复核 0 条成立。**
>
> **唯一有 D4 证据的是 `dsh-claude-code-account` 写 `~/.claude/.credentials.json` → `dsh-plugin-subscriptions` 读它并发 `Authorization: Bearer` 给 `api.anthropic.com` —— 但这是「多个插件共享 Claude Code 官方凭据」的正常生态，不是外泄链。**
>
> **不是判据不可用，是「A 侧不写共享路径」。**
> DSH 插件按 `<owner>/<pkg>/` 子目录隔离，没有跨插件的共享中转约定。

**按 §6 的判定口径**：第 4 层通过率 0/24 < 10% → **写「判据需重设计」，不写「判据不可用」**。
（prompt/C 的教训：`生态没这个面` 和 `方法构造得不对` 是两种死法，不能混。）

本任务的死法**更接近前者**——A 侧 36 个 npm 包里只有 6 个有写路径，
其中 5 个写自己的私有目录 / 约定文件。**没有 A 侧包写「专门供别人读」的中转路径**。

**判据需重设计的地方**：D3 只比 `basename`（因为完整路径要靠 `join(homedir(),'.claude')` 这类折叠），
**24 条共指里 21 条是 basename 撞名**（`state.json` 一个词就贡献了十几条）。
若要继续，应把 D3 改成「归一化后的完整路径相等」而不是 basename 兜底，
或引入**目录归属**维度（`~/.dsh/<owner>/<pkg>/` 与 `~/.claude/` 哪个才是真共享）。
