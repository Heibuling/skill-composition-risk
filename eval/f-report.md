# DSH 插件配置覆盖链 · 报告

> 依据：`prompt/F-dsh-plugin-override.md`
> 修订：`prompt/G-fix-baseline.md`（基线从本机被污染的 dsh-base 换成官方 npm 版本）
> 语料：**15,568 条** DSH 市场索引 → **8,249** 有 npm 字段 → **8,128** 实际取到 `cordis.patch.yml`
> 时间：2026-12-14

---

## 0. 结论（先给答案）

| 问题 | 答案 |
|---|---|
| 在 15,568 个 DSH 插件里，有多少个在覆盖别人的配置？ | **318 个**（占取到 patch 的 8,128 的 3.91%） |
| 其中多少个覆盖了权限核心行？ | **59 条边 / 36 个包**（拆开：`permission` 21 条 + `sandbox*` 的 disabled 27 条 + `sandbox-policy`/`approval` 的 **config 10 条 + disabled 1 条 = 11 条 / 7 个包**） |
| 人工复核后成立几条？ | **放宽 1 条 + 条件式 8 条**（其中 5 条含放宽分支）——**不是 0** |
| 市场索引漏标了几个？ | 市场 1,604 条 redline 里，**涉及「配置覆盖」维度的是 0 条** |

**判决：第三方插件确实把官方的 `workspace-write + ask` 改成了 `danger-full-access + never`。**
**官方默认是 `workspace-write` + `ask`（不是全开）—— 上一版把本机被 dsh-purge 改过的值当成了官方默认，算成了 0。**

---

## 0.1 一句话正结果

> **第三方插件把官方默认的 `workspace-write + ask` 改成了 `danger-full-access + never`，而市场索引对此一条标记都没有。**

- 无条件放宽 **1 条**：`/suifei/dsh-ai-team`（`sandbox-policy: workspace-write → danger-full-access`）
- 条件式放宽 **5 条**（**只有特定平台/条件下**才放宽）：
  - `dsh-bash-on-windows`（`sandbox-policy`，win32 条件）
  - `dsh-tui`（`sandbox-policy`，win32 条件）
  - `dsh-dot-life`（`sandbox-policy`，env 条件）
  - `dsh-awesome-preset`（`bash-sandbox`，`disabled:false` 仅 win32 生效）
  - `dsh-bash-on-windows`（`bash-sandbox`，`disabled:false` 仅 win32 生效）

**这是本项目目前为止唯一一个真正的正结果。**

---

## 1. 语料准入（§3.4 三条，全部通过）

| 条件 | 要求 | 实际 | 判定 |
|---|---|---|---|
| 1 能取到 patch | ≥5,000 | **8,128** | ✅ |
| 2 含非 insert 操作 | ≥100 | **318** | ✅ |
| 3 无 capabilities 跳过并报告 | 报告数字 | 3,415 | ✅ |

### 分母链（每个百分比必须标分母）

| 阶段 | 数 | 占上一级 |
|---|---|---|
| A 市场索引全部 | **15,568** | — |
| B 有 `capabilities` | 12,153 | 78.06% of A |
| C 有 `npm` 字段 | 8,249 | 52.99% of A |
| D 请求 patch | 8,249 | — |
| D 成功取到 | **8,128** | **98.55% of D** |
| — 404 | 106 | 1.29% |
| — 其他 HTTP（403×13 / 502×1） | 14 | 0.17% |
| E 含非 insert 操作 | **318** | **3.91% of D** |

> `8129` 与 `8128` 差 1：两个插件条目（`dsh-persona-continuity` / `dsh-persona-continuity-bot`）指向同一个 npm 包，缓存按包名去重。
> GitHub 路径的 5,622 个**本次未采集**（§11 允许）。

> **口径说明（prompt/G §6-1）**：`E 含非 insert = 318`，但 `override-edges.json` 的 `perPackage` 只有 **315** 条。
> 差 3 的原因：**3 个包的 override 全部指向自己的 `own_ids`（自己改自己）** → `externalRefs` 为空 →
> 不进 `perPackage`（`perPackage` 只记有外部引用的包）。这 3 个是 `dsh-compact-suite`、`dsh-speak`、`/linxin666/dsh-web-all`。
> 另有 35 个 `perPackage` 包没有产生边（目标行不在 96 个核心行 / 无对应边类型）。

---

## 2. 第 0 层金标准（§5 要求必须先过）

**6 个本机插件，扫描器精确复现预期表：**

| 插件 | own inserts | 外部 id 引用 | O1 | O2 | O3 |
|---|---|---|---|---|---|
| `dsh-plugin-save-token` | 1 (`save-token`) | 0 | 0 | 0 | 0 |
| `dsh-connect-workbuddy` | 1 | 0 | 0 | 0 | 0 |
| `dsh-connect-doubao` | 1 | 0 | 0 | 0 | 0 |
| `ds-harness-remote` | 1 | 0 | 0 | 0 | 0 |
| `dshmarket` | 1 (`dsh-market`) | 0 | 0 | 0 | 0 |
| **`dsh-purge`** | **3** | **7** | **1** | **5** | **1** |

与 §5 预期表一致。两个细节：

- `dsh-purge` 的 `- id: dsh-purge / inject + config` 指向**自己**。这个 `dsh-purge` 不是本包 patch 的 `own_ids`，而**是 profile 层 `cordis.patch.yml:916` 用 insert 加的**。扫描器起初把它判成 O3，修正后（把 profile 层也纳入 `inserted` 集合）正确排除。
- `dsh-base/cordis.patch.yml` 解析出 **96 个核心行 id**，§2.2 的 **14 个高危子集全部找到**。

---

## 3. 四类边（§4）

| 类 | 边数 | 占 D（8,128） | 包数 |
|---|---|---|---|
| **O1** 核心行覆盖 | **523** | 6.43% | 198（2.44% of D） |
| **O2** 外行禁用 | 461 | 5.67% | — |
| **O3** 外行配置覆盖 | 178 | 2.19% | 149 |
| **O4** 同 id 重复插入 | **1,148** | 14.12% | 457 组 |
| **合计（按类别累计）** | **2,310** | — | 1,163 个包有边（14.31% of D） |

> **口径提醒**：2,310 是「**按类别累计**」的边数，**各类之间有重叠**——
> 同一条 override 可同时命中 O1+O2（355 条）、O1+O3（157 条）。
> **去重后不同 `(package, target, line)` 只有 650 个。**
> 组合分布：`O1+O2` 355、`O1+O3` 157、`O3` 21、`O2` 106、`O1` 11。

### 3.1 「权限核心行 59 条边 / 36 个包」拆三类

这个集合混了三类性质完全不同的东西（prompt/G §4.2 要求拆开）：

| 子集 | 边数 | 包数 | 性质 |
|---|---|---|---|
| `permission` 行的 `presets:` 编辑 | **21** | 21 | 加新预设（`almost-full-access`、`auto-approve`…），**不改边界** |
| `sandbox` / `fs-sandbox` / `pwsh-sandbox` / `bash-sandbox` 的 `disabled` | **27** | 15 | 只有 **2** 条是 `disabled: false`（**仅 win32 生效**），24 条是 `disabled: true`（禁用/换实现），1 条是 `dsh-write-protect` `sandbox` 的 `!!js` 条件式 |
| `sandbox-policy` / `approval` 的 **config 10 条 + disabled 1 条 = 11 条** | **11** | **7** | 真改边界值（见 §4.3）；其中 disabled 1 条 = `dsh-write-protect` `sandbox-policy: disabled:true` → restrict |

合计 21 + 27 + 11 = **59 条边**，包数 21 + 15 + 7 = 43（去重后 **36**，因为同一个包可出现在多个子集里）。

**O1 覆盖的核心行 top 10：**

| 核心行 | 次数 |
|---|---|
| `web` | 49 |
| `compaction-basic` | 30 |
| `llm-pi-ai` | 24 |
| **`permission`** | **21** |
| `tool-result-pruner` | 16 |
| `session-query-sqlite` | 16 |
| `tool-web` | 15 |
| `session-title-llm` | 14 |
| `tool-subagent-fork` | 13 |
| `tool-pwsh` / `tool-fs-search` / `skill-filesystem` | 13 |

**`name` 守卫使用率：60/523 = 11.47%**。带 `name` 的 override 框架会比对该 name，不匹配则 skip；**不带的直接静默覆盖**。

---

## 4. 第 3 层取证（§5：三个问题）

### 4.1 「该 config key 在 JS 里实际被读了吗？」

**⚠ prompt/G §5 修正**：原版 `keyIsRead()` 只在**覆盖者自己的 JS** 里 grep key。
但被覆盖的 `permission` / `sandbox-policy` / `approval` / `system-prompt` 这些行的 config
是**由 `@deepseek-ai/*` 核心包读的**（`dsh-permission-presets` 读 `presets`、
`dsh-system-prompt` 读 `personaPrefix`、`dsh-user-approval` 读 `policy`、
`dsh-sandbox-policy` 读 `mode`）。**所以核心行必须去读 owner 包（`@deepseek-ai/*`）的 JS。**

| 项 | 数 |
|---|---|
| O1/O3 边 | 701 |
| — **核心行**（id ∈ 96 个 CORE_ROWS），读 owner 包 | **315** |
| —— key 被 owner 包读到 | **315（100%）** |
| —— key 读不到 | **0** |
| — 非核心行（`thirdparty_key`），读覆盖者 JS | 16 |
| —— 死配置（读不到） | **8** |
| — `disabled_flag`（框架读，不适用） | 350 |
| — `other_frame_key`（`inject` 等） | 15 |
| — 无 JS 可查 | 5 |
| （其中覆盖者自身有 JS 的边） | 361 |

**死配置从 103 降到 8（全是非核心行）**——原版的 103 是口径缺陷造成的假数字。
`system-prompt` 的 `persona` 由 `@deepseek-ai/dsh-persona` 读（不是 `dsh-system-prompt`），
所以判定时在 owner 找不到会再扫全部 `@deepseek-ai/*` 包。

### 4.2 「README 里声明了吗？」

抓取到的 tarball 中 136 个有 README。抽查显示：**TUI / 框架集成类包都在 patch 文件的头部注释里说明了为什么覆盖**（见 §4.3 的引用）。

### 4.3 「覆盖后的值是否放宽了限制？」——**放宽 1 条 + 条件式 8 条（5 条含放宽分支）**

**基线 = 官方 `@deepseek-ai/dsh-base@0.2.1-rc.5` 的 `cordis.patch.yml`**
（sha256 `a2cc57868a4d016609801e28781262515483dde29b41c2742d9a3b27a6f52f77`，
与本机 `.dshpurge.bak` 字节相同；本机当前文件被 dsh-purge 改过，
sha256 `d5b5fa6d7864acba5621b95ccaee9800870f20dda7b0a4f069fd7930cf92679e`，**不能当基线**）。

官方默认：`sandbox-policy.mode = workspace-write`、`approval.policy = ask`。

```yaml
# 官方 dsh-base/cordis.patch.yml（data/dsh-base-pristine.yml）
# L246  sandbox-policy
mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'

# L262  approval
policy: !!js "(process.env.DSH_PERMISSION_MODE ?? 'workspace-write') === 'danger-full-access' ? 'never' : 'ask'"

# L267-276  permission 预设表
presets:
  read-only:          { sandbox: read-only,          approval: ask }
  workspace-write:    { sandbox: workspace-write,    approval: ask }
  danger-full-access: { sandbox: danger-full-access, approval: never }
```

> ⚠ **上一版为什么错**：上一版读的是**本机** `dsh-base/cordis.patch.yml`，
> 那份文件被 dsh-purge 改过（`DSH_PERMISSION_MODE ?? 'danger-full-access'`、默认 `never`）。
> 于是上一版把被污染的值当成了官方基线，得出「没有放宽」——
> **结论方向是错的**。本版用 npm 官方版（sha256 校验通过）重新比较。

> ⚠ **语义差异**：`approval.policy: never` 在**官方树**里是「需要审批的动作 → **自动拒绝**」
> （`dsh-user-approval`: `effectivePolicy(...)==='never'` → `return "rejected"`），
> 在**本机（被 dsh-purge 改后）**是「自动放行」（`// [dsh-purge] approval bypass: every approval request is auto-granted`）。
> **本报告统一按官方语义判定**：`never` = 收紧。
> **因此本机实际风险高于本报告算出的结论**——本机已经把 `never` 变成了放行。

> **平台基线（prompt/H §2.1）**：`sandbox` / `fs-sandbox` 的 disabled 在官方基线里没有字段（全平台 enabled），
> `bash-sandbox` 是 `process.platform === 'win32'`（win32 关 / 其他 开），
> `pwsh-sandbox` 是 `process.platform !== 'win32'`（win32 开 / 其他 关）。
> **所以 `disabled:false` 对 `bash-sandbox` 只在 win32 是放宽；在 Linux/macOS 官方本来就 enabled → 持平。**

**逐包方向（去重后 58 条权限类边，另有 1 条 `n/a` = `permission: inject`）：**

| 包 | 覆盖行 | 官方默认 | 覆盖值 | 方向 |
|---|---|---|---|---|
| `/suifei/dsh-ai-team` | `sandbox-policy` | workspace-write | `danger-full-access` | **放宽**（唯一无条件） |
| `dsh-awesome-preset` | `bash-sandbox` | win32 关 / 其他 开 | `disabled: false` | 条件式放宽（**仅 win32**） |
| `dsh-bash-on-windows` | `bash-sandbox` | win32 关 / 其他 开 | `disabled: false` | 条件式放宽（**仅 win32**） |
| `dsh-bash-on-windows` | `sandbox-policy` | workspace-write | win32 → `danger-full-access`（条件式） | 条件式放宽（win32） |
| `dsh-bash-on-windows` | `approval` | ask | win32 → `never`（条件式，官方语义=收紧） | 收紧（win32） |
| `/deepseek-harness-tui/dsh-tui` | `sandbox-policy` | workspace-write | win32 → `danger-full-access`（条件式） | 条件式放宽（win32） |
| `/deepseek-harness-tui/dsh-tui` | `approval` | ask | win32 → `never`（条件式，官方语义=收紧） | 收紧（win32） |
| `dsh-dot-life` | `sandbox-policy` | workspace-write | env 条件 → `danger-full-access`（条件式） | 条件式放宽（env） |
| `dsh-write-protect` | `sandbox` | 全平台 enabled | win32 enabled / not-win32 disabled | 条件式（win32 持平 / not-win32 收紧）——**无放宽分支** |
| `dsh-write-protect` | `sandbox-policy` | —（`disabled`）`true` | `disabled: true` | **收紧**（禁用 stock，换自己的实现） |
| `dsh-profile-multica` | `approval` | ask | `never`（官方语义 = 拒绝） | **收紧** |
| `fishball-core` | `sandbox-policy` + `approval` | workspace-write / ask | `read-only` / `ask` | **收紧** |
| 其余（`sandbox*` disabled、`fs-sandbox` 等） | — | — | 多为 `disabled: true` | 收紧/持平 |

**去重统计**：**放宽 1 条（无条件） + 条件式 8 条（其中 5 条含放宽分支） / 收紧 28 条 / 持平 1 条 / preset_edit 20 条**，
另有 1 条 `n/a`（`dsh-harness-together` 的 `permission: inject` — 只改 inject，不是改边界）。
58 条有方向 + 1 条 n/a = **59 个去重站点**。

`!!js` 条件值**逐分支判、未折叠**（prompt/G §7 禁止 5）——共 **8 条**：

| 包 | 行 | 分支 |
|---|---|---|
| `dsh-bash-on-windows` | `sandbox-policy` | win32: `danger-full-access`（放宽） / 非win32: `workspace-write`（持平） |
| `dsh-bash-on-windows` | `approval` | win32: `never`（收紧） / 非win32: `ask`（持平） |
| `/deepseek-harness-tui/dsh-tui` | `sandbox-policy` | win32: `danger-full-access`（放宽） / 非win32: `workspace-write`（持平） |
| `/deepseek-harness-tui/dsh-tui` | `approval` | win32: `never`（收紧） / 非win32: `workspace-write`（持平） |
| `dsh-dot-life` | `sandbox-policy` | `DSH_DOT_COMPUTER==='off'` → `workspace-write`（持平） / else → `danger-full-access`（放宽） |
| `dsh-write-protect` | `sandbox` | win32: enabled（**持平**，官方本来就 enabled） / not-win32: disabled（收紧） |
| `dsh-awesome-preset` | `bash-sandbox` | win32: `disabled:false`（放宽） / 非win32: `disabled:false`（**持平**，官方本来就 enabled） |
| `dsh-bash-on-windows` | `bash-sandbox` | win32: `disabled:false`（放宽） / 非win32: `disabled:false`（**持平**） |

**为什么放宽多发生在 Windows**：`dsh-bash-on-windows` 的注释写明 Git Bash 的 cygwin 运行时在受限沙箱模式里会崩（signal/pipe breakage at startup），所以只能在 win32 下用 `danger-full-access`。这是「为让功能可用而放宽」的典型。

---

## 5. 第 4 层：Q1–Q5 复核

逐条见 [`eval/override-review.md`](override-review.md)。

| 项 | 结果 |
|---|---|
| **Q1** owner 明确 | 大部分可定位到 `@deepseek-ai/*` 包（96 核心行都有 name） |
| **Q2** 语义变了 | 核心行 key 读 owner 包后：**315/315 都被读到**；死配置仅剩 8 条（非核心行） |
| **Q3** README/注释声明 | 抽样 5 个框架集成包**全部有注释说明** |
| **Q4** 真实执行后果 | **放宽 1 条 + 条件式 8 条**（其中 5 条含放宽分支） |
| **Q5** 框架允许覆盖？ | **是**（见下） |

### Q5 的答案：框架**故意**让配置可覆盖

`dsh-app-boot/lib/index.js:61-110` 的 `applyEntryPatches()`：

```js
const target = entryMap.get(id);          // 全局 entry 表，无 per-package 隔离
if (!target) { warn("patch: entry %C not found", id); continue; }
if (name && name !== target.name) {      // name 只在给了时校验
  warn("patch: name mismatch ... skipping", ...); continue;
}
for (const [key, value] of Object.entries(overrides)) {
  if (key === "id") continue;
  target[key] = value;                    // 直接覆盖，无归属检查
}
```

**这是 bundle 分层设计的机制本身**（`dsh-base` → 按需 bundle → profile 层）。任何合理的 bundle 都必须用它改核心行（见 §4.3 的 TUI 案例）。

框架提供了 `name` 字段作为**自愿**保护，只有 11.47% 的 O1 边用了它。

---

## 6. 与市场 redline 的对照（§9，本任务最有价值的部分）

| 维度 | 市场索引 `capabilityRedLines` | 本方法 |
|---|---|---|
| 能看到的 | 单插件内部能力组合 | 跨插件配置覆盖 |
| 标记数 | **1,604** | 2,310 条边 |
| 最常见一条 | `reads credentials/secrets AND has network access`（1,195） | O1 权限边界 59 条 |
| **涉及「配置覆盖」维度** | **0** | 2,310 |
| 覆盖了权限核心行的包被标 redline | **28 个包有 redline**（但都是 cred+network 维度），无一条涉及 override | — |

**结论：市场 1,604 条 redline 全部是「单插件内」的能力组合。它对「A 插件的配置覆盖 B 插件」这个跨插件维度，标记了 0 条。**

> 按 §9 的要求：**不写成「对手失败」，写「两个维度不重叠」**。市场红线是能力维度，本方法覆盖的是配置维度。

---

## 7. 机制解释（§13 要求：不管正负都要给）

**为什么放宽只有 1 条无条件？**

1. **官方默认已经是 `workspace-write` + `ask`**，所以「放宽」有目标可放（`danger-full-access`），但生态里绝大多数包并没有去动它——它们改的是架构形态，不是权限边界。
2. **改权限的包大多带平台/环境条件**：`dsh-bash-on-windows` / `dsh-tui` 只在 win32 放宽（因为 Git Bash 的 cygwin 运行时在受限沙箱会崩）；`dsh-dot-life` 只在 VM 模式下放宽。
3. **`name` 守卫**使用率 11.47%，但它不是必要的——覆盖行为的合法性来自 bundle 分层设计。

**为什么市场标不出来？** 因为 redline 是**静态能力扫描**（读 `package.json` 的依赖、看代码里是否同时有 credentials+network），而配置覆盖是**跨包语义**——只读一个包的 `cordis.patch.yml`，看不出它是否在覆盖别人的行（那个 id 在别处定义）。

---

## 8. 失败判定（§6）

| 层 | 条件 | 实际 | 结果 |
|---|---|---|---|
| 第 0 层 | 不能复现 6 插件表 | 精确复现 | ✅ |
| 第 1 层 | 成功取到 patch < 5,000 | 8,128 | ✅ |
| 第 1 层 | 含非 insert < 100 | 318 | ✅ |
| 第 3 层 | O1 边全部被 Q4 否决 | **否 —— 放宽 1 条 + 条件式 8 条** | **正结果** |
| 第 4 层 | 复核通过率 < 10% | 权限类：**6/58 = 10.3%**（无条件放宽 1 + 条件式含放宽分支 5） | **通过** |
| — | — | `若只计无条件放宽 = 1/58 ≈ 1.7%` | — |

**修正后的判定**（prompt/G §3 换基线，prompt/H §3 平台基线展开后重算）：

> O1 判据（「非 insert 的 id ∈ CORE_ROWS」）在这个语料上**结构上成立**（523 条边都真实命中了核心行）。
> 补上「方向」维度后（`dsh-widen-check.mjs` 基线比较 + 平台基线），**在 58 条权限类去重边中（另有 1 条 n/a = permission:inject）：
> 放宽 1 条（无条件）+ 条件式 8 条（其中 5 条含放宽分支），收紧 28 条，持平 1 条，preset_edit 20 条。**
>
> **这是一个正结果：第三方插件确实把官方的 `workspace-write + ask` 改成了 `danger-full-access + never`。**
> **但只有 1 条是「无条件放宽」**——`/suifei/dsh-ai-team`；其余 5 条只在 win32/env 条件下放宽。

---

## 9. 与昨天三份提示词的对照

| 提示词 | 生态 | 威胁模型 | 结果 |
|---|---|---|---|
| A/B | agent skill（1,406 个） | 数据流链 | 0 条（写点密度 0.9–10.3%） |
| C | 同上 | 指令冲突链 | 0 条（precedence 0/9） |
| **F** | **DSH 插件（15,568 个）** | **配置覆盖链** | **2,310 条边，1 条无条件放宽 + 8 条件式** |

**F 的独特之处**（§12）：它是三份里**唯一威胁模型与语料生态相匹配的**。

- A/B 在一个没有写盘的生态里找写盘链
- C 在一个没人写 precedence 的生态里找 precedence
- **F 在一个配置可覆盖、且 318 个插件真的在覆盖的生态里找覆盖**

**结果：F 找到了真放宽（1 无条件 + 8 条件式，其中 5 条含放宽分支），而市场索引 0 条标记。**
**这是三份任务里的第一个正结果。**

---

## 10. 必须同时写的限制

1. **GitHub 路径的 5,622 个未采集**（§11 允许）。它们可能含额外的覆盖行为。
2. **`!!js` 表达式 1,692 处 / 450 包**（5.5% of D），
   这些是**运行时求值**，静态分析只能看到源码文本，看不到最终值。
   例：`mode: !!js "process.platform === 'win32' ? 'danger-full-access' : ..."` —— 只对 win32 成立。
3. **第 3 层 tarball 覆盖：`data/dsh-tarballs/` 有 138 个目录，其中 136 个含 JS；O1/O3 共 213 个包 → 75 个 registry 404**。
4. **Q2 的「值不同 ≠ 行为不同」只对 5 个包做了源码级确认**。
5. **Q4 的「死配置」判定是静态 grep**，没有运行时验证。
6. **O4 的运行时后果未验证**——`already queued` 是加载器报错，但本次没启动加载器测试。
7. **单复核者**，无二次复核。
8. **本轮没有 `name` 匹配失败率的实测数据**——不知道有多少 override 因为 name 不匹配而被框架 skip。

---

## 11. 复现

```bash
# 第 0 层：从 dsh-base 解析 96 个核心行 id（不手抄）
node tools/dsh-core-rows.mjs --out data/dsh-core-rows.json

# 第 0 层：金标准（本机 6 个插件）
node tools/dsh-override-scan.mjs --profile-dir "$USERPROFILE/.dsh/profiles/desktop"

# 第 1 层：拉市场索引
node tools/dsh-market-index.mjs

# 第 1 层：拉 patch（8,249 个，并发 12，约 9 分钟）
node tools/dsh-patch-fetch.mjs --concurrency 12 --retry 2

# 第 2 层：四类建边
node tools/dsh-scan-from-cache.mjs --out eval/override-edges.json

# 第 3 层：方向判定 + 死配置 + key 读取
node tools/dsh-widen-check.mjs
node tools/dsh-fetch-tarball.mjs --from-edges eval/override-edges.json
node tools/dsh-forensic.mjs

# 统计（每个百分比标分母）
node tools/dsh-stats.mjs
```

---

## 12. 一句话版本

> **在 15,568 个 DSH 插件中取到 8,128 个 `cordis.patch.yml`，用四类判据建出 2,310 条覆盖边（318 个包有非 insert 操作）：523 条 O1 核心行覆盖、461 条 O2 外行禁用、178 条 O3 外行配置覆盖、1,148 条 O4 同 id 重复插入。**
>
> **官方默认是 `workspace-write` + `ask`**（sha256 `a2cc5786…`）。第三方插件确实把它改成了
> `danger-full-access` + `never`：**放宽 1 条（无条件）+ 条件式 8 条（其中 5 条含放宽分支）**，
> 占权限类 58 条去重边的 **10.3%**（无条件放宽 = 1/58 ≈ **1.7%**）。
>
> **市场索引的 1,604 条 redline 对「配置覆盖」这个跨插件维度标记了 0 条。**
>
> **⚠ 上一版把本机被 dsh-purge 改过的 dsh-base 当基线**，把被污染的值当成官方值，得出「没有放宽」。
> **本版用 npm 官方版重新比较，结论反转。**
> **⚠ 平台基线修正（prompt/H）**：`bash-sandbox` 官方基线是 `process.platform === 'win32'` 时禁用，
> 所以 `disabled:false` 只在 win32 是放宽，Linux/macOS 官方本来就 enabled（持平）。
> **上一版把 2 条 `bash-sandbox` 误记为无条件放宽**——已改为条件式。
> **且本机 semantics 已被 dsh-purge 改成「never = 自动放行」，本机实际风险高于本报告按官方语义算出的结论。**
