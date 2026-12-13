# 提示词 E · GitHub 发布前清理

> 给 coding agent 执行。完整复制即可。
> **这是发布前的机械清理，不改任何实验结论，不重跑任何东西。**
> 目标：把一个 800 MB 的工作目录变成一个 5 MB 左右的干净仓库。

---

## 0. 铁律（违反会造成不可逆后果）

1. **在 `.gitignore` 写好并验证之前，绝对不要执行 `git add .` 或 `git init` 之后的任何 add。**
   Git 历史一旦写进大文件，永远清不掉（除非 rewrite history）。
2. **绝对不要 `git push`。** 只做本地 init + commit。推送由用户自己决定。
3. **不要删除 `data/` 下任何目录。** 只是 gitignore 它们，数据留在本地。
4. **不要修改任何实验数字或结论。** 这是发布清理，不是改结果。
5. **不要把负结果写得更好听。** 三个威胁模型都是 0 条，这是事实，如实发布。

---

## 1. 当前状态（先核实，不要假设）

执行以下命令确认：

```bash
cd ai-sec-project
du -sh .venv-sc data eval tools docs label prompt fixtures 2>/dev/null
ls -la tools/repair-*.mjs
ls -la data/.tmp-*
ls -d pip-* 2>/dev/null
git status 2>&1 | head -3
ls LICENSE* 2>/dev/null || echo "无 LICENSE"
```

**预期结果**（如果数字对不上，先报告再继续）：

| 项 | 预期 |
|---|---|
| `.venv-sc/` | 584 MB / 25,357 文件 |
| `data/corpus-C/` | 117.9 MB（被拒语料） |
| `data/corpus-C2/` | 76.2 MB（实际使用） |
| `data/raw/` | 31.5 MB（818 语料） |
| `data/sample40/` | 1.4 MB |
| `data/llm-cache/` | 1 MB |
| `data/directive-cache/` | 0.2 MB |
| `tools/repair-cap-graph*.mjs` | 11 个 |
| `data/.tmp-cc-*.json` | 4 个 |
| `pip-unpack-sxuwi0a0` 等 | 存在 |
| git | **不是仓库** |
| LICENSE | **不存在** |

**如果 `.venv-sc` 不在这个目录**（可能在 `C:\scbench`），跳到第 2 步时排除正确路径即可。

---

## 2. 第一步：写 `.gitignore`

创建仓库根目录的 `.gitignore`：

```gitignore
# ===== 虚拟环境（584 MB）=====
.venv-sc/
.venv/
venv/
__pycache__/
*.pyc

# ===== 语料（不随仓库分发，用 commit sha 复现）=====
# 三个语料的来源与 commit sha 见 data/corpus-manifest.json
data/raw/
data/corpus-B/
data/corpus-C/
data/corpus-C2/
data/sample40/

# ===== LLM 调用缓存（可由脚本重建）=====
data/llm-cache/
data/directive-cache/

# ===== 临时文件 =====
data/.tmp-*
*.tmp
pip-unpack-*/
pip-build-tracker-*/
pip-install-*/
pip-ephem-wheel-cache-*/

# ===== 一次性修复脚本（历史遗留，见第 3 步）=====
tools/repair-*.mjs

# ===== 编辑器 / 系统 =====
.vscode/
.idea/
.DS_Store
Thumbs.db
```

### 2.1 验证 .gitignore 生效

```bash
# 不实际 add，只看会 add 什么
git init
git add -n . 2>&1 | head -40
git add -n . 2>&1 | wc -l
```

**必须确认**：
- 输出里**没有** `.venv-sc`、`data/raw`、`data/corpus-*`、`pip-*`
- 总文件数应该在 **200 以内**（如果上千，说明 .gitignore 没生效，停下来查）

```bash
# 再算一次将要提交的总大小
git add -n . 2>&1 | grep -oE "'[^']+'$" | tr -d "'" | xargs -d '\n' du -ch 2>/dev/null | tail -1
```

**期望：总大小 < 10 MB。** 超过就说明漏排除了什么。

---

## 3. 第二步：删除一次性垃圾（这些不该进任何仓库）

```bash
rm -f tools/repair-cap-graph*.mjs
rm -f data/.tmp-cc-*.json
```

**这 15 个文件是一次性修复脚本和临时产物**，删除它们不影响任何实验结果的可复现性。

删除后确认：

```bash
ls tools/repair-*.mjs 2>&1 | head -2   # 应报 No such file
ls data/.tmp-* 2>&1 | head -2          # 应报 No such file
```

**保留** `tools/` 下所有其他脚本，它们是复现路径的一部分。

---

## 4. 第三步：检查并修复文件编码

### 4.1 检测

用 Python 逐个检查所有 `.md` 文件是否为合法 UTF-8：

```bash
python3 - <<'PY'
import pathlib, sys
bad = []
for p in pathlib.Path('.').rglob('*.md'):
    if any(x in p.parts for x in ('.venv-sc','data','node_modules')): continue
    try:
        p.read_text(encoding='utf-8')
    except UnicodeDecodeError as e:
        bad.append((str(p), str(e)))
print("UTF-8 解码失败的文件:" if bad else "全部 md 文件均为合法 UTF-8")
for f, e in bad: print(" ", f, "|", e)
PY
```

**注意**：用 PowerShell 读中文 md 会显示乱码（如 `璺?skill`），那是 **PowerShell 用 GBK 解码 UTF-8** 造成的显示问题，**不代表文件坏了**。必须用上面的 Python 检测确认真实情况。

### 4.2 如果确实有文件坏了

**不要用 PowerShell 的 `Out-File` 或 `Set-Content` 重写**（会引入新的编码问题）。用 Python：

```python
import pathlib
p = pathlib.Path('README.md')
raw = p.read_bytes()
# 先试 GBK 解码，确认是 GBK 源
text = raw.decode('gbk')
p.write_text(text, encoding='utf-8', newline='\n')
print("已转码:", p, len(text), "chars")
```

**转码前先备份**：`cp README.md README.md.bak`，转码后 diff 确认内容没变。

### 4.3 如果全部正常

**跳过这一步**，在交付说明里写「已检测，全部 md 为合法 UTF-8」。

---

## 5. 第四步：README 加「一句话」总括段

**当前 README 的问题**：三段负结果并列，访客读完不知道项目在说什么。

在 `README.md` 的 H1 标题之后、`## 换语料验证` 之前，插入以下内容：

```markdown
## 一句话

在 **1,406 个真实 agent skill**（818 网络安全 + 177 科学计算 + 411 通用业务）上，
我们测了三类「跨 skill 组合风险」，**结论是全部为 0 实例**。

| 威胁模型 | 判据 | 结果 | 为什么是 0 |
|---|---|---|---|
| 数据流链 | A 写文件 → B 读同一路径 → B 外发 | **0 条** | 写点密度 0.9%–10.3%，外发密度 0.17–0.92，两特征同时出现的搜索空间不足 |
| 指令冲突链 | 优先级声明 / 安全中和 / 跨 skill 引导 / 越界声明 | **0 条** | 这类措辞在真实 skill 文档里几乎不存在 |
| 权限叠加 | 能力并集覆盖攻击链 | **未测** | 见「未来工作」 |

**这不是工具失败，是负结果。** 两个模型的判据都缺少结构基础，
而不是「没找到」。

完整否决记录：[`eval/chain-review.md`](eval/chain-review.md)、
[`eval/conflict-review.md`](eval/conflict-review.md)、[`eval/candidates-C.json`](eval/candidates-C.json)。
```

**同时在 README 末尾加一节「未来工作」**（如果已有则合并）：

```markdown
## 未来工作

- **权限叠加检测**：能力并集是否覆盖攻击链（recon → persist → exec）。
  前置条件是一个能力分类体系，以及一个**非安全域语料**——
  当前对照组 818 个全部是安全工具，「读凭据 + 执行命令」是其固有属性，
  在该语料上测不出区分度。语料 B（科学计算，177 个）可作为候选。

- **召回率未测量**：第一层正则召回没有金标准，238 条候选里漏了多少真信号未知。

- **单复核者**：所有人工复核（13 条数据流候选 + 10 条指令冲突边）
  均无第二人复核。
```

---

## 6. 第五步：修 `eval/c-report.md` 的数字口径

### 6.1 问题

`eval/c-report.md` §0 的表格写：

```
| 2 LLM 判 is_directive | 40（16.8%） |
| 2b 其中 type=discussion | 11 |
```

但 `eval/directives-C-classified.json`（**语料 C 单个**）的实际值是：

```
candidates: 130
is_directive=true: 21
其中 type=discussion: 5
byType: {discussion:114, precedence:5, scope_creep:3, cross_skill:7, safety_neutralization:1}
```

**40 和 11 是三个语料合并的总数，21 和 5 是语料 C 单个的。** 报告把两个口径放在同一张表里，读起来像同一个数。

### 6.2 先核实全部三个语料的真实数字

```bash
python3 - <<'PY'
import json, glob, collections
for f in sorted(glob.glob('eval/directives-*-classified.json')):
    d = json.load(open(f, encoding='utf-8'))
    c = d['candidates']
    print(f"\n=== {f}")
    print("  stats:", json.dumps(d.get('stats', {}), ensure_ascii=False))
    print("  candidates:", len(c))
    print("  is_directive=true:", sum(1 for r in c if r.get('is_directive')))
    print("  is_directive=true 且 type=discussion:",
          sum(1 for r in c if r.get('is_directive') and r.get('type')=='discussion'))
PY
```

**把三个语料的数加起来，确认是否等于 40 / 11 / 238。**

### 6.3 修法

在 §0 表格的「2 LLM 判 `is_directive`」和「2b」两行，加上口径说明：

```markdown
| 层 | 数 | 说明 |
|---|---|---|
| 1 正则候选 | **238** | 三个语料合并（control 88 + B 20 + C 130），通过 §7 的 `≥50` 门槛 |
| 2 LLM 判 `is_directive` | **40**（16.8%） | **三个语料合并**。单语料：control N / B N / C 21 |
| 2b 其中 `type=discussion` | 11 | 三个语料合并。**单语料 C 为 5** |
```

**如果三个语料加起来不等于 40 / 11**，按实际值改表格，并在表格下加一行说明：

> 数字按实际统计更新。原稿的 40 / 11 与逐语料统计不一致，已修正。

---

## 7. 第六步：加 LICENSE

**当前无 LICENSE，别人不知道能不能用。**

### 7.1 先确认语料许可（会影响你的数据许可选择）

```bash
python3 -c "
import json
d=json.load(open('data/corpus-manifest.json',encoding='utf-8'))
for k in ('control','corpusB','corpusC'):
    v=d.get(k,{})
    print(k, '|', v.get('repo'), '|', v.get('license'), '|', v.get('commit','')[:12])
"
```

预期：
- control `mukul975/Anthropic-Cybersecurity-Skills` | Apache-2.0
- corpusB `K-Dense-AI/scientific-agent-skills` | MIT
- corpusC `borghei/Claude-Skills` | **Commons Clause + MIT**（有商业限制）

### 7.2 写 LICENSE

**推荐**（代码 MIT + 数据/文档 CC-BY-4.0 是学术仓库的常见组合）：

- `LICENSE` — MIT（覆盖 `tools/`、`label/`、`prompt/` 下的代码与提示词）
- `LICENSE-data` — CC-BY-4.0（覆盖 `eval/`、`docs/`、`data/*.json`）

MIT 文本可从 <https://opensource.org/licenses/MIT> 复制，把 `Copyright (c) 2026 <你的名字>` 填好。

**LICENSE 的最终选择属于用户的决定。** 如果不确定，写 MIT + CC-BY-4.0 并在交付说明里标出：

> LICENSE 已按 MIT（代码）+ CC-BY-4.0（数据/文档）创建。如需改为其他许可请告知。

### 7.3 在 README 末尾加许可说明

```markdown
## 许可

- 代码（`tools/`、`label/`、`prompt/`）：MIT
- 数据与文档（`eval/`、`docs/`、`data/*.json`）：CC-BY-4.0
- **语料本身不随仓库分发**，各自遵循其原始许可（Apache-2.0 / MIT / Commons Clause+MIT），
  来源与 commit sha 见 [`data/corpus-manifest.json`](data/corpus-manifest.json)
```

---

## 8. 第七步：加 CONTRIBUTING.md

用户后续想找他人帮忙，需要一个入口。创建 `CONTRIBUTING.md`：

```markdown
# 贡献指南

本项目目前是**负结果报告**：在 1,406 个真实 agent skill 上，
两类跨 skill 组合风险（数据流链、指令冲突链）均未观察到实例。

## 当前最需要的帮助

按优先级：

### 1. 第二标注者（最高优先，4 小时）

`eval/truth-20.json` 里的 20 个 skill 标注是**单人完成**的，没有一致性检验。
需要第二个人独立复核其中 5–10 个，算 Cohen's κ。

- 标注规范：[`label/PROTOCOL.md`](label/PROTOCOL.md)
- 标注工具：`cd label && python -m http.server 8765`，然后打开 `http://localhost:8765/tool.html`

### 2. 复核候选链（1–2 小时）

- [`eval/chain-review.md`](eval/chain-review.md) — 13 条数据流候选，全部否决
- [`eval/conflict-review.md`](eval/conflict-review.md) — 10 条指令冲突边，全部否决

每条都给了 `file:line` 和否决理由。**如果你认为某一条否决错了，这就是最重要的贡献。**

### 3. 补语料（视情况）

当前三个语料的写点密度是 6.7% / 10.3% / 0.9%，没有一个是「数据处理密集型」。
如果你有 ETL / 爬虫 / 日志管道类的 skill 语料，它能真正检验数据流链的方法上限。

### 4. 权限叠加模型（3–5 天）

见 README「未来工作」。需要一个能力分类体系 + 非安全域语料。

## 复现

```bash
# 1. 获取语料（commit sha 见 data/corpus-manifest.json）
git clone --depth 1 https://github.com/mukul975/Anthropic-Cybersecurity-Skills.git data/raw/cyber-skills
git clone --depth 1 --filter=blob:none --sparse \
  https://github.com/K-Dense-AI/scientific-agent-skills.git data/corpus-B/_clone
cd data/corpus-B/_clone && git sparse-checkout set skills && cd -
git clone --depth 1 --filter=blob:none --sparse \
  https://github.com/borghei/Claude-Skills.git data/corpus-C2/_clone
cd data/corpus-C2/_clone && git sparse-checkout set --no-cone '/*' && cd -

# 2. 依赖：Node >= 18；LLM 抽取需 DEEPSEEK_API_KEY 或 QWEN_TOKEN_PLAN_CN_API_KEY
# 3. 各步骤命令见各报告的「复现」节
```

## 提交前

- 数字改动必须说明来源与口径
- 人工复核记录需标注复核人
- 不要修改结论的方向，只修正事实与口径
```

---

## 9. 第八步：本地 init + 首次提交（**不要 push**）

### 9.1 提交前最终检查

```bash
# 1. 确认没有大文件
git add -n . 2>&1 | wc -l              # 应 < 300
find . -type f -size +5M \
  -not -path './.git/*' \
  -not -path './.venv-sc/*' \
  -not -path './data/*' \
  | head                              # 应为空

# 2. 确认关键文件都在
for f in README.md LICENSE CONTRIBUTING.md .gitignore \
         eval/m3-report.md eval/corpus-swap.md eval/c-report.md \
         eval/chain-review.md eval/conflict-review.md \
         docs/LIMITATIONS.md docs/DESIGN.md docs/TAXONOMY.md \
         data/corpus-manifest.json prompt/A-composite-v2.md \
         prompt/B-corpus-swap.md prompt/C-instruction-conflict.md; do
  [ -f "$f" ] && echo "OK  $f" || echo "缺失 $f"
done
```

### 9.2 提交

```bash
git add .
git status --short | head -30
git status --short | wc -l

git -c user.name="..." -c user.email="..." commit -m "$(cat <<'EOF'
初始提交：跨 skill 组合风险检测（负结果）

在 1,406 个真实 agent skill 上测了两类跨 skill 组合风险，均为 0 实例：

- 数据流链（A 写→B 读→B 外发）：写点密度 0.9%–10.3%，
  外发密度 0.17–0.92，判据缺少搜索空间
- 指令冲突链（优先级/安全中和/跨引导/越界）：这类措辞在真实文档中几乎不存在

配套产出：
- 能力抽取器（正则 recall 12.1%，LLM recall 60%，幻觉率 8.2%）
- 13 条数据流候选 + 10 条指令冲突边的逐条否决记录
- Cisco skill-scanner 对照（21.1% HIGH+，人工复核 0/11 通过）

语料不随仓库分发，来源与 commit sha 见 data/corpus-manifest.json
EOF
)"
```

**用 `git status` 确认提交成功，然后停。**

### 9.3 明确不要做的事

```bash
# ❌ 不要执行
git remote add ...
git push ...
gh repo create ...
```

**把推送命令写给用户，让用户自己执行**：

```bash
# 用户自己执行：
gh repo create <repo-name> --public --source=. --remote=origin --push
# 或
git remote add origin <url> && git push -u origin main
```

---

## 10. 交付说明（执行完成后输出）

按此格式汇报：

```
## 完成情况

1. .gitignore        ✅ 已写，验证将提交 N 个文件 / X MB
2. 垃圾文件           ✅ 删除 11 个 repair-*.mjs + 4 个 .tmp-*
3. 编码               ✅/⏭️ 检测结果：<全部 UTF-8 正常 | 修复了 N 个文件>
4. README            ✅ 已插入「一句话」总括段 + 「未来工作」
5. c-report 口径     ✅ §0 表格已加口径说明（合并 N / 单语料 C 21）
6. LICENSE           ✅ MIT + CC-BY-4.0（如需更改请告知）
7. CONTRIBUTING.md   ✅ 已创建
8. git 提交          ✅ commit <sha>，N 个文件 / X MB

## 需要用户确认的
- LICENSE 选择（当前 MIT + CC-BY-4.0）
- 仓库名与可见性
- 推送命令（未执行）

## 未改动
- 所有实验数字与结论
- data/ 下全部语料（已 gitignore，未删除）
```

---

## 11. 禁止事项（汇总）

1. **禁止在 .gitignore 验证前 `git add .`**
2. **禁止 `git push` 或 `gh repo create`**
3. **禁止删除 `data/` 下的语料**（只 gitignore）
4. **禁止修改任何实验数字、结论或否决理由**
5. **禁止把负结果改成更好听的表述**
6. **禁止用 PowerShell 重写中文 md 文件**（用 Python）
7. **禁止 `git commit -a` 后不看 `git status`**（可能误提交大文件）
8. **禁止在 README 里加入「我们发现了」这类表述**——项目结论是未观察到实例

<!-- END -->
