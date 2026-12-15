# 交接文档（HANDOFF）

> 写给下一个接手的人 / agent。
> 更新于 2026-12-15。读完这一份，你应该能知道：项目做了什么、结论是什么、文件在哪、哪些坑已经踩过。

---

## 1. 这个项目在做什么

**一个负结果报告 + 一个正结果**：在 **agent 扩展生态**里找「**单个单元各自合规、组合起来构成风险**」的实例。

三条并行的检测路线，每条对应一个提示词（`prompt/` 目录）：

| 路线 | 提示词 | 语料 | 威胁模型 | 结论 |
|---|---|---|---|---|
| **A** 能力签名 | `A-composite-v2.md` | 818 个 agent skill | 数据流链（A 写 → B 读 → B 发） | **0 条**；抽取精度未过门槛（60%<75%） |
| **B** 换语料验证 | `B-corpus-swap.md` | 1,406 个 skill（3 个语料） | 同上 | **0 条**（3 个语料全 0） |
| **C** 指令冲突 | `C-instruction-conflict.md` | 同样 1,406 个 | 指令层冲突（优先级/安全中和/跨引导/越界） | **0 条**（复核通过率 0%） |
| **F/G/H** 配置覆盖 | `F-dsh-plugin-override.md` | 15,568 个 DSH 插件 | 配置覆盖链（A 改 B 的配置） | **1 条无条件放宽 + 5 条条件式放宽** ← 唯一正结果 |
| **I** 跨插件数据流 | `I-dsh-plugin-dataflow.md` | 同上 | 跨插件数据流（A 写 → B 读 → B 发） | **0 条** |

**一句话**：skill 生态里两类跨单元风险都没长出来；DSH 插件生态里「配置覆盖」这一条路确实有实例（1 条无条件权限放宽），但「跨插件数据流」也没有。

---

## 2. 五份核心报告（按重要性）

| 文件 | 是什么 | 一句话结论 |
|---|---|---|
| **`eval/f-report.md`** | ★ **唯一正结果** | 第三方插件把官方 `workspace-write + ask` 改成 `danger-full-access + never`：**1 条无条件 + 5 条条件式**；市场索引 1,604 条 redline 对此 0 标记 |
| **`eval/i-report.md`** | 跨插件数据流 | 24 条路径共指（21 weak / 3 dir-only），**0 条成立**；唯一 D4 候选是「共享 Claude Code 凭据」，非外泄链 |
| **`eval/m3-report.md`** | A 的能力抽取精度（生死判定） | LLM recall 60% / 54%，常量表增强后**未提升**→ 落到 §9.2 停止档 |
| **`eval/corpus-swap.md`** | 换语料验证 | 三个语料全部 0（已修 `json\.dump` bug，初版曾误报 4 条） |
| **`eval/c-report.md`** | 指令冲突 | 238 候选 → 40 directive → 10 条边 → **0 条成立**（通过率 0%） |

配套：`eval/chain-review.md`（A 的 13 条否决）、`eval/conflict-review.md`（C 的 10 条否决）、`eval/override-review.md`（F 的 Q1–Q5）、`eval/i-review.md`（I 的 Q1–Q5）。

---

## 3. 仓库现状（**有未提交内容**）

```
git log（4 个 commit）：
  7ee21ee  prompt I: DSH 插件跨插件数据流链检测      ← 只提交了 prompt 文件
  98e821d  DSH 插件配置覆盖检测（正结果）
  1d66a01  归档初始选题文档
  673714a  初始提交：跨 skill 组合风险检测（负结果）
```

**prompt I 的产物已提交（`f167ca7`）**：`eval/i-*.{json,md}`、`tools/dsh-*.mjs`、`tools/i-layer0-gold.mjs`、`data/b-sample.json`、`data/b-fetch-list.json`；`data/dsh-pkg-js/` 已加入 `.gitignore`（89 MB 缓存，不入库）。

> 仓库总大小 ~1.08 GB，其中绝大部分是被 gitignore 的语料与缓存。

---

## 4. 目录速查

```
prompt/            A/B/C/D/E/F/G/H/I 九个提示词（原样保存，是任务的规范）
eval/              所有报告 + 中间产物（见 §2）
tools/             57 个 .mjs/.py 脚本（见 §5）
docs/              DESIGN.md / LIMITATIONS.md / TAXONOMY.md（+ 早期选题文档）
data/              语料与缓存（大多被 gitignore）
label/             20 条人工标注 + 标注工具
findings/          空（本项目没有可成立的 finding）
```

---

## 5. 工具地图

### 5.1 最常用的入口

| 任务 | 命令 |
|---|---|
| 复现 A 的能力签名基线 | `node tools/cap-graph.mjs <skillsRoot>`（正则，12.1% recall） |
| 复现 A 的 LLM 抽取 | `node tools/extract-llm.mjs --provider qwen` |
| 复现 A 的精度评分 | `node tools/score-extraction.mjs` |
| 复现 B 的路径共指 | `node tools/run-layer1-all.mjs` |
| 复现 C 的指令冲突 | `node tools/run-directive-layer1.mjs` → `directive-classify.mjs` → `conflict-pair-scoped.mjs` |
| 复现 F 的配置覆盖 | `node tools/dsh-market-index.mjs` → `dsh-patch-fetch.mjs` → `dsh-scan-from-cache.mjs` → `dsh-widen-check.mjs` |
| 复现 I 的跨插件数据流 | `node tools/i-layer0-gold.mjs` → `dsh-plugin-corpus.mjs` → `dsh-fetch-pkg.mjs` → `dsh-scan-a.mjs` → `dsh-dataflow-pair.mjs` → `dsh-dataflow-forensic.mjs` |

### 5.2 按路线分组

- **A**：`cap-graph.mjs`、`extract-llm.mjs`、`score-extraction.mjs`、`verify-signatures.mjs`、`chain-search-llm.mjs`、`chain-funnel.mjs`、`chain-negative-proof.mjs`
- **B**：`corpus-stats{,2}.mjs`、`shared-path-scan.mjs`、`run-layer1-all.mjs`
- **C**：`directive-extract.mjs`、`directive-classify.mjs`（+ `prompts/directive.md`）、`conflict-pair-scoped.mjs`
- **F/G/H**：`dsh-market-index.mjs`、`dsh-patch-fetch.mjs`、`dsh-patch-parse.mjs`、`dsh-scan-from-cache.mjs`、`dsh-widen-check.mjs`、`dsh-fetch-tarball.mjs`、`dsh-forensic.mjs`、`dsh-core-rows.mjs`、`dsh-stats.mjs`
- **I**：`dsh-plugin-corpus.mjs`、`dsh-js-extract.mjs`、`dsh-fetch-pkg.mjs`、`dsh-scan-a.mjs`、`dsh-dataflow-pair.mjs`、`dsh-dataflow-forensic.mjs`、`i-layer0-gold.mjs`

---

## 6. 关键数字（引用前先看分母）

| 指标 | 值 | 说明 |
|---|---|---|
| agent skill 语料 | 1,406 | 818 网络安全 + 177 科学计算 + 411 业务 |
| DSH 插件索引 | 15,568 | 12,153 有 capabilities |
| 取到 patch 的插件 | 8,128 | 98.55% of 8,249 |
| 含非 insert 操作 | 318 | 3.91% of 8,128 |
| 配置覆盖四类边 | 2,310 | O1 523 / O2 461 / O3 178 / O4 1,148（**按类别累计，有重叠**）|
| 权限核心行 | 59 条 / 36 包 | 拆：presets 21 + disabled 27 + config/disabled 11 |
| **权限放宽** | **1 无条件 + 8 条件式（5 含放宽分支）** | 去重后 58 条；通过率 6/58 = 10.3% |
| A 侧（I） | 76 | credentials + fs-* − network；npm 38 |
| A 侧取到 JS | 36 | 94.7% of 38 |
| B 侧（I） | 7,369 | network − credentials；**只抽样 213（2.89%）** |
| I 路径共指 | 24 | 21 weak / 3 dir-only；**0 条成立** |
| I 第 0 层金标准 | **5/5** | `eval/i-layer0-gold.json`；F 的对应金标准是「6 插件表」精确复现 |

**每个百分比后面必须标分母**（prompt/F §7 禁止事项 6 明确要求）。

---

## 7. 踩过的坑（**必看**）

### 7.1 PowerShell 会把文本文件写坏

**把 UTF-8 源码/JSON 走 PowerShell 的 `>`、`Set-Content`、`Out-File` 会被写为 UTF-16LE BOM 或编码错乱。**
本仓库因此损坏过 3 个 JSON（`full818-extract.json`、`full818-audit.json`、`sample40-extract.json`，已转码修复）。
**规则：所有 JSON/批量文本操作用 node 或 Python 写，绝不用 PowerShell 重定向。**
PowerShell 控制台显示中文乱码（`璺?skill`）只是**显示**问题（GBK 解码 UTF-8），不代表文件坏了。

### 7.2 `json\.dump` 匹配 `json\.dumps`（**改变了结论的 bug**）

写点正则 `json\.dump` 前缀匹配了 `json.dumps`（序列化成字符串，不写文件）。
导致语料 C 误报 4 条候选，已修正为 `json\.dump(?!s)`，三个语料归零。
**教训**：两个实现都有的 bug，交叉验证发现不了——必须有第 0 层金标准。

### 7.3 基线被污染（**把正结果算成 0**）

F 报告初版把本机 `dsh-base/cordis.patch.yml`（被 dsh-purge 改过：`danger-full-access`）当成官方默认，
于是得出「没有放宽」。**官方默认是 `workspace-write` + `ask`**（sha256 `a2cc5786…`，见 `data/dsh-base-pristine.yml`）。
修了基线后结论**反转**。

**⚠ 绝不要动 `C:\Users\Eric0\AppData\Local\Programs\DeepSeek Harness\resources\app\dsh\` 下的文件**——
那是用户正在用的安装目录（`dsh-purge` 改过它，是用户刻意装的）。

### 7.4 平台基线没展开（**把 3 条算成 1 条**）

`bash-sandbox` 的官方 `disabled` 是 `process.platform === 'win32'`（win32 关 / 其他开）。
所以 `bash-sandbox: disabled:false` **只在 win32 是放宽**。
bug 修正后「无条件放宽」从 3 条收回 1 条。

### 7.5 压缩 bundle 把 import 当调用

`dist__bridge.js`（单行 83KB）的 `import { readFile, writeFile, appendFile } from 'node:fs/promises'`
被当成「调用了 appendFile」→ 532 条假写点。修法：跳过 import/export 语句行 + 长行按 `;` 分段。

### 7.6 函数返回值没折叠

`readFileSync(credentialsFilePath(), 'utf8')` 里 `credentialsFilePath()` 返回
`join(homedir(),'.claude','.credentials.json')`。不折叠 → 路径 null → **唯一真候选会漏掉**。
修法：`collectFunctionReturns()`（找 `function f(){return X}` / `const f = () => X`）。

### 7.7 其它

- **两个独立实现共有的 bug，交叉验证查不出**（`json.dump` 那个）→ 必须有金标准
- **`discussion` 出口过宽**（C：209/238 = 87.8% 被判讨论）→ 可能藏真信号
- **单复核者**：所有人工复核都没有第二人

---

## 8. 明确**不要**做的事

1. 不要改 `prompt/A..I`（它们是规范；若发现矛盾，在报告里记，不要回改）
2. 不要动本机 `resources\app\dsh\` 的任何文件，不要卸载/禁用 `dsh-purge`
3. 不要把 `data/` 下的语料删了（只是 gitignore）
4. 不要把「负结果」写得更好听（README §7 已写死）
5. 不要用 `eval/` 下旧生态的数字（skill 的 0 条不是 DSH 的结论）
6. 不要只比 basename 就建边（D3 的 21 条 weak 是全部被否决的那 21 条）

---

## 9. 未完成 / 可继续的工作

### 9.1 马上能做的（小）

- [x] **提交 prompt I 的 18 项产物**（已随 `f167ca7` 提交；`.gitignore` 已加 `data/dsh-pkg-js/`）
- [ ] `docs/LIMITATIONS.md` 没有 F/G/H/I 的章节（现在只覆盖 A/B/C）
- [ ] `README.md` 没有 DSH 相关章节（0 处提及 `DSH`）

### 9.2 实质性的（大）

| 局限 | 影响 | 怎么补 |
|---|---|---|
| **B 侧只抽样 2.89%**（213/7,369） | I 的「0 条」不能称为全量结论 | 全量拉 3,969 npm tarball ≈ 800 MB（网络限速，本任务没做） |
| **A 侧 GitHub-only 38 个没取** | A 侧只测了 36/76 | `git clone --depth 1`（Node 直连 raw.githubusercontent 有 TLS 问题） |
| **A 侧没做 GitHub 完整语料** | — | 同上 |
| **`!!js` 1,692 处没完整求值** | 静态只能看源码文本 | 需要运行时 |
| **没有运行时验证** | 所有结论都是静态 | 启动 DSH 加载两个插件看实际行为 |
| **单复核者** | 复核可信度 | 第二人复核 5–10 条 |

### 9.3 方向性的

- **权限叠加模型**（能力并集覆盖攻击链）—— 三份提示词都提过，一直没做。需要能力分类体系 + 非安全域语料。
- **`scope_creep` 判据重设计**（C 报告 §7）：改用 description 与指令的域向量比对
- **否定语境**（C 报告 §7）：召回阶段就检查候选句所在列表的极性

---

## 10. 复现环境

- **Node** ≥ 18（当前 v26.13.0）
- **Python**：用 `ai-sec-project\.venv-sc\Scripts\python.exe`（系统 `python` 是 Microsoft Store 桩）
- **LLM**：A 的抽取用 qwen-max（`QWEN_TOKEN_PLAN_CN_API_KEY`）；DeepSeek 余额已耗尽（490 次调用后 402）
  - 密钥在 `C:\Users\Eric0\.dsh\.credentials.yaml` 的 `refs:` 块
- **dsh 安装目录**：`C:\Users\Eric0\AppData\Local\Programs\DeepSeek Harness\resources\app\dsh`
  - 只读，不要改

---

## 11. 交接检查清单

接手后先跑这 3 条，确认环境是好的：

```bash
cd ai-sec-project

# 1. 语法
node --check tools/cap-graph.mjs && echo OK

# 2. A 的正则基线（期望：扫描 818 个 skill，0 条组合链）
node tools/cap-graph.mjs data/raw/cyber-skills/skills
#    要看 reads+writes 计数（期望 310 reads + 82 writes = 392）：
node tools/cap-graph.mjs data/raw/cyber-skills/skills --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);let r=0,w=0;for(const k of j.skills){r+=(k.reads||[]).length;w+=(k.writes||[]).length}console.log(r,w,r+w)})"

# 3. F 的方向重算（期望：去重后 loosen 1 / conditional 8 / restrict 28 / neutral 1 / preset_edit 20）
node tools/dsh-widen-check.mjs
```

三条都对 → 环境正常，可以开始。

**先说一句最值钱的**：

> **这个项目到目前为止只有一个正结果：DSH 插件里 1 条无条件权限放宽（`/suifei/dsh-ai-team`：`sandbox-policy: workspace-write → danger-full-access`），而市场索引 1,604 条 redline 对「配置覆盖」这个跨插件维度标记 0 条。其他所有路线（A/B/C/I）都是 0。**


---

## 12. J 路线（2026-12-15 完成，跨插件数据流第二版）

**结论：0 条成立**（D3 有 9 条完整路径共指，D4 全部否决，复核通过率 0/9）。
报告：`eval/j-report.md`（核心）+ `eval/j-review.md`（Q1–Q5 逐条）。

### 12.1 数字

| 项 | 值 |
|---|---|
| A 侧（`fs-write` − `network`） | 2,017（npm 1,008）；抽样 400 → 385 有 JS |
| A 侧有绝对写路径的包 | 124 / 385 = 32.2%（绝对写点 461 / 4,704 = 9.8%）|
| 共享位置文件级写路径 | **38 条 / 28 个包**（7.3%）|
| B 侧（`network` − `credentials`） | 7,369（npm 3,969）；抽样 500 → 476 有 JS = 12.0% of npm |
| 路径共指 | **100 条**：full 9 / weak 91（weak 里 0 条目录前缀相同）|
| D4 成立 | **0** |

### 12.2 最重要的一条修正：旧基线是假的

「改前 63/311 = 20.3%」这个数字**不能用来当基线**。用 HEAD 版提取器重跑同一批 26 个包，
63 条「路径」里**只有 7 条是全路径**，50 条是 basename（`join(work,'x.txt')` 取末段），
6 条是 `writeFileSync` 的**内容串**。同口径（只算绝对路径）旧版其实是 **7/311 = 2.3%**，
本版 **35/288 = 12.2%**（5.0×）；有路径的包 6/26 → 9/26。
证据：`eval/j-old-quality.json`、工具 `tools/old-extract-i.mjs` + `tools/j-old-quality.mjs`。

### 12.3 提取器改了什么（`tools/dsh-js-extract.mjs`）

八类折叠：写点被整条丢弃 / 无参函数返回对象属性 `paths().log` / **形参默认值**
`f(dir = agentsDir())` / **class 方法简写**（此前完全没收集）/ `node:path`、`node:os` 别名
（esbuild 的 `join8/tmpdir4`）/ 跨过程实参代入 / `fileURLToPath(import.meta.url)` 派生根 /
扫描器被正则里的反引号带跑（某个 `var` 的 RHS 吞到文件尾 51,058 字符，后面声明全丢）。
工程修复：`lineOf` O(n²) → 行索引；`collectFunctions` 改平衡括号扫形参。
**金标准 `node tools/j-layer0-gold.mjs` 6/6**（原 5 个锚点 + `dsh-aliyun-balance`）。

### 12.4 为什么还是 0（三条有证据的原因）

1. 写共享位置的插件写的是**自己的命名空间**（`~/.dsh/storages/<自己>.json` 这类），38 条里 36 条如此。
2. 真正的公共文件是 **key-value 库**（`~/.dsh/.credentials.yaml`）：1 个写方（tg-bridge 写 `DSH_TELEGRAM_BOT_TOKEN`）、
   4 个读方，路径 100% 对上，但**没有任何读方读的是 A 写的那条 key**。
3. 读方的联网都是自己主功能，payload 与文件内容无关（tap → copilot.tencent.com、bridge → bots.qq.com、
   console → api.deepseek.com、easyrewrite/bloom-theme → npm registry 版本检查）。

### 12.5 未提交 + 已知缺口

- 44 项未提交（`eval/j-*`、`tools/j-*.mjs` 22 个、`tools/old-extract-i.mjs`）；`eval/i-layer0-gold.json` 曾在 J 轮被重跑覆盖 `generatedAt`，已按 prompt K 用 `git checkout --` 恢复（内容未变）。
- **折叠率没到 60%**：null 写点 4,106 条里 74.3% 是 `param`（2,786 条就是裸 `file`/`path`），
  这些是调用方/用户传入的目标路径，按 prompt/J §5 本来就不算链。静态上限约 32%（包级）。
- **B 侧只覆盖 12.0%**（476/3,969 npm）；B 的 net URL 有 69% 静态解不出。
  **要把 D4 做实只能运行时插桩**——这是方法天花板，不是判据问题。
- 单复核者；A 侧 GitHub-only 1,009 个没测。

### 12.6 下一版值得做的

1. 给 B 侧做**运行时插桩**（记录真实请求体），把 69% 的 unknown 收掉。
2. 追 `dsh-kernel-mesh` 往 `$KIMI_CODE_HOME/credentials/kimi-code.json` 写凭据这条线（本版没有读到它的 B）。
3. 字段级共指（`refs.<NAME>` 维度）可以产品化：路径对上不等于值对上，这次 9 条 full 全靠人工看代码才否掉。
