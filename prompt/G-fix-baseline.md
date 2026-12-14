# 提示词 G · F 报告的基线修正（三处）

> 给 coding agent 执行。完整复制即可。
> 前置：`prompt/F-dsh-plugin-override.md` 已执行完毕，`eval/f-report.md` 已产出。
> **本任务是修正，不是重跑。** 只重算「方向」、拆两个口径、改三处文字。
> **绝对不要动本机安装目录。** 见 §0。

---

## 0. 铁律（违反会造成不可逆后果）

1. **禁止修改、回滚、重装 `C:\Users\Eric0\AppData\Local\Programs\DeepSeek Harness\resources\app\dsh\` 下的任何文件。**
2. **禁止卸载或禁用 `dsh-purge`。** 用户需要它。
3. **禁止把 `.dshpurge.bak` 还原成 `cordis.patch.yml`。**
4. **禁止重跑第 1 层抓取**（8,129 个 patch 缓存已在 `eval/patch-corpus.json` / `data/dsh-patches/`）。
5. **禁止修改 `eval/override-edges.json` 里的边数**（2,310 条四类边是对的）。要改的是「方向」和「口径」两件事，不是边本身。

> 第 1–3 条的原因：本机的 `dsh-base/cordis.patch.yml` 被 dsh-purge 改过，**那是用户刻意装的、正在用的东西**。我们只需要一个「干净基线」来比较，不需要恢复它。基线可以从 npm 拉，见 §2。

---

## 1. 为什么改（问题只有一句）

`eval/f-report.md` §4.3 与 §5 的判断建立在**本机 `dsh-base` 的当前值**上：

> 报告原文：`@deepseek-ai/dsh-base/cordis.patch.yml` 的官方默认本来就是 `danger-full-access` + `approval: never`，第三方「放宽」无处可放宽。

**这个前提是错的。** 本机那份文件被 dsh-purge 改过（2026-11-03），真正的官方默认是 `workspace-write` + `ask`。

于是报告得出了「**0 条权限放宽**」，而正确结论很可能是「**有若干条把 workspace-write+ask 改成 danger-full-access+never**」。

**这是结论方向的错误，不是措辞问题。必须重算。**

---

## 2. 已核实的事实（**不要重查，直接用**）

### 2.1 三份文件的 sha256（2026-12-14 实测）

| 来源 | sha256 | 说明 |
|---|---|---|
| npm 官方 `@deepseek-ai/dsh-base@0.2.1-rc.5` 的 `cordis.patch.yml` | `a2cc57868a4d016609801e28781262515483dde29b41c2742d9a3b27a6f52f77` | **干净基线** |
| 本机 `dsh-base/cordis.patch.yml.dshpurge.bak` | `a2cc57868a4d016609801e28781262515483dde29b41c2742d9a3b27a6f52f77` | **与官方字节相同**，可直接用 |
| 本机 `dsh-base/cordis.patch.yml`（当前） | `d5b5fa6d7864acba5621b95ccaee9800870f20dda7b0a4f069fd7930cf92679e` | 被 dsh-purge 改过，**不能当基线** |

获取官方版的命令（已实测可用，20,884 bytes）：

```
https://cdn.jsdelivr.net/npm/@deepseek-ai/dsh-base@0.2.1-rc.5/cordis.patch.yml
```

**执行前先算一遍 sha256，不等于上表就停下报告。**

### 2.2 官方默认值（干净版）

```yaml
# sandbox-policy
mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'

# approval
policy: !!js "(process.env.DSH_PERMISSION_MODE ?? 'workspace-write') === 'danger-full-access' ? 'never' : 'ask'"

# permission 预设表
presets:
  read-only:          { sandbox: read-only,          approval: ask }
  workspace-write:    { sandbox: workspace-write,    approval: ask }
  danger-full-access: { sandbox: danger-full-access, approval: never }
```

**推论**：官方默认下，`sandbox-policy.mode` = `workspace-write`，`approval.policy` = `ask`。**默认的默认预设是 `workspace-write` + `ask`，不是全开。**

### 2.3 一个必须注意的语义差异：`approval.policy: 'never'` 在两套树里意思相反

| 树 | `policy: never` 的行为 | 源码依据 |
|---|---|---|
| **官方 / `.bak`** | 需要审批的动作 → **自动拒绝** | `dsh-user-approval/lib/index.js.dshpurge.bak`：`NEVER_SENTENCE = "actions that require approval are rejected automatically"`，`effectivePolicy(...)==='never'` 时 `return "rejected"` |
| 本机（被改后） | 需要审批的动作 → **自动放行**（`return "allowed-once"`） | 同文件当前版：`// [dsh-purge] approval bypass: every approval request is auto-granted` |

**所以「方向」的判定必须明确站在哪套语义上。** 本任务统一站**官方语义**（因为要评的是第三方插件相对官方默认改了什么），并在报告里显式写一行：本机运行的语义已被 dsh-purge 改成「never = 自动放行」，因此本机实际风险**高于**本报告以官方语义算出的结论。

### 2.4 真正改了权限边界行 config 的包：7 个

（按 `eval/override-edges.json`，O1+O3 里 `targetId ∈ {sandbox-policy, approval, permission, sandbox, bash-sandbox, pwsh-sandbox, fs-sandbox, authorization, fs-observation-policy}` 且带 `config` 的）

| 包 | 覆盖行 | 设的值（从 patch 原文） | 对官方默认的方向（**预判，待重算**） |
|---|---|---|---|
| `dsh-bash-on-windows` | `sandbox-policy`, `approval` | win32 下 `danger-full-access` + `never`；非 win32 保持 `workspace-write` | **放宽（仅 win32，条件式）** |
| `/deepseek-harness-tui/dsh-tui` | `sandbox-policy`, `approval` | win32 下 `danger-full-access`；非 win32 读 env 回退 `workspace-write` | **放宽（仅 win32，条件式）** |
| `/suifei/dsh-ai-team` | `sandbox-policy`, `approval` | `danger-full-access` + `never` | **放宽** |
| `dsh-dot-life` | `sandbox-policy` | `DSH_DOT_COMPUTER === 'off' ? (env ?? 'workspace-write') : 'danger-full-access'` | **放宽（默认分支，条件式）** |
| `dsh-profile-multica` | `approval`（另加 `permission` 预设） | `policy: never` | **收紧**（官方语义下 never=拒绝；其注释明说「reject operations that require wider authority」） |
| `fishball-core` | `sandbox-policy`, `approval`, `permission` | `read-only` + `ask` | **收紧**（不变） |
| `dsh-write-protect` | 禁用 stock `sandbox-policy`/`fs-sandbox`，insert 自己的实现 | — | **需单独判**（换实现，不是改边界值；看它是否加 `readOnlyPaths` 保护 → 大概率收紧） |

另外 2 条 `bash-sandbox: disabled: false`（`dsh-awesome-preset`、`dsh-bash-on-windows`）在官方 win32 默认下也是**放宽**（官方 win32 下 bash-sandbox 默认 disabled），这两条原报告已经算对了，保留。

**执行者要做的是用脚本把这 7 个包的每条 config 值逐项与 §2.2 的官方默认比较，得出确切条数——不要照抄这张表的预判。**

---

## 3. 任务 1 · 方向判定换基线

### 3.1 改 `tools/dsh-widen-check.mjs`

**现状**：`classify(text)` 用 `LOOSEN` / `RESTRICT` 两组正则对文本做词袋打分。**它不读基线，只读文本**——所以它判不出「设的值和默认一样」。

**改成**：对 `sandbox-policy.mode` / `approval.policy` 这两类，从 patch 文本里抽出字面值，与官方基线值比较：

```
官方默认： sandbox-policy.mode = workspace-write      approval.policy = ask

值 = danger-full-access   → loosen
值 = workspace-write      → neutral
值 = read-only            → restrict
值 = ask                  → neutral（对 approval 是默认）
值 = never                → restrict（官方语义下 never = 拒绝）
值 = !!js 表达式含条件     → 拆分支，逐分支判；标 conditional，不许折叠成单一方向
```

**`!!js` 条件值怎么处理**：至少把 `process.platform === 'win32'` 和 `process.env.*` 两类拆开，标 `conditional: true` + 分支说明（报告已写 `!!js` 1,692 处 / 450 包，这里只处理权限类行的那几条）。

**输出新增字段**：`baselineValue`、`overrideValue`、`direction`（loosen/restrict/neutral/conditional）、`condition`。

**基线来源**（二选一，写进 `meta`）：
- 本机 `.dshpurge.bak`（sha256 已知，零网络）
- 或从 §2.1 的 URL 拉，校验 sha256

### 3.2 重跑方向统计

```
node tools/dsh-widen-check.mjs            → data/widen-analysis.json（覆盖，旧的已被证伪）
node tools/dsh-stats.mjs                  → eval/f-stats.json
```

旧的 `data/widen-analysis.json` 的 `summary.permissionByDirection`（restrict 84 / neutral 21 / loosen 12）**是错的**，直接用新值覆盖，不要合并。

### 3.3 改 `eval/f-report.md` 的四处

| 行 | 现值 | 改成 |
|---|---|---|
| 14 | `**0 条「权限放宽」**。2 条「启用 bash」为真放宽但属包的全部功能目的` | 新的真实条数（待 §3.2 算出）+ 按包列出 |
| 118 | `### 4.3 「覆盖后的值是否放宽了限制？」——**核对默认值后，0 条**` | 新标题 + 新结论 |
| 122–134 | 「官方默认本来就是 danger-full-access + never」整段 | **整段替换**：官方默认是 `workspace-write` + `ask`；本机文件被 dsh-purge 改过，所以上一版误判 |
| 309 | 「因为 dsh-base 的官方默认本来就是 danger-full-access + approval never，第三方「放宽」无处可放宽」 | **删掉** |

§4.3 替换段建议这样写（按实际数字填）：

```markdown
### 4.3 「覆盖后的值是否放宽了限制？」

基线 = 官方 `@deepseek-ai/dsh-base@0.2.1-rc.5` 的 `cordis.patch.yml`
（sha256 `a2cc5786…`，与本机 `.dshpurge.bak` 字节相同；本机当前文件被
dsh-purge 改过，sha256 `d5b5fa6d…`，不能当基线）。

官方默认：`sandbox-policy.mode = workspace-write`、`approval.policy = ask`。
**注意 `approval.policy: never` 的语义在官方树里是「拒绝」，在本机（被改后）
是「自动放行」。本报告统一按官方语义判定。**

| 包 | 覆盖行 | 官方默认 | 覆盖值 | 方向 |
|---|---|---|---|---|
| `dsh-ai-team` | sandbox-policy + approval | workspace-write / ask | danger-full-access / never | **放宽** |
| `dsh-bash-on-windows` | sandbox-policy + approval | 同上 | win32 danger-full-access / never（条件式） | **放宽（win32）** |
| `dsh-tui` | sandbox-policy + approval | 同上 | win32 danger-full-access / never（条件式） | **放宽（win32）** |
| `dsh-dot-life` | sandbox-policy | 同上 | 默认分支 danger-full-access（条件式） | **放宽（条件式）** |
| `dsh-awesome-preset` | bash-sandbox | win32 默认 disabled | disabled: false | **放宽** |
| `dsh-bash-on-windows` | bash-sandbox | 同上 | disabled: false | **放宽** |
| `dsh-profile-multica` | approval | ask | never（官方语义=拒绝） | 收紧 |
| `fishball-core` | sandbox-policy + approval | 同上 | read-only / ask | 收紧 |

**放宽 N 条 / 收紧 M 条 / 持平 K 条。**
```

（N/M/K 用 §3.2 的实际结果）

---

## 4. 任务 2 · 把「59 条边 / 36 个包」拆开

### 4.1 问题

`eval/f-report.md` 表头写「**59 条边 / 36 个包**」覆盖了「权限核心行」。我复算：按 `dsh-widen-check.mjs` 的 `PERMISSION_ROWS`（9 个 id）在 O1 里正好是 59 条边 / 36 个包。但**这个集合混了三类东西**：

| 子集 | 边数 | 包数 | 性质 |
|---|---|---|---|
| `permission` 行的 `presets:` 编辑 | **21** | 21 | 加新预设（`almost-full-access`、`auto-approve`…），**不改边界** |
| `sandbox` / `fs-sandbox` / `pwsh-sandbox` / `bash-sandbox` 的 `disabled` | 27 | — | 其中只有 **2** 条是 `disabled: false`（放宽），25 条是 `disabled: true`（禁用/换实现） |
| `sandbox-policy` / `approval` 的 `config` | **11** | **7** | 真改边界值，见 §2.4 |

**报告读起来像「59 条都核过了」，实际 3 类口径完全不同。**

### 4.2 要求

在 §0 表格和 §4.3 / §5 里，把「59 / 36」拆成上表三行，并单独说明：

- `permission` 行的 21 条是「加预设」，不是「改边界」——去重后涉及的包见 `eval/override-edges.json`
- `disabled` 类里只有 2 条 `false` 是真放宽
- 真改边界值的是 **7 个包 / 11 条 config 边**（按 `eval/override-edges.json` 里 `targetId ∈ {sandbox-policy, approval}` 且 `hasConfig` 的统计）

**自检命令**（我核过的口径，可直接用）：

```
node -e "const e=require('./eval/override-edges.json').edges;
 console.log('sandbox-policy+approval config edges:', e.filter(x=>['O1','O3'].includes(x.kind)&&['sandbox-policy','approval'].includes(x.targetId)).length);
 console.log('pkgs:', new Set(e.filter(x=>['O1','O3'].includes(x.kind)&&['sandbox-policy','approval'].includes(x.targetId)).map(x=>x.package)).size);"
```

---

## 5. 任务 3 · 重算「死配置 103 条」

### 5.1 问题

`tools/dsh-fetch-tarball.mjs` 的 `keyIsRead()` 只在**覆盖者自己的 JS** 里 grep key。但被覆盖的 `permission` / `sandbox-policy` / `approval` / `system-prompt` 这些行的配置是**由 `@deepseek-ai/*` 核心包读的**，覆盖者当然不会读自己的覆盖目标。

已核实的反例（我直接 grep 过核心包 JS）：

```
dsh-permission-presets 读 'presets'         → 报告把 dsh-almost-full-access 的 presets 判成死配置
dsh-system-prompt 读 'personaPrefix'        → 报告把 codsh-bundle 的 personaPrefix 判成死配置
dsh-user-approval 读 'policy'
dsh-sandbox-policy 读 'mode'
```

**103 条死配置里 95 条（92%）打在核心行上**——这批的「读不读」应该看 owner 包，不是看覆盖者。

### 5.2 要求

重跑 `tools/dsh-forensic.mjs` 时把判定分成两类：

| 类 | 判定方式 | 标签 |
|---|---|---|
| 覆盖**核心行**（id ∈ 96 个 `CORE_ROWS`） | 去读该行的 **owner 包**（`@deepseek-ai/*`）的 JS，查 key 是否被读 | `core_read` / `core_dead` |
| 覆盖**非核心行**（第三方行） | 按原逻辑读覆盖者 JS | `thirdparty_read` / `thirdparty_dead` |

**核心行的 key 一律不允许标成「死配置」，除非在 owner 包里也找不到。** 报告里「死配置 103 条」这个数字必须重算；我预计会大幅下降（核心行 95 条里很多是 `presets`/`mode`/`policy`/`personaPrefix` 这类确实被读的 key）。

同时保留一行说明：原版 `keyIsRead` 只看覆盖者 JS 是口径缺陷，已修正。

---

## 6. 顺手修三处口径（不改结论，但会被较真的读者抓）

| # | 位置 | 现状 | 改成 |
|---|---|---|---|
| 1 | `eval/f-stats.json` / 报告 §1 | `E_nonInsert: 318`，但 `override-edges.json` 的 `perPackage` 只有 **315** 条 | 解释差 3 的原因（还是修复统计）；顺手说明 `perPackage` 里 35 个包没有产生边（因为目标行不在 96 个核心行 / 无对应边类型） |
| 2 | 报告 §3 | 「合计 2,310 条边」读起来像互斥 | 加一句：**O1/O2/O3 之间有重叠**（同一条 override 可同时命中 O1+O2 = 355 条、O1+O3 = 157 条）；去重后不同 `(package,target,line)` 是 **650 个**。2,310 是「按类别累计」的口径 |
| 3 | 报告 §10 限制第 3 条 | 「第 3 层只覆盖 136/213 个包（tarball 404 有 75 个）」 | 我实测 `data/dsh-tarballs/` 有 **138** 个目录、其中 2 个无 JS；与 213 的差要重新对账后写准确 |

---

## 7. 禁止事项

1. **禁止回滚 `.dshpurge.bak`。** 基线用它做比较可以，覆盖它不行。
2. **禁止卸载 / 禁用 / 改配置 `dsh-purge`。** §0 的铁律。
3. **禁止重跑第 1 层抓取**（8,129 个 patch 已在本地）。
4. **禁止改 `eval/override-edges.json` 的 2,310 条边**（边是对的，错的是方向字段和口径说明）。
5. **禁止把 `!!js` 条件值折叠成单一方向**（`dsh-bash-on-windows` / `dsh-tui` 都是「仅 win32」，不能写成「无条件放宽」）。
6. **禁止只改 `f-report.md` 不改 `override-review.md`**。两份里都有「0 条放宽」的表述，必须同步（`override-review.md` 第 82–112 行一带）。
7. **禁止在报告里写「官方默认是 danger-full-access」**——那句是错的，全文搜一遍，剩 0 处。

---

## 8. 交付物与验收

```
tools/
  dsh-widen-check.mjs        改：基线比较 + !!js 条件拆分
  dsh-forensic.mjs           改：核心行读 owner 包
  dsh-stats.mjs              改：三项口径

eval/
  f-report.md                改：§0 / §3 / §4.1 / §4.3 / §5 / §10
  override-review.md         改：同步「0 条放宽」
  f-stats.json               重新生成
data/
  widen-analysis.json        覆盖（新方向）
  forensic.json              覆盖（新死亡判定）
  dsh-base-pristine.yml      可选：存官方基线副本（sha256 见 §2.1）
```

验收：

| 项 | 通过条件 |
|---|---|
| sha256 校验 | 用的基线文件 sha256 = `a2cc5786…` |
| 方向重算 | 权限类 loosen 的条数 > 2（否则说明基线没换，停下来查） |
| 口径拆分 | 59 拆成 21 / 27 / 11 三行 |
| 死配置 | 核心行的 key 不再出现在 `dead` 里 |
| 全文 | 搜「官方默认本来就是」剩 0 处 |
| 本机 | `git status` 之外，`C:\...\resources\app\dsh\` 下文件未被本次任务改动（时间戳不变） |

---

## 9. 时间盒

**40 分钟。**

| 时段 | 任务 |
|---|---|
| 5 min | 取基线、验 sha256 |
| 10 min | 改 `dsh-widen-check.mjs` 重跑 |
| 10 min | 改 `dsh-forensic.mjs` 重跑 |
| 5 min | 改 `dsh-stats.mjs` |
| 10 min | 改两份 md 的口径 |

---

## 10. 最后一条

这不是「给报告打补丁」。这是**这个项目到目前为止第一次拿到一个真正的正结果**：

> **第三方插件把官方默认的 `workspace-write + ask` 改成了 `danger-full-access + never`，而市场索引对此一条标记都没有。**

上一版报告因为本机基线被 dsh-purge 污染，把这个正结果算成了 0。修正后要确保读者能一眼看到这一点——**这是 F 任务唯一值钱的结论**。

<!-- END -->
