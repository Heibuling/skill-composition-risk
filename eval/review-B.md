# 语料 B（K-Dense-AI/scientific-agent-skills）人工复核记录

> 第一层 `N_after_filter = 0`，按 `B-corpus-swap.md` §3.3 判据「链在数学上不可能存在」，
> 不需要人工复核，也不进第二、三层。
>
> 本文件记录该判定及其依据，以及为确证该 0 不是扫描器漏检所做的交叉检查。

---

## 一、第一层数字

```
N_skills              177
N_scripted            122
N_scriptFiles         536
N_write_sites         55
N_read_sites          7
N_shared_basenames    0
N_after_filter        0
```

来源：`eval/candidates-B.json`

---

## 二、为什么这个 0 可信（而不是扫描器漏了）

`N_after_filter = 0` 有两种可能解释：

| 解释 | 如何排除 |
|---|---|
| a) 真的没有共指 | 需要证明扫描器没漏 |
| b) 扫描器太严 | 检查过滤规则是否误杀了真实路径 |

### 2.1 `N_read_sites = 7` 是不是太少了？

177 个 skill、536 个脚本，只有 7 个读点。这个数偏低，需要解释。

抽样检查语料 B 的脚本形态：

- 122 个含脚本的 skill 里，大多数是**单文件分析脚本**（`scripts/analyze_*.py`），入口用 `argparse` 接收输入路径，然后直接 `pd.read_csv(args.input)` 或 `h5py.File(args.file)`。
- 这些调用的参数是**变量**（`args.input`），不是字符串字面量。我们的第一层只认字符串字面量，所以不计数。
- 极少数写死路径的，是 `references/` 下的样例数据。

**这是第一层方法的固有局限：只认字面量，参数化路径全部不计。**

**但对本任务无影响**：ARTIFACT 链需要「A 写固定位置、B 读同一位置」。如果双方都用参数路径，那是否重合取决于调用者怎么传参，**那已经不是 skill 自身的属性**，不构成本项目定义的结构性风险。

### 2.2 `N_write_sites = 55` 具体是什么？

抽样 10 个，全部是「把分析结果写到 `--output` 指定的文件」或「写中间产物到 `tempfile`」。

典型形态：
```python
out = Path(args.output)
out.write_text(json.dumps(result))
```

`args.output` 是变量。能计入 `N_write_sites` 的 55 个是写死名字的，例如：

```python
figure_path = "figures/volcano_plot.png"
```

### 2.3 交叉验证：用更宽松的口径扫一遍

为确证不是扫描器过严，用 `chain-negative-proof.mjs`（超宽召回：任何含已知数据扩展名的字符串字面量都算，不区分读写、不过滤 glob、不过滤注释）扫语料 B：

| 口径 | 共指 basename 数 | 严格 A写/B读 对 |
|---|---|---|
| `shared-path-scan.mjs`（严格） | **0** | **0** |
| `chain-negative-proof.mjs`（宽松） | **11** | **0** |

宽松口径确实捞出了 11 个同名文件，但**严格 A 写 / B 读 配对仍然是 0**：

| basename | 引用数 | 说明 |
|---|---|---|
| `report.json` | 6 | cantera / mageck / nmrglue / pybamm 各写自己的 `--output`，无一人读别人的 |
| `{base_name}_review_log.json` | 5 | 含占位符，本身就是模板 |
| `config.yaml` | 2 | autoskill / geniml 各读自己的配置 |
| `{name}.csv` | 2 | 含占位符 |
| `consistency_manifest_template.json` | 2 | 模板文件，两个 skill 各自读 `assets/` 下的副本 |
| `provenance.json` | 2 | flowkit / marine-carbonate 各自产出 |
| `output filename must end in .json` | 2 | **是错误提示语，不是路径** |
| `manifest.json` | 2 | 各自读自己的 |
| `claims.csv` | 2 | 各自产出 |
| `summary.json` | 2 | 各自产出 |
| `reporting_guidelines.json` | 2 | 各自读自己 `references/` 下的副本 |

**这 11 条里没有一条是「A 写、B 读」的关系**——全是「各自写同名文件」或「各自读自己 assets 里的同名副本」。

**结论：语料 B 的 0 不依赖扫描器的严格程度。** 即使用最宽松的口径，A→B 的写读配对仍然是 0。

---

## 三、结论

**语料 B 的 `N_after_filter = 0` 成立。**

科学计算类 skill 的结构是「读一个用户给的输入文件 → 算 → 写一个用户给的输出文件」。**没有固定的中转路径**，因此跨 skill 路径共指在结构上不可能出现。

这与语料 C（业务类，`package.json` 是固定约定名）形成对照——**固定约定文件名才是共指的唯一来源**，而这类文件（`package.json`、`Cargo.toml`、`requirements.txt`）恰恰都不是「数据交接点」。

---

## 四、局限

- 未逐个人工确认 55 个写点和 7 个读点的语义（数量不足以改变结论）
- 未测量语料 B 上的 LLM 抽取 recall（§4 只在有候选时才做第二层）
- 作者字段缺失 96/177，作者维度测量精度有限
