# 提示词 H · 方向判定的平台基线修正（小补丁）

> 给 coding agent 执行。完整复制即可。
> 前置：`prompt/G-fix-baseline.md` 已执行，`eval/f-report.md` 已改到「放宽 3 条 + 条件式 6 条」。
> **本任务是修正 1 处逻辑 + 同步 6 处文字。** 不重跑抓取、不改 `eval/override-edges.json`、不碰本机安装目录。

---

## 0. 铁律

1. **禁止修改、回滚、重装 `...\resources\app\dsh\` 下的任何文件**（与 G 相同）。
2. **禁止重跑第 1 层抓取**（patch 已在 `eval/patch-corpus.json`）。
3. **禁止改 `eval/override-edges.json` 里的边**（2,310 条是对的）。
4. **禁止改 `data/dsh-base-pristine.yml`**（sha256 已校验 = `a2cc5786…`）。
5. **禁止手改数字凑结论**——所有条数必须由脚本重算得出。

---

## 1. 问题只有一句话

`tools/dsh-widen-check.mjs` 对 `sandbox` / `fs-sandbox` / `bash-sandbox` / `pwsh-sandbox` 的 `disabled` 行：
**把 baseline 设成 `null`，然后 `disabled: false` → loosen、`disabled: true` → restrict 一刀切。**

但官方基线里这几个行的 `disabled` 本身是**平台条件式**（或根本没有这个字段）。所以现在：

| 包 | 报告当前写法 | 实际 |
|---|---|---|
| `dsh-awesome-preset` `bash-sandbox: disabled:false` | **无条件放宽** | **只有 win32 放宽**；Linux/macOS 官方默认本来就 enabled |
| `dsh-bash-on-windows` `bash-sandbox: disabled:false` | **无条件放宽** | 同上，**仅 win32** |
| `dsh-write-protect` `sandbox` 条件式 | 「win32 下放宽 / not-win32 收紧」 | `sandbox` 官方**全平台 enabled**：win32 的 `disabled:false` 是**持平**，not-win32 的 `disabled:true` 才是收紧 → **没有放宽分支** |

**结果：无条件放宽被高估为 3 条，实际是 1 条。**

---

## 2. 已核实的事实（**不要重查**）

### 2.1 官方基线的 `disabled` 默认值（`data/dsh-base-pristine.yml`，sha256 `a2cc5786…`）

| 行 id | 基线 `disabled` | 等价语义 |
|---|---|---|
| `bash-sandbox` | `!!js process.platform === 'win32'`（**L251**） | **win32 关 / 其他平台开** |
| `pwsh-sandbox` | `!!js process.platform !== 'win32'`（**L257**） | **win32 开 / 其他平台关** |
| `sandbox`（L240） | **无 disabled 字段** | **全平台开** |
| `fs-sandbox`（L518） | **无 disabled 字段** | **全平台开** |

### 2.2 当前 `widen-analysis.json` 里的实际分布（已核对）

权限类去重 59 个站点（其中 57 条有方向 + 2 条 `not_permission`）：

```
permission      : preset_edit 20
bash-sandbox    : loosen 2 / restrict 4
pwsh-sandbox    : restrict 7
sandbox         : restrict 4 / conditional 1
fs-sandbox      : restrict 9
sandbox-policy  : conditional 3 / restrict 1 / loosen 1
approval        : conditional 2 / restrict 2 / neutral 1
```

其中 3 条 `loosen` = `dsh-awesome-preset` bash-sandbox、`dsh-bash-on-windows` bash-sandbox、`/suifei/dsh-ai-team` sandbox-policy。
其中 6 条 `conditional`：`dsh-bash-on-windows` sandbox-policy + approval、`dsh-dot-life` sandbox-policy、`dsh-write-protect` sandbox、`dsh-tui` sandbox-policy + approval。

### 2.3 还有 2 条 `not_permission` 被漏判

`widen-analysis.json` 里 `direction: not_permission` 有 2 条：
- `dsh-harness-together` `permission`（只改 `inject`）→ 不是改边界，可以保持「非配置编辑」
- **`dsh-write-protect` `sandbox-policy: disabled: true` → 应归 `restrict`/swap，不是 not_permission**（它禁掉 stock 的 policy 实现，换成自己的 `dsh-write-protect-policy`）

---

## 3. 任务 1 · 改 `tools/dsh-widen-check.mjs` 的 disabled 分支

把这一段的基线从 `null` 改成**从 `data/dsh-base-pristine.yml` 解析行里的 `disabled` 表达式**，再按平台展开成带条件的方向。

### 3.1 规则

```
从基线文件读 targetId 那一行的 disabled（可能没有）：
  没有该字段 → baseline = false（enabled，全平台）
  '!!js process.platform === win32' → baseline: win32=true, other=false
  '!!js process.platform !== win32' → baseline: win32=false, other=true
  true/false 字面量            → baseline 全平台 = 该值

对每个 override 的 disabled 值 v（true/false，或 !!js 表达式拆分支）：
  逐平台比较 v vs baseline：
    基线 disabled=true  → 覆盖 disabled=false → loosen（启用）
    基线 disabled=false → 覆盖 disabled=true  → restrict（禁用）
    相同                                        → neutral

如果不同平台方向不同 → direction = 'conditional'，branchDirs 给出每分支方向
如果所有平台一致       → direction = loosen / restrict / neutral 直接给
```

### 3.2 预期输出（供验收，不是硬编码）

按 §2.2 的数据，这次改完后：

| 包 | target | 现在 | 改后 |
|---|---|---|---|
| `/suifei/dsh-ai-team` | `sandbox-policy` | loosen | **loosen（不变，唯一无条件）** |
| `dsh-awesome-preset` | `bash-sandbox disabled:false` | loosen | **conditional**（win32 loosen / 其他 neutral） |
| `dsh-bash-on-windows` | `bash-sandbox disabled:false` | loosen | **conditional**（同上） |
| `dsh-write-protect` | `sandbox` | conditional（win32 loosen） | **conditional**（win32 neutral / 其他 restrict，**无放宽分支**） |

**改后总计（由脚本算，别手填；按去重口径应当是）：**

| direction | 条数 | 说明 |
|---|---|---|
| `loosen`（无条件） | **1** | `/suifei/dsh-ai-team` sandbox-policy |
| `conditional` | **8** | 其中 **5 条含放宽分支**（3 条 sandbox-policy：bash-on-windows / dsh-tui / dsh-dot-life；2 条 bash-sandbox `disabled:false`）；另 3 条无放宽分支（bash-on-windows 与 dsh-tui 的 approval，以及 `dsh-write-protect` sandbox：win32 neutral / 其他 restrict） |
| `restrict` | **28** | 比原来多 1 条：`dsh-write-protect` sandbox-policy（原 not_permission，禁用 stock 换自己的实现） |
| `neutral` | 1 | `fishball-core` approval |
| `preset_edit` | 20 | |
| 合计 | **58** | 另有 1 条 `dsh-harness-together` permission（只改 `inject`）不计入权限判定；59 个去重站点 − 1 = 58 |

### 3.3 顺手修 `not_permission` 那 2 条

- `dsh-write-protect` `sandbox-policy: disabled:true` → 归 `restrict`（禁用 stock，换自己的实现）
- `dsh-harness-together` `permission: inject` → 保持不是权限判定（或者标 `n/a`，不要再算进 `not_permission` 混淆权限类）

`widen-analysis.json` 的 `summary.directionCount` / `permissionByDirection` 要按**去重**后的口径重算（现在 summary 是 1162 条边含 O1/O3 重复；报告用的是去重 59 个站点，两者要能对上——建议 summary 里同时给出 `deduped` 一组数）。

---

## 4. 任务 2 · 同步改文字（6 处）

### 4.1 `eval/f-report.md` 顶部（§0 与 §0.1）

- 第 16 行「放宽 3 条 + 条件式 6 条（其中 4 条含放宽分支）」→ 新数字
- §0.1 第 28–29 行的两条列表重排：**无条件 1 条（`/suifei/dsh-ai-team`）+ 条件式 5 条（3 条 sandbox-policy + 2 条 bash-sandbox，均 win32/env 条件）**。

### 4.2 `eval/f-report.md` §4.3（第 163–215 行）

- 标题「放宽 3 条 + 条件式 6 条」→ 新数字
- 删除 `dsh-write-protect` 那一行的「win32 下放宽」，改为「win32 持平 / 非 win32 收紧」
- `dsh-awesome-preset` / `dsh-bash-on-windows` 的 `bash-sandbox: disabled:false` 标为「**条件式放宽（仅 win32）**」，不是无条件
- 第 215 行合计行按新数字重写
- `!!js` 分支表里补上 `bash-sandbox disabled:false` 两行的平台分支（现在表里只有 6 条，应该 8 条）

### 4.3 `eval/f-report.md` §5 / §8（第 241、303–304、309–310 行）

- Q4「放宽 3 条 + 条件式 6 条」→ 新数字
- 第 304 行通过率：`7/57 = 12.3%` → **按新数字重算**（无条件 1 条 + 条件式含放宽分支 5 条 = 6/58 ≈ 10.3%；并在旁边加一句「若只计无条件放宽 = 1/58 ≈ 1.7%」）
- 第 309–310 行结论段同步

### 4.4 **删掉 §7 里与新基线矛盾的整段**（第 284–288 行）

现在是：

> **为什么覆盖这么多却几乎没有放宽？**
> 1. **官方默认已经是最宽的**（`danger-full-access` + `never`）。第三方想"放宽"也无处可放宽……

这两句是上一版残留，**和本版结论直接矛盾**。替换成新机制解释（可参考）：

```markdown
**为什么放宽只有 1 条无条件？**

1. **官方默认已经是 `workspace-write` + `ask`**，所以「放宽」有目标可放（danger-full-access），但生态里绝大多数包并没有去动它——它们改的是架构形态，不是权限边界。
2. **改权限的包大多带平台/环境条件**：`dsh-bash-on-windows` / `dsh-tui` 只在 win32 放宽（因为 Git Bash 的 cygwin 运行时在受限沙箱会崩）；`dsh-dot-life` 只在 VM 模式下放宽。
3. **`name` 守卫**使用率 11.47%，但它不是必要的——覆盖行为的合法性来自 bundle 分层设计。
```

改完后全文搜「官方默认已经是最宽」应剩 **0 处**。

### 4.5 `eval/override-review.md`

- 第 69 行「只有 2 条 `disabled:false`（放宽）」→ 注明「**仅 win32 生效**（`bash-sandbox` 官方基线为 `process.platform === 'win32'` 时禁用）」
- 第 117 行 `dsh-write-protect` 那行：删掉问号，改为「win32 持平 / 非 win32 收紧」
- 第 121–124 行「放宽 3 条 + 条件式 6 条 / 通过率 12.3%」→ 新数字
- 第 155、161 行同步

### 4.6 第 15 行 / §3.1 的「11 条 config」口径

现在的表写「`sandbox-policy`/`approval` 的 `config` 11 条 / 7 个包」。实际 11 条 = **10 条 config + 1 条 `disabled`**（`dsh-write-protect` 的 `sandbox-policy: disabled:true`）。把单元格改成：

```
`sandbox-policy`/`approval` 的 config 10 条 + disabled 1 条 = 11 条 / 7 个包
```

---

## 5. 禁止事项

1. **禁止只改 `f-report.md` 不改 `override-review.md`**（两份都会出现旧数字）。
2. **禁止把 `bash-sandbox: disabled:false` 继续叫「无条件放宽」**——它只在 win32 生效。
3. **禁止手填数字**，必须由脚本算出来再抄进报告。
4. **禁止删 `prompt/G-fix-baseline.md` / 改 `data/dsh-base-pristine.yml`**。
5. **禁止重新引入「官方默认是 danger-full-access」这类表述**（全文搜「最宽」和「danger-full-access」后面的「官方」）。

---

## 6. 验收

| 项 | 条件 |
|---|---|
| `widen-analysis.json` | 去重后：`loosen` **1**、`conditional` **8**（其中含 loosen 分支 **5**）、`restrict` **28**、`neutral` 1、`preset_edit` 20（合计 58 + 1 条 not_permission） |
| `bash-sandbox` 两条 `disabled:false` | 必须是 `conditional`，不再在 `loosen` 里 |
| `dsh-write-protect` `sandbox` | 不再是含 loosen 的 `conditional`；应为 win32 neutral / 其他 restrict（**无放宽分支**） |
| `dsh-write-protect` `sandbox-policy` | 不再是 `not_permission`，归 `restrict` |
| 报告全文 | 搜「官方默认已经是最宽」→ 0 处；「放宽 3 条」旧统计 → 0 处 |
| 报告通过率 | 与 `widen-analysis.json` 一致；并注明「若只计无条件放宽 ≈ 1.7%」 |
| 本机安装目录 | `resources\app\dsh\` 下文件 mtime 未变（仍为 2026-11-24） |

---

## 7. 时间盒

**20 分钟。**

| 时段 | 任务 |
|---|---|
| 5 min | 改 `dsh-widen-check.mjs` disabled 分支 + not_permission 两条 |
| 5 min | 重跑 `dsh-widen-check.mjs` + `dsh-stats.mjs` |
| 8 min | 改两份 md 的 6 处数字与 §7 机制段 |
| 2 min | 跑验收自检 |

---

## 8. 最后一句话

这个修正不改变「有放宽」这个正结果——**`/suifei/dsh-ai-team` 那 1 条无条件放宽是真的**（`sandbox-policy: workspace-write → danger-full-access`，市场 0 标记）。

但要把「3 条无条件」的夸大收回到「**1 条无条件 + 5 条（含放宽分支的条件式）**」。**报告的可信度取决于这类数字经不经得起放大镜**——上一版是基线错，这一版是平台基线没展开，同一个毛病换了个地方。修掉它。
