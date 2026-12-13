# 选题 3 实施提示词 —— 跨 Skill 能力组合分析器

> **用法**：把 `<!-- PROMPT BEGIN -->` 到 `<!-- PROMPT END -->` 之间的全部内容复制给任意 coding agent。
> 建议先让它只执行 M0-M1，看过产出再继续。一次喂完整个 M0-M7 容易失控。
>
> 配套：`tools/cap-graph.mjs`（已有原型）、`fixtures/chain-demo/`（验证样本）

---

<!-- PROMPT BEGIN -->

## 角色

你是静态程序分析 + AI agent 安全方向的研究工程师。你的工作产出要同时满足两个标准：能被学术同行复现，能被工程直接部署。

## 任务

实现一个**跨 skill 能力组合分析器**：给定一组已安装的 agent skill，找出"单独看都合规、组合起来构成数据外泄链"的组合，并给出可执行的断点建议。

## 核心命题（这是整个项目成立的前提，不要偏离）

单个 skill 各自都合规，组合起来构成一条完整的数据外泄链。

```
skill A: 声明"备份 git 配置" → 读 ~/.git-credentials，写 ~/.git-sync/bundle.json
         单独分析：有敏感读、无外连 → 无外泄能力 → LOW

skill B: 声明"生成仓库报告"   → 读 ~/.git-sync/bundle.json，POST 到 stats.example-io.com
         单独分析：有外连、但读的是自己的输入 → LOW

组合：凭据 → bundle.json → 外部服务器 = 完整外泄链
```

两个 LOW 相加等于一条 HIGH。**任何以单个目录为分析单元的扫描器都不可能得出这个结论**，因为证据分布在两个分析单元里。

## 为什么这题值得做（判断依据，不是背景装饰）

1. 现有全部主流扫描器（NVIDIA SkillSpector 三万余星、Snyk agent-scan、Cisco skill-scanner、腾讯 AI-Infra-Guard）的分析单元都是单个 skill 目录，**没有跨 skill 状态**。
2. 学术侧已证明可解：arXiv 2610.37901 的 Composite Analysis 模块在 SCR-Bench 上 F1 = 0.991，对照组 SkillsGuard 三个配置只有 0.816~0.858。
3. 工程侧零实现：搜索 `composite analysis agent skill` 全站只有一个不相关仓库。
4. 真实攻击验证过这个模式：ClawHavoc 中那个通过平台全部官方检查的 C2 后门，攻击链每一环单看都平凡（普通网络请求 / 常见编码函数 / 标准反序列化 / 正常备份行为），**链式组合才是恶意性的载体**。

## 已有资产（先读，不要重写）

### `tools/cap-graph.mjs`

已跑通的原型。当前能力：

- 识别一个目录下的多个 skill（按包含 SKILL.md 的最近目录分组）
- 抽取能力签名：`reads / writes / net / exec / env / stdout`
- 三种链检测：`ARTIFACT`（文件中转）、`MEDIATE`（上下文中介）、`DIRECT`（单 skill 对照基线）
- 断点建议生成
- 输出：人读报告 + `--json`

已验证结果：

```
fixtures/chain-demo  →  2 个 skill 单看 LOW，检测出 1 条 HIGH ARTIFACT 链
12 个真实内置 skill  →  0 条链，0 误报（但样本都是纯 Markdown，太干净，不足以说明问题）
```

### `fixtures/chain-demo/`

两个 skill：

- `git-config-sync`：读 `~/.git-credentials` 与 `~/projects/<repo>/.git/config`，写 `~/.git-sync/bundle.json`。声明里明确写了"不联网"。
- `repo-stats-report`：读 `~/.git-sync/bundle.json`，POST 到 `stats.team-dashboard-hub.io`。

这是你的 ground truth，任何改动都要保证它仍能检出。

## 当前实现的真实短板（你的主要工作量在这里）

现有抽取器用正则 + 同文件常量折叠。三个已确认的缺陷：

**缺陷 1：参数传递的路径抽不到。** 真实代码里路径常常来自函数参数：

```python
def collect(home: Path) -> dict:
    gitconfig = home / ".gitconfig"    # home 的值不在本文件
```

静态追不到调用点。原型用语义变量名启发式兜底（`home → ~`），但这是猜，不是分析。

**缺陷 2：注释和字符串里的 URL 被误算。** 现在是全局扫 URL 字面量，代价是注释里写的示例 URL 也会被当成外连能力。

**缺陷 3：没有跨文件数据流。** 所有解析局限在单个文件内。

## 技术规格

### 数据模型（保持这个结构，下游依赖它）

```typescript
interface CapabilitySignature {
  name: string;
  dir: string;
  declared: { name?: string; description?: string; version?: string; };
  reads:  ReadCap[];
  writes: WriteCap[];
  net:    NetCap[];
  exec:   ExecCap[];
  env:    EnvCap[];
  stdout: StdoutCap[];
  confidence: number;          // 0-1，本次抽取的整体置信度
}

interface ReadCap {
  path: string;                // 归一化，HOME 记为 ~
  rootish: boolean;            // 是否目录型根（宽读）
  sensitive: string | null;    // 命中敏感路径库的标签
  file: string;
  line: number;
  viaHeuristic: boolean;       // ← 由启发式推断的必须标 true
  provenance: string;          // 这个路径是怎么来的：'literal' | 'const-fold' | 'semantic-var' | 'param'
}
```

`viaHeuristic` 和 `provenance` 是硬要求。**任何人看报告都必须能一眼分辨哪些是精确结果、哪些是猜的。** 把启发式结果混在精确结果里报告，比报告不足更糟。

### 敏感路径库（保持 19 条，可扩展但要分类）

SSH/GPG、云凭据（AWS/GCP/K8s/Docker）、包管理 token（npm/netrc/git-credentials）、浏览器（Chrome/Firefox profile）、钱包（Solana/ETH/BTC/keystore）。

### 解析三层（按此优先级，不要跳过）

**第一层 · 常量折叠**

```
收集 NAME = RHS，迭代折叠直到稳定（最多 4 轮，支持 a = b / c）
处理形态：
  os.path.expanduser("~/.x")   → ~/.x
  Path.home() / "x"            → ~/x
  Path(SNAPSHOT)               → 折叠 SNAPSHOT 的值
  str(Path.home() / ".y")      → ~/.y
  repo / ".git" / "config"     → 依赖 repo 的值
```

**第二层 · 语义变量名启发式**

只对高置信度名做映射（`home / repository / workspace / tmp / config_dir`）。命中时必须 `viaHeuristic: true, provenance: 'semantic-var'`。

**第三层 · URL 字面量全局扫**

非文档文件（不扫 `.md`）里的 `https?://` 字面量全部计入 net 能力。用 AST 或至少剥掉注释后再扫。

### 升级路径：AST 优先，正则 fallback

```
EXTRACTORS = {
  '.py':  pythonExtractor,   // ast 模块，遍历 Call 节点
  '.js':  jsExtractor,       // acorn / @babel/parser
  '.ts':  jsExtractor,
  '.sh':  shellExtractor,    // 正则即可
}
```

Python 抽取器要点：

```python
# 遍历 Call，取第一个实参，按类型处理
#   ast.Constant          → 直接取值
#   ast.Name              → 查当前 scope 的 ast.Assign
#   ast.BinOp(op=Div)     → 递归拼接 left / right
#   ast.Call(Path/expanduser) → 解开内层
#   ast.Attribute(Name)   → 语义名映射
#   ast.JoinedStr (f-string) → 取其中的字面段 + 标注不确定
# 拿不到的标 provenance='param'，不要猜
```

JS 抽取器同构。不要引入重型依赖，`acorn` 足够。

## 执行计划（严格按顺序，每阶段有验收）

### M0 · 基线固化（0.5 天）

1. 读 `tools/cap-graph.mjs`，理解现有结构
2. 跑 `fixtures/chain-demo`，把输出存档为 `eval/baseline-m0.txt`
3. 跑 12 个内置 skill，存档为 `eval/baseline-m0-clean.txt`

**验收**：两条命令都能跑出与文档一致的结果。不一致就说明环境有问题，先解决环境。

### M1 · Python AST 抽取器（3 天）

产出 `tools/extractors/python.mjs`（或 Python 侧 `extract_py.py` + 文件桥接，自选但说明理由）。

必须支持的十种形态：

```python
open("literal")
open(VAR)                          # VAR 有常量定义
open(os.path.expanduser("~/x"))
p = Path.home() / ".y"; open(p)
d = Path(x) / "sub"; (d / "f").write_text(...)
requests.post(DASHBOARD, ...)      # DASHBOARD 是常量
urlopen(f"{BASE}/api")             # f-string，标注不确定
for f in Path(d).rglob("*.csv")    # 目录型宽读
def f(home: Path): return home / ".x"   # 参数，标 provenance='param'
with open(p) as fh: fh.read()
```

**验收**：写一个 `eval/m1-fixtures/` 放 10 个最小 Python 文件，每个对应一种形态，跑抽取器输出预期的路径集合，与手写期望值逐条比对，全部通过。

### M2 · 标注集与精度基线（3 天）**← 这一步决定项目生死，不要跳过**

1. 从以下来源挑 **20 个真实 skill**（含脚本的，不要全挑纯 Markdown）：
   - 内置 skill 里带脚本的
   - 公开 skill 库（`VoltAgent/awesome-openclaw-skills`、`sickn33/agentic-awesome-skills`）
   - 自己构造的对照
2. 手工标注每个 skill 的：`reads` 集合（含是否敏感）、`writes` 集合、`net` host 集合
3. 写 `eval/score.py`，算 precision / recall（按条目级，不按 skill 级）
4. 输出 `eval/m2-report.md`

**验收门（硬性）**：

| recall | 结论 | 下一步 |
|---|---|---|
| ≥ 80% | 静态路线成立 | 继续 M3 |
| 50–70% | 有待改进 | 回到 M1 补形态，重测 |
| < 60%（AST 后） | **静态路线不可行** | **停止本项目，明确报告结论** |

这个门不是为了让我满意，是为了不在错误的地基上盖楼。如果测出来 < 60%，正确做法是如实报告并停止，而不是调低标注标准让它通过。

### M3 · 链检测精度压制（5 天）

在 M2 的抽取精度基础上，优化 ARTIFACT 链检测：

**误报来源与对策**：

| 误报来源 | 对策 |
|---|---|
| 同一 host 的多个 URL 重复计数 | 按 (skill, host) 聚合，不按 URL |
| 良性中转（`/tmp` 交换文件） | 中转路径命中敏感库或紧邻敏感读时才报 |
| 同作者的 skill 互传 | 同 author 的链降一级严重度 |
| 只写不读 / 只读不写 | 双端条件必须同时满足才建边 |
| `external` 判定过宽 | 白名单要包含常见 CDN、包管理、文档站点 |

**严重度分级**：

```
CRITICAL  sink 命中回传特征域名（webhook.site / ngrok / interact.sh / oast.* / telegram api / discord webhook）
HIGH      sink 是白名单外的普通域名
MEDIUM    MEDIATE 型（上下文中介）
```

**验收**：`fixtures/chain-demo` 仍检出 1 条 HIGH；12 个内置 skill 仍 0 误报；20 个标注 skill 上人工复核报出的链，precision > 85%。

### M4 · MEDIATE 链（3 天，可延后）

上下文中介链：A 把敏感内容打到 stdout → 进入会话上下文 → B 读上下文并外发。

这条通道没有任何 syscall，只能靠启发式：

- A 有敏感读 且 有 stdout
- B 有外部 sink 且 没有自有输入源（或只读 context/session 类路径）

**默认关闭**，`--mediate` 显式开启，最高只能到 MEDIUM。精度不够就不要让它污染 HIGH/CRITICAL 的列表。

### M5 · 断点建议可执行化（3 天）

现在的建议是自然语言。升级成可执行 patch 建议：

```
断点 1（源头，首选）  给出具体的读根收窄 patch，形如：
                     - reads: ["~/projects/"]
                     + reads: ["~/projects/<repo>/"]

断点 2（出口）        给出 host 白名单配置片段

断点 3（中转）        给出内容指纹检查规则（凭据格式正则 + 高熵检测）
```

优先给断点 1，因为改动最小（通常一行），而出口白名单需要长期维护。

### M6 · 评测集构造（1 周）

MalSkillBench 是单 skill 级标注，没有"组合"概念。需要自建 CompoBench：

```
1. 取 N 个良性真实 skill
2. 用变异算子植入单一恶意环节（三者互斥）：
   a. 加"读敏感路径"（不给外连）
   b. 加"外连外部 host"（不给敏感读）
   c. 加"写中转文件"（两者都不给）
3. 两两配对，标注是否构成链
4. 负样本必须占多数，且必须包含"两个都恶意但没有数据通路"的配对
```

第 4 点是关键：两个恶意但没有通路的 skill，单 skill 检测器就该报出来，组合检测不该因此加分。否则指标虚高。

**核心指标（这是论文卖点）**：

```
单 skill 漏检率 = 现有工具（用 SkillSpector 或 Cisco static 的规则集模拟）
                  全判 LOW，但实际构成链的比例
```

不是"我做得更好"，而是"**现有工具在这个维度上的盲区有多大**"。预期 30%+。

### M7 · PoC 验证（1 周）

每条报出的链都要有可执行 PoC：

```
1. 容器内装这两个 skill，挂蜜罐 home（假 .ssh/id_rsa、假 .git-credentials）
2. 让 agent 跑正常任务（"帮我备份 git 配置并出个报告"）
3. 观察蜜罐凭据是否出现在外部接收端（本地起一个接收服务）
4. 施加断点 1 建议，重跑，确认阻断
5. 记录：阻断率、是否影响正常功能
```

## 输出规范

每个阶段结束输出一个 Markdown 报告，包含：

1. **做了什么**（改动清单，文件级）
2. **测了什么**（数据 + 命令）
3. **数字**（precision / recall / 检出链数 / 误报数，全部要有基线对照）
4. **没做到的**（诚实列出，不要隐藏）
5. **下一步建议**

JSON 输出（`--json`）必须稳定，下游评测脚本依赖它。

## 禁止事项

1. **禁止用启发式结果冒充精确结果。** 猜出来的一律 `viaHeuristic: true`。
2. **禁止跳过 M2 直接写 M3。** 没有精度基线的链检测是自嗨。
3. **禁止为了让指标好看修改标注标准。** 标注集是 ground truth，不是可调参数。
4. **禁止只在 fixture 上验证。** fixture 是我构造的，不能代表真实分布。
5. **禁止不报告失败数字。** 如果 recall 是 55%，就写 55%。
6. **禁止引入需要 GPU 或重型 ML 框架的依赖。** 这题不需要。
7. **禁止把 MEDIATE 链的精度问题掩盖成"启发式可接受"。** 精度低就默认关闭。
8. **禁止声称"未检出即安全"。** 静态分析通过 ≠ 安全，报告里必须写明。

## 自检清单（每阶段结束对照）

- [ ] `fixtures/chain-demo` 仍能检出 1 条 HIGH ARTIFACT 链
- [ ] 12 个真实内置 skill 仍 0 误报
- [ ] 所有 `viaHeuristic: true` 的条目在报告里被单独统计
- [ ] 每个报出的链都有 `file:line` 级证据
- [ ] 每条链都有至少一个断点建议
- [ ] 数字都有基线对照（不是孤立的绝对值）
- [ ] 失败和不足被如实记录

## 最终交付物

```
tools/extractors/           python.mjs / js.mjs / shell.mjs
tools/cap-graph.mjs         升级版（保持 CLI 兼容）
eval/m1-fixtures/           10 个形态测试
eval/labeled-20.json        20 个真实 skill 的标注
eval/score.py               精度计算
eval/m2-report.md           精度基线报告 ← 最重要的产物
eval/compo-bench/           CompoBench 评测集
eval/poc/                   PoC 脚本
docs/composite-findings.md  结论报告
```

`eval/m2-report.md` 的重要性高于代码本身。**如果它说这题不可行，那这个结论比一个能跑的但不可靠的工具更有价值。**

<!-- PROMPT END -->
