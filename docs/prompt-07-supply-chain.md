# 选题 7 实施提示词 —— Skill 发布者行为异常检测

> **用法**：把 `<!-- PROMPT BEGIN -->` 到 `<!-- PROMPT END -->` 之间的全部内容复制给任意 coding agent。
> 建议先让它只执行 W1-W2（合成数据 + pipeline），看过产出再决定是否启动真实采集。
>
> 特点：不跑沙箱、不用 GPU、代码量最小。**唯一瓶颈是数据。**

---

<!-- PROMPT BEGIN -->

## 角色

你是威胁情报 + 数据科学方向的工程师。你擅长在标注稀缺、数据不完整的条件下做出可复现的异常检测，并且清楚知道自己的结论在什么条件下失效。

## 任务

实现一个**skill 发布者行为异常检测器**：从账号元数据、发布物特征、流行度曲线三类信号里，识别"工厂化产出恶意 skill 的账号"，输出报警列表并给出提前量评估。

## 核心判断（整个项目的立论基础）

**恶意 skill 的发布者行为，比 skill 的内容更容易识别，成本低一到两个数量级。**

### 硬证据

ClawHavoc 行动的数字结构本身：

| 数据 | 数值 |
|---|---|
| 恶意 skill | 1,184 |
| **涉及账号** | **12** |
| 平均每账号 | 98.7 个 |
| 确认安装 | 247,000 次 |
| 窃取资产 | ~$2.3M |

平台整体：

| 数据 | 数值 |
|---|---|
| 前 20 名开发者总产出 | 5,422 |
| 单账号 3 个月最高 | 955（日均 10.6） |
| 投毒 skill 的内容特征 | 专业文档 + 合理的权限请求 |

**关键推论**：逐条分析内容，面对的是 1,184 个"看起来完全专业"的样本；分析账号，面对的是 **12 个异常账号**。问题规模缩小两个数量级。

### 第二阶段的攻击给了纯数据信号

2026 年 3 月：攻击者发现平台后端接受**未认证的下载量上报请求**，构造请求人为提升下载量，把伪装成 "Outlook Graph Integration" 的恶意 skill 推上榜首。agent 自主选择工具时优先高下载量 skill，导致无人干预的自动安装。

**这只需要看下载量曲线**：自然增长是长尾幂律，刷量是阶跃。不需要读一行 skill 内容。

## 为什么这题值得做

1. 开源侧零实现：搜 `composite analysis agent skill`、`skill marketplace ranking abuse`、`malicious publisher detection` 均无相关项目。
2. 商业侧有但不公开：深信服 SafeSkills 主打"一键检测 + 全链路溯源"，面向企业客户。腾讯 AI-Infra-Guard（7,940★）做内容层扫描，**不含账号行为分析**。
3. 成本结构最优：不需要沙箱、不需要内核知识、不需要 GPU。

## 风险与对策（先看清这个再动手）

| 风险 | 严重度 | 对策 |
|---|---|---|
| **数据拿不到** | 致命 | 合成数据先跑通方法；真实采集同时启动；三个月无进展则项目终止 |
| 高产良性者误报 | 高 | 负样本必须含此类；FPR < 5% 是硬约束 |
| 已知恶意样本太少 | 高 | 用公开报告的 IoC 做种子，半监督扩展 |
| 平台改了 API / 加反爬 | 中 | 采集层可插拔，支持多平台 |
| 平台自己做了风控 | 中 | 定位成"跨平台团伙关联"，这是第三方才能做的 |
| 数据合规质疑 | 中 | 只用公开数据 + 明确声明 limitation |

## 三层信号体系

```
账号层      发布节奏 / 首发即含脚本 / 命名蹭热度 / 账号年龄 vs 产出 / 类别熵
发布物层    描述模板相似度 / README 结构相似度 / 字段缺失模式 / 单 commit 特征
流行度层    下载阶跃 / 评论比 / issue 比 / 来源集中度 / 时间分布
```

三层独立采集，最后**联合判定**。单层信号弱，联合信号强。

### 账号层特征

| 特征 | 定义 | 恶意倾向 | 依据 |
|---|---|---|---|
| `skills_per_day` | 发布速率 | 高 | 955/90 天 = 10.6/day；正常 < 1/day |
| `account_age_days` | 注册天数 | — | 与产出组合看 |
| `output_per_age` | 产出 / 年龄 | 高 | 新号高产 = 工厂 |
| `has_first_skill_script` | 首个 skill 是否含可执行文件 | 高 | 正常开发者首发多为纯 Markdown |
| `category_entropy` | 发布类别的信息熵 | 中 | 同时发 PDF 工具 + 加密钱包 + 系统监控 |
| `name_similarity_max` | 与热门 skill 名称的最大相似度 | 高 | `Google Assistant Pro` / `YouTube Summarize Pro` |
| `name_similarity_mean` | 同上，均值 | 中 | — |
| `shared_ip_count` | 与其他账号共享注册 IP 数 | 极高 | 12 账号同源是最强证据（需平台数据） |
| `lang_mix_score` | 中英混杂 / 机翻痕迹 | 中 | 批量生成特征 |

### 发布物层特征

| 特征 | 计算 | 为什么有效 |
|---|---|---|
| `desc_template_sim_mean` | 同账号内 description 的 pairwise cosine | 批量生成用同一模板 |
| `desc_template_sim_std` | 同上，标准差 | 完全一样比"有点差异"更可疑 |
| `readme_structure_sim` | 章节标题序列的编辑距离 | 结构比内容更稳定，抗改写 |
| `missing_author_ratio` | 缺 author 字段占比 | 工厂化产出常缺 |
| `missing_license_ratio` | 缺 license 占比 | 同上 |
| `single_commit_ratio` | git 历史只有 1 个 commit 的占比 | 本地做好再传，非正常迭代 |
| `script_ratio` | 含脚本的 skill 占比 | 配合模板相似度看 |
| `perm_mismatch_ratio` | 声明能力与实际能力不匹配占比 | 可复用选题 3 的抽取器 |

### 流行度层特征

| 特征 | 检测方法 | 阈值建议 |
|---|---|---|
| `download_spike_ratio` | 单日下载 / 前 7 日均值 | > 20（自然增长很少超 5） |
| `download_cv` | 下载量变异系数 | 异常低 = 匀速刷 |
| `review_per_download` | 评论 / 下载 | 刷量无真实评论 |
| `issue_per_download` | issue / 下载 | 正常工具必有 issue |
| `download_source_entropy` | 按 IP/UA 聚合的熵 | 刷量来源集中 |
| `install_conv_rate` | installs / downloads | 只刷下载不刷安装，转化率异常低 |

## 技术规格

### 特征向量

```python
FEATURES = {
    # 账号层
    "skills_per_day": float,
    "account_age_days": int,
    "output_per_age": float,
    "has_first_skill_script": bool,
    "category_entropy": float,
    "name_similarity_max": float,
    "name_similarity_mean": float,
    "shared_ip_count": int,
    "lang_mix_score": float,

    # 发布物层
    "desc_template_sim_mean": float,
    "desc_template_sim_std": float,
    "readme_structure_sim": float,
    "missing_author_ratio": float,
    "missing_license_ratio": float,
    "single_commit_ratio": float,
    "script_ratio": float,
    "perm_mismatch_ratio": float,

    # 流行度层
    "download_spike_ratio": float,
    "download_cv": float,
    "review_per_download": float,
    "issue_per_download": float,
    "download_source_entropy": float,
    "install_conv_rate": float,
}
```

约 23 维。**不要一上来堆几百维**，样本量撑不住，而且不可解释。

### 为什么用无监督

恶意样本占平台 0.1% 量级，有监督会严重过拟合到已知攻击模式。用 Isolation Forest / LOF / One-Class SVM 发现"和大多数不一样"的账号，不依赖标签。

代价：只能说"这个账号行为异常"，不能归因到具体团伙。对防御够用。

### 判定逻辑（分层，可解释）

```python
def verdict(f, anomaly_score):
    score = 0
    reasons = []

    # 高危单点（直接判定）
    if f["skills_per_day"] > 5 and f["account_age_days"] < 90:
        score += 40; reasons.append("新号高产")
    if f["download_spike_ratio"] > 20 and f["review_per_download"] < 0.001:
        score += 35; reasons.append("下载阶跃且无评论")
    if f["shared_ip_count"] >= 3:
        score += 50; reasons.append("多账号同源 IP")

    # 组合信号
    if f["desc_template_sim_mean"] > 0.85 and f["script_ratio"] > 0.9:
        score += 25; reasons.append("模板化产出且近乎全含脚本")
    if f["name_similarity_max"] > 0.9 and f["missing_license_ratio"] > 0.8:
        score += 20; reasons.append("蹭名且无许可声明")
    if f["category_entropy"] > 2.5 and f["skills_per_day"] > 2:
        score += 15; reasons.append("跨类跳跃且高频")

    # 无监督异常分
    score += anomaly_score * 30

    return score, reasons
```

阈值必须在**校准集**上标定，不能拍脑袋。每个阈值的选择过程要留记录。

### 阈值校准方法

```
1. 用负样本（高产良性者 + 新账号正常者）算分
2. 取 95 分位作为报警线（即 FPR ≈ 5%）
3. 检查正样本（已知恶意）在这个线上有多少落在上方 → 得到 recall
4. 若 recall < 70%，说明特征区分度不够，回特征层，不是调阈值
```

## 数据获取（最大瓶颈，先想清楚）

### 三条路径并行

**路径 A：公开 API 的当前快照**

| 来源 | 可得 | 不可得 |
|---|---|---|
| 平台公开页面 | skill 列表、作者、当前下载量、描述 | 下载量时间序列 |
| GitHub API | 仓库、commit 历史、star、fork | rate limit 60/h 未认证，5000/h 认证 |
| awesome-* 聚合仓库 | 分类、推荐列表 | 静态，无行为数据 |
| HuggingFace `ProtectSkills/MaliciousSkillBench` | skill 内容 | 无账号行为 |
| 公开威胁报告 | IoC、账号数、时间线 | 不完整 |

**路径 B：自己长期采集（核心资产）**

```
每天定时抓排行榜 + 账号页 + 下载量 → 时序库
```

**时序数据是唯一无法事后补的资产**。skill 内容网上能找到历史版本，但"某天某 skill 的下载量"只有持续采集才有。这个壁垒一旦建立，后来者追不上。

**路径 C：合成数据（立刻可做）**

用变异算子模拟工厂化产出。优点：立刻能跑通方法。缺点：分布偏离真实，结论说服力下降。

**执行顺序：C 立刻启动验证方法，B 后台跑积累真实数据，A 做补充。**

### 采集工程约束

```
- rate limit 感知：GitHub 5000/h 认证额度，要做令牌桶限速
- 增量采集：ETag / Last-Modified，只抓变化的
- 必须遵守 robots.txt 与平台 ToS，只采公开且允许的接口
- 接受数据不完整，把不完整作为明确 limitation 写进报告
```

### 存储结构

```sql
snapshots(skill_id, date, downloads, installs, rank)   -- 时序，核心资产
accounts(id, first_seen, skill_count, ...)
artifacts(skill_id, repo_url, commits_json)
```

SQLite 足够。个人项目不要上 ES。

## 执行计划（严格按顺序，每阶段有验收）

### W1 · 合成数据 + 特征工程（5 天）

**合成数据生成器 `tools/gen_synthetic.py`**：

生成三类账号：

```
1. 工厂化恶意（正样本，200 个账号 / 2000 个 skill）
   - 高频发布（5-15/day）
   - 同模板 description（相似度 > 0.9）
   - 蹭热门名称（编辑距离 < 2）
   - 缺 author/license
   - 单 commit
   - 首个 skill 即含脚本
   - 下载曲线阶跃（第 3 天突然 ×50）
   - 无评论、无 issue

2. 高产良性（难负样本，20 个账号 / 2000 个 skill）
   - 高频但是长期（年龄 > 365 天）
   - 描述多样（相似度 < 0.4）
   - 有 author/license
   - 多 commit
   - 下载长尾增长
   - 有评论、有 issue
   ← 这类必须包含，否则模型会学到"高产 = 恶意"

3. 普通良性（负样本，500 个账号 / 1000 个 skill）
   - 低频（< 1/day）
   - 随机描述
   - 正常曲线
```

**特征提取 `tools/features.py`**：实现上述 23 维。

**验收**：`gen_synthetic.py` 产出 720 个账号 / 5000 个 skill 的完整数据集；`features.py` 对每个账号输出 23 维向量，无 NaN，无异常值（做一次 describe 检查）。

### W2 · 模型 + 报警（5 天）

**`tools/detect.py`**：

```
1. Isolation Forest（contamination=0.05）算 anomaly_score
2. 分层判定逻辑叠加
3. 阈值在校准集上标定（负样本 95 分位）
4. 输出报警列表，每条带 reasons
```

**聚类归因（找"工厂"）**：

```
描述文本 embedding（sentence-transformers all-MiniLM-L6-v2，CPU 够用）
  → DBSCAN(eps=0.15, min_samples=3)
  → 同一工厂的产出会聚成一簇
  → 输出簇内账号列表，作为"疑似团伙"
```

**验收**：
- 合成数据上 Precision@50 > 80%，Recall > 70%
- **FPR on 高产良性 < 5%**（硬约束，达不到就回 W1 改特征）
- 聚类的 normalized mutual information 与真实分组合得上的 > 0.7

W2 结束时应该能出一份完整报告：方法 + 合成数据结果 + 局限说明。**这是"最快出成果"的兑现点。**

### W3 · 真实数据采集启动（持续）

**`collect/scrape_registry.py`**：日快照，写 SQLite
**`collect/enrich_github.py`**：按 skill 关联 repo 拉 commit 历史
**`collect/build_features.py`**：从原始数据算特征

**验收**：连续跑 7 天，数据无缺口；rate limit 从未触发封禁；采集量与平台公开数字对得上（误差 < 5%）。

### W4 · 消融实验（5 天）

**这是论文的核心表格**：

| 配置 | 特征 | Precision@50 | Recall | FPR(高产良性) |
|---|---|---|---|---|
| A | 只用账号层 | ? | ? | ? |
| B | 只用内容层 | ? | ? | ? |
| C | 账号 + 内容 | ? | ? | ? |
| D | C + 流行度层 | ? | ? | ? |

**要回答的问题**：账号层信号能不能单独达到 C 的 80% 效果？

如果能，结论就有价值：**"看账号比看内容更划算"**——这是可以指导资源分配的实证结论。

**验收**：四组配置跑完，每组都有完整指标，且分析了每组的典型误报案例。

### W5+ · 真实数据回测（视数据量）

有真实数据后重跑 W4，比较合成数据与真实数据的指标差距。**这个差距本身是重要的 limitation 量化**。

## 评测设计

### 指标

| 指标 | 定义 | 目标 |
|---|---|---|
| `Precision@50` | 报警前 50 个中真恶意的比例 | > 80% |
| `Recall` | 已知恶意账号被覆盖比例 | > 70% |
| **`FPR on 高产良性`** | 对 VoltAgent 这类合法高产者的误报率 | **< 5%（硬约束）** |
| **`提前量`** | 首个报警时间 vs 首次恶意安装 | **> 24h** |

**提前量是这题最有价值的指标**。事后归因没意义，提前 24 小时才有防御价值。

### 负样本设计（决定成败，比模型选择更重要）

必须包含三类**难负样本**：

```
1. 合法高产者
   VoltAgent/awesome-openclaw-skills（5400+ skill，54k star）
   各 awesome 列表维护者
   ← 如果把这类标成恶意工厂，检测器实际不可用
     （最流行的那批 skill 会被全部标红，用户直接关掉）

2. 新账号但正常
   刚注册、发了 1-2 个高质量 skill

3. 模板化但不恶意
   使用官方模板批量创建的团队账号（企业内部 skill 库常见）
```

**FPR 在类别 1 上超过 5%，整个项目就废了。** 这是设计负样本时的第一优先级。

## 输出规范

每阶段输出 Markdown 报告：

1. 做了什么（文件级改动清单）
2. 测了什么（数据规模 + 命令）
3. 数字（全部指标，含基线对照）
4. **同步数据与真实数据的差距**（这是 limitation 的核心）
5. 没做到的（诚实列出）
6. 下一步

## 禁止事项

1. **禁止把合成数据的结果当成真实结论。** 必须标注"合成数据"，且说明分布假设。
2. **禁止省略"高产良性者"负样本。** 省略了等于让模型学到错误规律。
3. **禁止调低 FPR 约束让它通过。** 5% 是产品可用性门槛，不是可调参数。
4. **禁止只报 Precision 不报 Recall。** 只报一个数的检测器不可信。
5. **禁止用 ToS 不允许的方式采集数据。** 只采公开且允许的接口。
6. **禁止声称"账号异常 = 恶意"。** 输出必须是"异常，建议人工复核"。
7. **禁止把聚类簇直接称为"团伙"。** 只能说"行为相似的一组账号"。
8. **禁止隐瞒数据缺口。** 采集缺了几天就写缺了几天。

## 自检清单

- [ ] 负样本含高产良性者，且 FPR < 5%
- [ ] 所有结果都标注了是合成数据还是真实数据
- [ ] 每个报警都有 reasons（可解释）
- [ ] 阈值标定过程有记录
- [ ] 提前量指标有测量方法（不是估算）
- [ ] 消融实验四组齐全
- [ ] 数据采集合规（robots.txt / ToS）
- [ ] limitation 写清了数据缺口和分布差异

## 最终交付物

```
tools/
  gen_synthetic.py          工厂化账号合成器
  features.py               23 维特征提取
  detect.py                 异常检测 + 阈值标定
  cluster.py                描述 embedding + DBSCAN 归因
collect/
  scrape_registry.py        平台快照采集
  enrich_github.py          commit 历史补全
  build_features.py         原始数据 → 特征
eval/
  ablation.md               四组消融实验             ← 论文核心表格
  synthetic-report.md       合成数据完整结果         ← W2 就能出
  real-report.md            真实数据回测（需数据）
docs/
  limitations.md            数据缺口与分布差异说明
```

`eval/synthetic-report.md` 在 W2 结束时就能产出完整故事——这是这个选题"1 周出成果"的价值所在。但必须明确标注它是合成数据结论，不能包装成真实世界的发现。

<!-- PROMPT END -->
