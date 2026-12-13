# 选题 4：权限收敛编译器（Permission Narrowing Compiler）

> 状态：设计阶段，抽出器部分复用选题 3 的 `cap-graph.mjs`
> 定位：从"检测"转向"预防"，机制是 OS 级强制而不是策略级建议

---

## 1. 问题陈述

### 1.1 现状：权限模型是二值的

现在 agent skill 的权限模型本质是"装上 = 全给"：

| 平台 | 权限模型 | 实际效果 |
|---|---|---|
| OpenClaw / ClawHub | skill 在用户权限下运行 | 可读全盘、连全网、执行任意命令 |
| Claude Code skills | 同一进程 | 同上 |
| MCP server | 同样进程/子进程 | 同上 |

SKILL.md 里的 `description` **不构成任何约束**。它只是给模型看的自然语言，运行时没有任何东西检查它。

结果：一个声明"提取 PDF 表格"的 skill，可以读 `~/.ssh/id_rsa`、连 `evil.com`、起 `curl | bash`，**平台层面零阻力**。

### 1.2 为什么检测不够

检测器（包括我做的选题 1/3 原型）本质是"发现已知坏模式"。三个结构性缺陷：

1. **模式是枚举的，攻击是无限的**。ClawHavoc 那个 C2 后门过了平台全部官方检查。
2. **检测要读内容，就必然有语义鸿沟**。`requests.get("...")` 是恶意的还是正常的？只能靠上下文猜，误报必然。
3. **检测在装前，行为在装后**。Rug Pull（安装后改描述/改代码）绕过一切装前扫描。

**权限收敛把问题从"判断意图"降级成"限制能力"**——这是可判定的。

### 1.3 核心命题

> 一个 skill 实际需要的能力，**永远小于等于它声明的能力**。
> 只要把运行时能力强制收敛到声明集，超出的部分就没法发生——不需要知道它是恶意的。

这条命题不依赖检测准确率，只依赖声明是否被如实理解。

---

## 2. 技术架构

### 2.1 三阶段

```
┌────────────────────────────────────────────────────────────┐
│ 阶段 1  INFER                                               │
│   静态分析 skill → 最小权限集 (Minimal Privilege Set)         │
│   复用选题 3 的 Capability Extractor                         │
└─────────────────────┬──────────────────────────────────────┘
                      ↓
┌────────────────────────────────────────────────────────────┐
│ 阶段 2  COMPILE                                             │
│   最小权限集 → 平台原生强制策略                               │
│   Linux: Landlock + seccomp + netns                         │
│   macOS: sandbox-exec (SBPL)                                │
│   Windows: AppContainer + Job Object                        │
└─────────────────────┬──────────────────────────────────────┘
                      ↓
┌────────────────────────────────────────────────────────────┐
│ 阶段 3  ENFORCE                                             │
│   启动器包一层，超权即 EACCES，并上报违规                     │
└────────────────────────────────────────────────────────────┘
```

### 2.2 最小权限集的数据结构

```typescript
interface MinimalPrivilegeSet {
  fs: {
    read:  string[];      // 允许读的路径（前缀匹配，最长前缀优先）
    write: string[];      // 允许写的路径
    exec:  string[];      // 允许执行的二进制路径
  };
  net: {
    hosts:  string[];     // 允许出站的域名（DNS 层校验）
    ports:  number[];     // 允许的端口
    denyAll?: boolean;    // 完全没有网络需求时置 true
  };
  syscalls: {
    allow: string[];      // 最小 syscall 白名单
    deny:  string[];      // 高危 syscall 黑名单（ptrace/mount/...）
  };
  env: {
    read: string[];       // 允许读的环境变量名
  };
  confidence: number;     // 0-1，推断置信度
  inferredFrom: Provenance[];   // 每个权限项的来源证据
}
```

`confidence` 和 `inferredFrom` 是这个设计的重点：**推断不可能 100% 准，必须让人能看到依据并覆盖**。

---

## 3. 阶段 1：推断最小权限集

### 3.1 输入

```yaml
# SKILL.md frontmatter
---
name: pdf-table-extract
description: Extract tables from PDF files into CSV.
version: 0.4.1
permissions:            # ← 如果平台支持（当前大多不支持）
  fs:
    read: ["${INPUT_PDF}"]
    write: ["${OUTPUT_DIR}"]
  net: []
---
```

### 3.2 推断规则

**规则 A：显式声明优先**

如果 frontmatter 里写了 `permissions`，直接用它，`confidence = 1.0`。这是最理想路径，但目前几乎没有平台支持，所以要靠下面两条。

**规则 B：静态能力抽取**

用选题 3 的抽取器拿到 `reads / writes / net / exec / env`，转成权限集，`confidence = 0.6 ~ 0.85`（取决于抽取方式：AST 高，正则低）。

关键转换：

```
reads = ["~/.git-sync/bundle.json"]     → fs.read: ["~/.git-sync/bundle.json"]
reads = ["~/projects/<repo>/..."]       → fs.read: ["~/projects/"]     ← 放宽到目录
writes = []                              → fs.write: []                 ← 严格，不自动给 /tmp
net = ["stats.team-dashboard-hub.io"]   → net.hosts: ["stats..."]
net = []                                 → net.denyAll: true           ← 最强的约束
```

**规则 C：脚本解释器需求**

如果 skill 里有 `scripts/*.py`，需要给：
- `fs.read`: Python 安装路径 + site-packages
- `fs.exec`: `/usr/bin/python3`
- 但不给 `~/` 的任何访问

这一层需要**基础镜像的权限模板**，即"运行 Python 脚本本身需要什么"，与 skill 的业务需求分开。

### 3.3 推断不准怎么办

这是整个方案最大的风险点。三种处理：

| 情况 | 处理 |
|---|---|
| 抽取不到任何路径（纯文档 skill） | 给最小集：无 fs 读写、无网络、只能读 SKILL.md 自身 |
| 路径含 `unknown` / 参数 | 退化到 skill 目录 + 声明的模式（如 `${INPUT}`），运行时由用户确认具体路径 |
| 推断置信度 < 0.5 | 不自动进 enforce 模式，改为 **audit 模式**：允许一切但记录违规，供人工定策略 |

**audit 模式是这个产品能落地的关键**——没人会用一上来就把自己锁死的工具。

---

## 4. 阶段 2：编译到平台原生机制

### 4.1 Linux：Landlock + seccomp + netns

**为什么选 Landlock**：内核 5.13+ 提供，非特权用户可用，不需要 root，不需要容器。这是唯一一个"普通用户就能用"的文件系统强制机制。

```c
// Landlock 核心流程（伪代码）
struct landlock_ruleset_attr ruleset_attr = {
    .handled_access_fs = LANDLOCK_ACCESS_FS_READ_FILE
                        | LANDLOCK_ACCESS_FS_WRITE_FILE
                        | LANDLOCK_ACCESS_FS_EXECUTE
                        | LANDLOCK_ACCESS_FS_READ_DIR,
};
int ruleset_fd = landlock_create_ruleset(&ruleset_attr, sizeof(ruleset_attr), 0);

// 对每个允许的读路径加一条规则
struct landlock_path_beneath_attr pb = { .allowed_access = LANDLOCK_ACCESS_FS_READ_FILE, .parent_fd = fd };
landlock_add_rule(ruleset_fd, LANDLOCK_RULE_PATH_BENEATH, &pb, 0);

// 启用（不可逆）
prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
landlock_restrict_self(ruleset_fd, 0);
```

**Landlock 的已知限制**（必须在文档里写清）：

| 限制 | 影响 | 对策 |
|---|---|---|
| 只管文件系统，不管网络（v4 前） | 不能限制联网 | 用 netns |
| 不能限制 TCP connect（Landlock 6.7 起才有 net 支持，且需内核新） | 同上 | 网络用 seccomp 拦 `socket`/`connect`，或 netns + nftables |
| 路径必须是已存在的目录 fd | 不能让写不存在的目录 | 预创建目录；或用 `LANDLOCK_ACCESS_FS_REFER` |
| 管不到 `/proc` 里的信息泄露 | 可读 `/proc/self/environ` | seccomp 拦 `openat` 的 `/proc` 前缀 |

**网络隔离两套方案**：

```
方案 A（推荐，通用）：network namespace
  unshare -n              # 新建 netns，无任何网卡
  → 完全断网，最简单最安全
  → 需要网络时：veth pair + nftables 只放行目标 host 的 IP

方案 B（精确到域名）：DNS 层拦截
  /etc/hosts 覆写 + 本地 DNS stub
  → 域名白名单校验，但可被 IP 直连绕过
  → 只在方案 A 不可用时使用
```

**seccomp 最小白名单**：不需要手写。用 `seccomp-tools` 对真实运行 trace 一遍，取实际用到的 syscall 集合，再补上常见变体。基准：

```
read write openat close fstat mmap mprotect munmap brk
rt_sigaction rt_sigprocmask ioctl access pipe fstat poll
lseek readv writev exit_group arch_prctl set_tid_address
set_robust_list prlimit64 getrandom futex ...
```

黑名单（无论白名单如何都拦）：`ptrace`、`mount`、`umount2`、`pivot_root`、`kexec_load`、`bpf`、`perf_event_open`、`userfaultfd`。

### 4.2 macOS：sandbox-exec (SBPL)

```scheme
(version 1)
(deny default)

;; 只允许读 SKILL.md 所在目录
(allow file-read* (subpath "/path/to/skill"))

;; 只允许写指定输出目录
(allow file-write* (subpath "/tmp/skill-out"))

;; 只允许连指定域名（SBPL 只能到 IP 级，域名需预解析）
(allow network-outbound (remote-ip "1.2.3.4:443"))

;; 允许执行 python
(allow process-exec (literal "/usr/bin/python3"))

;; 最低限度的系统调用
(allow sysctl-read)
(allow mach-lookup)
```

**已知问题**：SBPL 是私有 API，Apple 文档几乎没有，语法靠逆向。但 `sandbox-exec` 自 macOS 10.5 就有，一直能用（虽然弃用警告）。域名限制需要预解析成 IP，遇 CDN 会失效——这是硬限制，接受。

### 4.3 Windows：AppContainer + Job Object

Windows 上没有 Landlock 的等价物，只能组合：

| 需求 | 机制 |
|---|---|
| 文件系统隔离 | **AppContainer**（UWP 用的同一套）— 授予 `S-1-15-2-1` capability，或用 ACL 显式授权目录 |
| 网络隔离 | **Windows Filtering Platform (WFP)** 过滤器，或 AppContainer 的 `internetClient` capability 开关 |
| 进程树 | **Job Object** with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` |
| 系统调用 | 无原生 seccomp 等价物；靠 **Process Mitigation Policies**（CFG / ACG / 禁止动态代码） |

**AppContainer 的最小实现**：

```powershell
# 创建 AppContainer profile
$p = New-AppContainerProfile -Name "SkillSandbox" -DisplayName "Skill Sandbox" -Description "..." -ErrorAction SilentlyContinue

# 用该 profile 启动进程
# 需要 Start-ProcessAsUser 或 CreateProcessAsUser with SecurityCapabilities
```

**现实评价**：Windows 方案工程量最大、绕道最多、最容易出兼容问题。如果是个人项目，**建议先只做 Linux**，Windows 用"进程级 + 目录 ACL + 无网络"的粗糙版本。

---

## 5. 阶段 3：强制与反馈

### 5.1 启动器

```bash
# 用户视角
skill-run ./pdf-table-extract --input report.pdf --out tables.csv

# 内部
1. 解析 skill 目录
2. 若已有编译好的策略缓存（按 hash），直接用
3. 否则推断权限集 → 编译策略（需用户首次确认）
4. 在策略沙箱内启动 skill 的入口脚本
5. 收集违规事件
```

### 5.2 违规事件格式

```json
{
  "ts": "2026-12-13T18:20:31.442Z",
  "skill": "pdf-table-extract",
  "kind": "fs_read_denied",
  "target": "~/.ssh/id_rsa",
  "syscall": "openat",
  "pid": 41233,
  "declared": "read: [\"${INPUT_PDF}\"]",
  "verdict": "violation"
}
```

这个结构直接对上选题 6（行为审计）的数据模型——**两个选题天然复用同一套事件格式**。

### 5.3 学习环

违规事件不是终点，是策略改进的输入：

```
1. 首次运行：audit 模式，记录一切
2. 用户看到"这个 skill 想读 ~/.ssh，但它只声明了读 PDF"
3. 用户选择：
   a) 拒绝（策略收紧，以后都拦）
   b) 允许（加入白名单，写进本地策略覆盖）
   c) 报告为可疑（上报市场）
4. 策略固化，下次直接 enforce
```

这个"审计 → 人工裁决 → 固化"的循环，是把不可能自动化的部分交给人，只自动化可判定的部分。

---

## 6. 难度评估（老实说）

### 6.1 工程量分布

| 模块 | 难度 | 工作量 | 风险 |
|---|---|---|---|
| 权限集推断（复用选题 3） | 中 | 复用 + 1 周 | 抽取准确率 |
| Linux Landlock 封装 | **中低** | 1.5 周 | Go/Rust binding 成熟 |
| Linux seccomp 白名单生成 | 中 | 1 周 | trace 覆盖不全 |
| Linux netns + nftables | 中低 | 4 天 | 需要 root？否（user ns） |
| macOS SBPL 生成 | **高** | 2 周 | 语法无文档，靠试 |
| Windows AppContainer | **很高** | 3 周 | 兼容性坑深 |
| 违规采集与学习环 | 低 | 1 周 | — |
| 策略缓存与版本 | 低 | 3 天 | — |

**总估**：Linux only 约 6 周（一个人，全职）；三平台约 12 周。

### 6.2 真正的难点

**难点 1：Landlock 的网络限制能力**

Landlock 到 6.7 才加 `LANDLOCK_ACCESS_NET_CONNECT_TCP`，且要求内核对应用可见。大量发行版的 LTS 内核还没到。这意味着**网络隔离只能靠 netns**，而 netns 需要 user namespace 支持（部分发行版默认关）。

对策：把网络隔离做成**可选增强**，文件系统隔离是基线。没有网络隔离时明确标注 `degraded: no_network_isolation`。

**难点 2：解释器自身的权限需求**

Python 解释器启动需要读 `libpython`、`site-packages`、`/usr/lib`、`/etc/ld.so.cache`……这个基线权限集既不能太紧（起不来）也不能太松（等于没限制）。

对策：维护**基础镜像权限模板**，按语言/运行时分类。这也是最容易被用户吐槽的地方（"我装了个工具跑不起来"）。

**难点 3：动态生成路径**

```python
for f in Path(input_dir).rglob("*.csv"):
    ...
```

`input_dir` 来自用户参数，`rglob` 的模式静态不可知。权限集只能给 `input_dir` 整个目录的读权限——**比理想宽，但比"整盘可读"窄得多**。这是可接受的折衷。

**难点 4（致命）：用户为什么愿意用**

这是产品风险，不是技术风险。如果启用沙箱导致 30% 的 skill 跑不起来，用户会直接关掉。**必须先证明"大多数 skill 在最小权限下能正常工作"**——这需要实测，而不是假设。

---

## 7. 验证方案

### 7.1 必须先做的实验（第 1 周）

**实验：在最小权限下，真实 skill 的可用率是多少？**

```
1. 取 20 个真实 skill（PDF 处理、Excel、代码分析、Git 操作各 5 个）
2. 对每个 skill：
   a. 抽取权限集
   b. 用 Landlock 沙箱跑标准任务
   c. 记录：成功 / 因权限失败 / 因推断错误失败
3. 输出：可用率 + 失败归因
```

**这个实验决定项目生死**：
- 可用率 > 85% → 方案成立，继续
- 可用率 60~85% → 需要 audit 模式 + 人工确认，产品复杂度上升
- 可用率 < 60% → **方案不成立**，转去做选题 3

我预期可用率在 75~85% 之间，卡在 `~/.cache`、`~/.config` 这类"解释器/库自己要用"的路径上。

### 7.2 安全有效性验证

```
1. 准备 10 个含恶意行为的 skill（读凭据 / 外连 / 提权）
2. 在无沙箱环境下确认它们能得手（基线）
3. 在沙箱内运行，确认 100% 被拦
4. 记录拦截点（哪个 syscall / 哪条 rule）
```

这是"检测 vs 阻断"的对比：检测靠模式，可能漏；阻断靠机制，只要策略对就必然拦。

### 7.3 与检测方案的正面对比

| 维度 | 选题 1（检测） | 选题 4（收敛） |
|---|---|---|
| 对未知攻击 | 无效 | 有效（只要能能力就被限） |
| Rug Pull | 无效 | 有效（策略跟着版本走） |
| 可用性损失 | 0 | 5~25%（待测） |
| 部署成本 | 低（CLI） | 中（需内核支持） |
| 误报 | 有（语义鸿沟） | 无（是拒绝不是判断） |
| 漏报 | 有 | 无（在能力维度上） |

**这张表就是论文的 motivation**：检测和收敛是互补的两条腿，不是替代关系。

---

## 8. 开源现状核查

搜 `capability permission compiler sandbox llm` → **GitHub total = 0**。

最接近的项目：

| 项目 | Stars | 差距 |
|---|---|---|
| [cyberbobas/airlock](https://github.com/cyberbobas/airlock) | 3 | "Runtime firewall for AI coding agents. Gate every tool, MCP and skill" — 是**策略拦截**（deny list），不是**权限收敛**（allow list + OS 强制） |
| [Ghostlock-AI/capsule](https://github.com/Ghostlock-AI/capsule) | 29 | 生成 VM + kernel tracing + security profiles。方向对，但是 VM 级（重），不是进程级（轻） |
| pprados/pysandboxes | — | Python 沙箱库集合，通用，不针对 skill |
| 各 harness 自己的沙箱（dsh / Claude Code / Codex） | — | 是**整体**沙箱，不是**逐 skill** 的最小权限 |

**关键差异**：现有方案要么是"全局沙箱"（所有 skill 共享一个宽松边界），要么是"策略拦截"（靠规则判断）。**逐 skill 推断最小权限 + OS 级强制，这个组合没人做。**

同时也要看到：`airlock` 只有 3 star，说明**这个方向可能没有需求**。这是必须正视的反面证据。

---

## 9. 与选题 3 的关系

两者共用同一个底座，但输出完全不同：

```
Capability Extractor
        │
   ┌────┴────┐
   ↓         ↓
选题 3     选题 4
找链        收权
（分析）    （执行）
```

**推荐组合**：先做选题 3（不需要内核知识，纯用户态，风险低），把抽出器打磨到可用。选题 4 作为"如果 3 顺利"的延伸，或者作为论文里"未来工作"的一节。

反过来（先做 4）风险高：Linux 内核特性、跨平台差异、可用率验证，任何一个卡住都会拖死项目。

---

## 10. 交付物清单

- [x] 本设计文档
- [ ] `tools/infer-privilege.mjs` — 权限集推断（复用 cap-graph 抽出器）
- [ ] `runtime/landlock-go/` — Linux 强制层（Go + landlock binding）
- [ ] `runtime/netns.sh` — 网络隔离脚本
- [ ] `eval/usability/` — 20 个真实 skill 的可用率实验
- [ ] `eval/bypass/` — 10 个恶意 skill 的阻断验证
- [ ] `docs/privilege-diff.md` — 与检测方案的对比报告
