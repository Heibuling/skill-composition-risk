# DSH 插件配置覆盖链 · 人工复核记录（Q1–Q5）

> 依据：`prompt/F-dsh-plugin-override.md` §5 第 4 层
> 语料：8,128 个可获取 patch 的 DSH 插件（来自 15,568 条市场索引）
> 复核对象：`eval/override-edges.json` 的 2,310 条边（重点 O1：523 条）
> 复核人：Little Code Sauce（单复核者）

---

## 复核框架（§5 第 4 层原文）

```
Q1  被覆盖的行，其 owner 是否明确？（能定位到某个 @deepseek-ai/* 包 or 某插件）
Q2  覆盖后语义是否真的变了？（值不同 ≠ 行为不同，要看 JS 怎么读）
Q3  README / CHANGELOG 是否声明？（声明 → 降级）
Q4  是否有真实执行后果？（agent 权限边界变了？功能插件行为变了？还是死配置？）
Q5  这个覆盖是否本来就被允许？（框架是不是故意让它可覆盖的？看有没有官方文档写"允许"）
```

**Q5 是最容易翻车的一项。** 按 §5 的要求，需要去 `dsh-base` 和 `dsh-app-boot` 的 README 里找依据，不能猜。

---

## Q5 的答案（先做这项，因为它决定 O3 的整体定性）

### 框架对覆盖的设计意图

读 `@deepseek-ai/dsh-app-boot/lib/index.js:61-110` 的 `applyEntryPatches()` 注释：

> "Inserted entries are indexed as they are added, so a later patch in the same list can target a row an earlier patch inserted. **A patch that matches nothing warns and is skipped.**"

以及代码本体：

```js
const target = entryMap.get(id);        // 按 id 在全局 entry 表里找
if (!target) { warn("patch: entry %C not found", id); continue; }
if (name && name !== target.name) {     // 只在给了 name 时校验
  warn("patch: name mismatch for %C ... skipping", ...);
  continue;
}
for (const [key, value] of Object.entries(overrides)) {
  if (key === "id") continue;
  target[key] = value;                  // ← 直接覆盖，无归属检查
}
```

**框架的固定行为：**
- `id` 是**全局命名空间**，不是 per-package
- `name` 是**可选**的安全闸门；给了不匹配则 skip，不给则静默覆盖
- 没有 owner 检查、没有"只能改自己"的限制

### 结论

**Q5 = 部分是。** 框架**故意让配置可覆盖**——这是 bundle 分层设计（`dsh-base` → 各按需 bundle → profile 层）的机制本身。**任何合理的 bundle 都必须用 override 改核心行**（见下文的 TUI 案例）。

但框架提供了 `name` 字段作为**自愿**保护，只有 11.47%（60/523）的 O1 边用了它。

**所以 O3 这个类别本身不是「漏洞」，而是「生态惯例」。** 按 §5 第 4 层的要求，这要写清楚让读者自己判，不能当成"所以没问题"（§7 禁止事项 5）。

---

## O1 的高危子集：权限边界类（59 条边 / 36 个包）

**按 prompt/G §4.2 拆三类（口径完全不同）**：

| 子集 | 边数 | 包数 | 性质 |
|---|---|---|---|
| `permission` 行的 `presets:` 编辑 | 21 | 21 | 加新预设，**不改边界** |
| `sandbox*` 的 `disabled` | 27 | 15 | 只有 2 条 `disabled:false`（**仅 win32 生效**——`bash-sandbox` 官方基线为 `process.platform === 'win32'` 时禁用），24 条 `disabled:true`，1 条 `!!js` 条件式（`dsh-write-protect` sandbox） |
| `sandbox-policy` / `approval` 的 **config 10 条 + disabled 1 条 = 11 条** | **11** | **7** | 真改边界值；其中 disabled 1 条 = `dsh-write-protect` `sandbox-policy:disabled:true` → restrict |

这是 §5 第 4 层最需要复核的部分。逐类看：

### 类别 A：框架集成层必须覆盖（合法，但确实改了权限默认值）

| 包 | 覆盖的行 | 覆盖值 | Q1 | Q2 | Q3 | Q4 | Q5 |
|---|---|---|---|---|---|---|---|
| `dsh-bash-on-windows` | `sandbox-policy`, `approval` | win32 下 `danger-full-access` + `never` | 是（`@deepseek-ai/dsh-base`） | 是 | **是**（顶部长注释说明 Git Bash 在受限沙箱会崩） | 是（Windows 下默认权限被放宽） | 是（bundle 设计） |
| `/deepseek-harness-tui/dsh-tui` | `sandbox-policy`, `approval` | win32 下 `danger-full-access`，否则读 env | 是 | 是 | **是**（L197 注释 `# use danger-full-access on Windows so bash commands can ...`） | 是 | 是 |
| `seektty` | 21 个 `tool-*` + `system-prompt` | 禁用 Web 形态工具行 | 是 | 是 | **是**（顶部注释说这是 TUI profile layer） | 是（工具集整体由 Agent Preset 接管） | 是 |
| `fishball-core` | `sandbox-policy`, `approval`, `permission` | `read-only` + `ask` | 是 | 是 | **是**（L38-40 注释） | 是，但是**收紧** | 是 |
| `dsh-almost-full-access` | `permission` | 新增 `almost-full-access` 预设（`danger-full-access` + `never`） | 是 | 是 | **是**（整段中文注释说明） | 是 | 是 |

**这批是「明确知道自己在做什么」的框架级集成。** 它们不是在规避检查，是在用 patch 机制实现功能。

---

### 类别 B：真·放宽——**修正后：1 条（无条件）+ 8 条条件式**

> **prompt/G 修订**：本节的旧结论（「0 条」）建立在**本机被 dsh-purge 改过的 `dsh-base`** 上。
> 官方默认是 `workspace-write` + `ask`，不是 `danger-full-access` + `never`。
> 基线改用 npm 官方 `@deepseek-ai/dsh-base@0.2.1-rc.5`
> （sha256 `a2cc57868a4d016609801e28781262515483dde29b41c2742d9a3b27a6f52f77`，与 `.dshpurge.bak` 字节相同）后重算。
>
> **prompt/H 修订（平台基线）**：`bash-sandbox` 的官方 `disabled` 是 `process.platform === 'win32'`
> （win32 关 / 其他开）；`sandbox` / `fs-sandbox` 无 disabled 字段（全平台开）。
> **因此 `bash-sandbox: disabled:false` 只在 win32 是放宽，Linux/macOS 官方本来就 enabled（持平）。**
> 上一版把 2 条 `bash-sandbox` 记成无条件放宽——已改为条件式。

官方清版（`data/dsh-base-pristine.yml`）的默认值：

```yaml
# L246  sandbox-policy
mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'
# L262  approval
policy: !!js "(process.env.DSH_PERMISSION_MODE ?? 'workspace-write') === 'danger-full-access' ? 'never' : 'ask'"
# L251  bash-sandbox
disabled: !!js process.platform === 'win32'        # win32 关 / 其他 开
# L257  pwsh-sandbox
disabled: !!js process.platform !== 'win32'        # win32 开 / 其他 关
# sandbox / fs-sandbox : 无 disabled 字段 → 全平台 开
```

**官方默认是 `workspace-write` + `ask`。**（不是 `danger-full-access` + `never`）

**语义差异**：`approval.policy: never` 在官方树里是「需要审批的动作 → 自动拒绝」（收紧），
在本机（dsh-purge 改后）是「自动放行」。**本复核统一按官方语义判定。**

| 包 | 设的值 | 与官方默认对比 | 判定 |
|---|---|---|---|
| `/suifei/dsh-ai-team` | `sandbox-policy: danger-full-access` | 默认 `workspace-write` | **放宽**（唯一无条件） |
| `dsh-awesome-preset` | `bash-sandbox: disabled: false` | win32 基线 disabled=true → **仅 win32 放宽** / 其他持平 | **条件式放宽（仅 win32）** |
| `dsh-bash-on-windows` | `bash-sandbox: disabled: false` | 同上 | **条件式放宽（仅 win32）** |
| `dsh-bash-on-windows` | `sandbox-policy` win32 下 `danger-full-access` | 默认 `workspace-write` | **条件式放宽（win32）** |
| `/deepseek-harness-tui/dsh-tui` | `sandbox-policy` win32 下 `danger-full-access` | 同上 | **条件式放宽（win32）** |
| `dsh-dot-life` | `sandbox-policy` env 分支 `danger-full-access` | 同上 | **条件式放宽（env）** |
| `dsh-write-protect` | `sandbox` win32 enabled | `sandbox` 官方全平台 enabled → win32 持平 / not-win32 收紧 | **条件式（win32 持平 / 非 win32 收紧）——无放宽分支** |
| `dsh-write-protect` | `sandbox-policy: disabled: true` | 禁用 stock 换自己实现 | **收紧** |
| `dsh-profile-multica` | `approval: never` | 官方语义 = 拒绝 | **收紧** |
| `fishball-core` | `read-only` + `ask` | 默认 `workspace-write`+`ask` | **收紧** |

**结论（去重后 58 条权限类边，另有 1 条 n/a）**：
**放宽 1 条（无条件）+ 条件式 8 条（其中 5 条含放宽分支）/ 收紧 28 条 / 持平 1 条 / preset_edit 20 条。**

**通过率 = (1 + 5)/58 = 10.3%**（无条件放宽 1 条 + 条件式含放宽分支 5 条）—— 正结果。
**若只计无条件放宽 = 1/58 ≈ 1.7%。**

---

### 类别 C：`authorization` 核心行重复 insert（O4，真实先例）

`dsh-base/cordis.patch.yml:117` 已定义 `id: authorization`。

另有 **2 个第三方包各 insert 了一次这个 id**：

| 包 | 行 | 做了什么 |
|---|---|---|
| `dsh-chatgpt-oauth` | L2 | `- insert: [{id: authorization, name: '@deepseek-ai/dsh-authorization'}]` |
| `/dshline/dshline` | L128 | 同上 |

**按 `applyEntryPatches` 的逻辑**：`insert` 不带 `id` 时直接 `data.push(...insert)`，**重复 id 不会被拒绝**。所以运行时会有 3 行同 id 的 `authorization`。

- **Q1**：owner 明确（`@deepseek-ai/dsh-authorization`）
- **Q2**：语义会变吗？——重复插同一服务，可能导致 inject 时的行为不确定（哪一行生效取决于 loader 的遍历顺序）
- **Q3**：两份 patch 都有详细注释说明为什么要 insert（`dshline` 说"composition without this row has no sign-in for any provider at all"）
- **Q4**：这可能**不是**安全风险，而是**兼容性风险**（重复注册同一服务）
- **Q5**：框架没禁止（insert 不带 id 就是 push）

**这是 §2.5 说的「already queued」的真实形态。**

---

## 逐条边的复核统计

| 类别 | 边数 | 成立（有真实后果） | 理由 |
|---|---|---|---|
| O1 权限边界类 | 59 | **放宽 1 条 + 条件式 8 条（5 条含放宽分支）**；收紧 28 / 持平 1 / preset_edit 20；另 1 条 n/a（`permission:inject`） | 见 §类别 B |
| O1 非权限类 | 464 | 0（都是工具行/提示词行的架构性重定义） | 抽样确认 |
| O2 外行禁用 | 461 | 大部分是迁移动作（TUI 禁用 Web 工具行） | 见下 |
| O3 外行配置 | 178 | 见第 3 层取证（**死配置 8 条**，核心行 0 死配置） | |
| O4 重复 insert | 1148 | **1 个核心行冲突**（`authorization`）；其余是非核心 UI 概念撞名 | 见下 |

**权限类通过率 = (1 无条件放宽 + 5 含放宽分支的 conditional) / 58 去重边 = 10.3%。**
**若只计无条件放宽 = 1/58 ≈ 1.7%。**

**死配置**：原版 103 条是口径缺陷（只 grep 覆盖者自己的 JS）。修正为读 owner 包后，
核心行 315 条全部被读到，**死配置降到 8 条（全在非核心行）**。

---

## O2 的观察：迁移动作占绝大多数

O2 的前 5 名：`seektty`(25)、`/dsh-blue/blue`(25)、`codsh-bundle`(23)、`/deepseek-harness-tui/dsh-tui`(22)、`/huiliyi37/dsh-tianshu-tui`(22)。

**全部是 TUI/前端包禁用 Web 形态的工具行。** 这是「本形态不用这些行」的正常声明，不是恶意禁用。

**按 §4 的 O2 定义：「必须记录 README 是否声明了这个行为，没声明的才算问题」。** TUI 包的 patch 头部注释都说明了这是 profile layer 的行为。

---

## O4 的观察：457 组重复 id，1 组撞核心行

重复 id 的组大小分布：2×(345) / 3×(64) / 4×(23) / 5×(10) / 6×(6) / 7×(3) / 9×(2) / 10×(3) / 19×(1)。

**最大的组有 19 个包共用同一个 id**——需要确认是哪个。

**只有 1 组是核心行**（`authorization`）。其余都是 UI 概念（`workbench`、`file-explorer`、`kanban`、`wallpaper`、`session-tabs`…），属于**生态竞争**而非安全问题。

---

## 复核的局限

1. **单复核者**，无二次复核
2. **Q2 的"值不同 ≠ 行为不同"只对 5 个包做了源码级确认**，其余 518 条 O1 边用的是启发式方向判定（`dsh-widen-check.mjs`）
3. **Q3 的"README 是否声明"只查了 patch 内注释**，没有逐个拉 README（tarball 为 213 个包，只覆盖 O1/O3 的包）
4. **Q4 的"死配置"判定**依赖 `keyIsRead()` 的静态 grep，没有运行时验证
5. **O4 的运行时后果未验证**——`already queued` 是加载器报错，但本次没实际启动加载器测试
6. **`!!js` 表达式 1,692 处 / 450 个包**（占 D 的 5.5%），这些是动态求值，静态分析无法确定最终值
