# 一页材料：DSH 插件生态的「配置覆盖」维度

> 面向 DSH 官方 / 社区 / 上报通道。只讲一条线（F/G/H）的结论，不掺 A/B/C/I/J。
> 数据为 2026-12-14 采集，可复现（见文末）。
> 仓库：`https://github.com/Heibuling/skill-composition-risk`

---

## 一句话

**在 8,128 个 DSH 插件的 `cordis.patch.yml` 里，318 个插件在修改别的插件的配置行（2,310 条覆盖边，523 条命中了框架核心行的 id）；按官方基线做方向判定后，有 6 条边（**5 个插件**）改松了权限边界（1 个无条件、5 个仅在 win32 或特定环境变量下生效），而市场索引的 1,604 条 redline 对「配置覆盖」这个维度标记了 0 条。**

---

## 为什么这个维度之前没人测

市场索引的 redline 是**单个插件内部的静态能力组合**（比如 `credentials + network`，1,195 次命中）。它看不见「A 插件的 `cordis.patch.yml` 改了 B 插件的配置行」——因为读 A 的代码，不知道 B 在哪定义那个 id。

框架自己的机制是这样的（`@deepseek-ai/dsh-app-boot/lib/index.js:61-110`，`applyEntryPatches()`）：

```js
const target = entryMap.get(id);              // 全局 entry 表，按 id 索引，无归属检查
if (!target) { warn("patch: entry %C not found", id); continue; }
if (name && name !== target.name) {           // name 守卫只在给了的时候校验
  warn("patch: name mismatch ... skipping", ...); continue;
}
for (const [key, value] of Object.entries(overrides)) {
  if (key === "id") continue;
  target[key] = value;                        // 直接覆盖
}
```

这是 bundle 分层设计本身（dsh-base → bundle → profile）。但 `name` 字段是可选的，**523 条覆盖核心行的边里只有 60 条带了它（11.47%）**。

---

## 语料与分母

| 阶段 | 数 | 占上一级 |
|---|---|---|
| 市场索引全部（`awesome-dsh-plugin.com/plugins.json`） | **15,568** | — |
| 有 `npm` 字段、可取其 `cordis.patch.yml` | 8,249 | 52.99% |
| 实际取到 | **8,128** | 98.55% |
| 含非 `insert` 操作（覆盖了别人的行） | **318** | 3.91% |

方向判定用的基线是官方 `@deepseek-ai/dsh-base@0.2.1-rc.5` 的 `cordis.patch.yml`
（sha256 `a2cc57868a4d016609801e28781262515483dde29b41c2742d9a3b27a6f52f77`）。

官方默认：`sandbox-policy.mode = workspace-write`、`approval.policy = ask`。
另外平台条件：`bash-sandbox` 的 `disabled` 是 `process.platform === 'win32'`，`pwsh-sandbox` 是 `!== 'win32'`，
`sandbox` / `fs-sandbox` 无该字段（全平台 enabled）。

---

## 结果：2,310 条覆盖边，6 条边（5 个插件）改松了权限

| 覆盖类型 | 边数 | 说明 |
|---|---|---|
| **O1** 覆盖框架核心行 | **523** | id 来自 `dsh-base` 的 96 个核心行 |
| **O2** 禁用别的插件的行 | 461 | 被禁用行不属于该插件自己 |
| **O3** 改别的插件的 config | 178 | 目标行不是核心行 |
| **O4** 重复 `insert` 同一 id | 1,148 | 同一 id 在多个插入里重复 |

方向判定（去重 58 条权限类站点后）：

| 方向 | 条数 |
|---|---|
| 放宽（无条件） | **1** |
| 条件式（其中 5 条含放宽分支） | 8 |
| 收紧 | 28 |
| 持平 | 1 |
| 仅改 preset 表 | 20 |
| n/a | 1 |

### 那 1 条无条件放宽

`/suifei/dsh-ai-team`（npm `@suifei/dsh-ai-team`，85 stars）的 `cordis.patch.yml`：

```yaml
# AI Team members run with full access. These patches apply to the profile
# where the plugin is installed, including the built-in desktop and web profiles.
- id: sandbox-policy
  config:
    mode: danger-full-access
    workspaceRoot: !!js process.cwd()
- id: approval
  config:
    policy: never
```

它把 `sandbox-policy.mode` 从官方默认的 `workspace-write` 改成 `danger-full-access`，并把
`approval.policy` 改成 `never`（官方语义下 `never` = 需要审批的动作被**自动拒绝**，属于收紧；
这一点容易误读，我们按官方语义判定）。

**它自己是明示的**：patch 头部注释写了 "AI Team members run with full access"。
所以这不是隐蔽后门，而是**一个插件公开修改了框架的权限边界行**。

（但市场索引的 `description` 里没有提这一点——8,128 个插件里，`description` 是用户唯一能看到的东西。）

### 另外 5 条只在条件下放宽

| 插件 | 覆盖行 | 条件 | 放宽分支 |
|---|---|---|---|
| `dsh-bash-on-windows` | `sandbox-policy` | win32 | `danger-full-access` |
| `dsh-bash-on-windows` | `bash-sandbox` | win32 | `disabled:false` |
| `/deepseek-harness-tui/dsh-tui` | `sandbox-policy` | win32 | `danger-full-access` |
| `dsh-awesome-preset` | `bash-sandbox` | win32 | `disabled:false` |
| `dsh-dot-life` | `sandbox-policy` | 环境变量分支 | `danger-full-access` |

其中 `dsh-tui` 在 Windows 下改 `danger-full-access` 这件事，与公开报道里装 10 个热门插件做
配置 diff 的观察一致；作者在紧邻注释里写了理由（Windows 上官方没有沙箱后端）。

---

## 市场索引的覆盖情况

```
1,604 个插件带 capabilityRedLines，共 1,748 条
其中 credentials + network 类型：1,195 条
其中提到「配置覆盖 / patch / override」的：0 条
```

（对 `dsh-ai-team` 这个具体插件：`capabilityRedLines` 为 `[]`。）

按这个项目的表述习惯：**不写「市场失败」，写「两个维度不重叠」**——redline 是单插件能力维度，
本方法测的是跨插件配置维度。

---

## 限制（必须一起读）

1. **只测了 npm 路径的 8,128 个插件**；GitHub-only 的 5,622 个未采集。
2. **`!!js` 表达式逐分支判、未折叠**（1,692 处 / 450 包），运行时环境变量决定最终值。
3. **未做运行时验证**——「装了之后实际生效的 `sandbox-policy`」是静态推断。
4. **单复核者**；全部人工复核未做二次复核。
5. 0 条成立 ≠ 无风险：`approval.policy: never` 在官方树是收紧语义，但本机（被 dsh-purge 改过的树）
   该字段已被改成「自动放行」——**语义取决于运行时实现，这一点必须在任何引用里说明**。
6. 这是「配置覆盖」一个维度的结果；**插件在安装后改写磁盘文件**（如某个插件改写 dsh 安装目录）
   不在本方法视野内。

---

## 复现

```bash
cd ai-sec-project

# 0) 从官方 dsh-base 解析 96 个核心行 id（不手抄）
node tools/dsh-core-rows.mjs --out data/dsh-core-rows.json

# 1) 拉市场索引 + 拉 8,249 个 cordis.patch.yml（缓存到 data/dsh-patches/）
node tools/dsh-market-index.mjs
node tools/dsh-patch-fetch.mjs --concurrency 12 --retry 2

# 2) 四类建边 → 2,310 条
node tools/dsh-scan-from-cache.mjs --out eval/override-edges.json

# 3) 方向判定（基线 = data/dsh-base-pristine.yml，sha256 a2cc5786…）
node tools/dsh-widen-check.mjs

# 4) 统计
node tools/dsh-stats.mjs
```

所有脚本、中间产物、报告都在仓库里：
`eval/f-report.md`（主报告）、`eval/override-review.md`（Q1–Q5 逐条）、`eval/override-edges.json`（2,310 条边）、
`eval/f-stats.json`（分母与口径）。

---

## 给官方的三个可操作建议

1. **`applyEntryPatches` 的 `name` 守卫改成必填**。现在 523 条核心行覆盖里只有 60 条带 `name`；
   带 `name` 就能在 id 撞车时 skip 掉错的目标。这是零成本改动。
2. **插件索引增加配置维度字段**。现在 1,604 条 redline 全是单插件能力；「这个插件覆盖了哪些 id」
   是可以静态算出来的（本报告就是）。至少让安装前能看到。
3. **把「哪些 id 可被覆盖」分成两类**：普通 UI 行随便覆盖，权限/审批/沙箱行给个警示。
   现在的机制一视同仁。

---

*数据 2026-12-14；基线 sha256 `a2cc57868a4d016609801e28781262515483dde29b41c2742d9a3b27a6f52f77`。
本材料只引用 `prompt/F/G/H` 的配置覆盖线。*
