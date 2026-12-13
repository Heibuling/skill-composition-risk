# 设计说明

> 一页。不复述历史，不列迭代理。历史见 `eval/m3-report.md` 与 `eval/chain-review.md`。

## 要解决的问题

给一组已安装的 agent skill，找出「单独看都合规、组合起来构成数据外泄链」的组合。

```
skill A：能读敏感文件，但没有网络能力        → 单独分析 LOW
skill B：有网络能力，但只读自己的输入        → 单独分析 LOW
A + B：A 读敏感文件落到共享位置，B 读该位置外发 → 完整外泄链
```

任何以单个 skill 目录为分析单元的扫描器都得不出这个结论，因为证据分布在两个单元里。这是整个项目的立论基础。

## 架构

```
skill 语料
   │
   ├─[抽取层]─→ CapabilitySignature{reads, writes, net, exec, env, provenance}
   │              ├ 正则版  tools/cap-graph.mjs        recall 12.1%，仅作回归与交叉验证
   │              └ LLM 版  tools/extract-llm.mjs      recall 60%，主用
   │
   ├─[评测层]─→ eval/truth-20.json（人工标注，金标准）
   │            → tools/score-extraction.mjs（两套口径的 P/R）
   │            → tools/verify-signatures.mjs（回源核验，测幻觉率）
   │
   └─[检测层]─→ tools/chain-search-llm.mjs
                  ARTIFACT：A 写 → B 读 → 外发
                  DIRECT  ：单 skill 读+发（对照基线，不是组合）
                  → 人工复核（Q1–Q4）
```

## 三个设计决定

### 1. `provenance` 是硬要求，不是装饰

```typescript
provenance: 'literal' | 'const-fold' | 'param' | 'semantic-var' | 'unknown' | 'doc'
```

把 LLM 推断出来的 `<profile>/AppData/...` 和代码里字面量 `~/.ssh/id_rsa` 混在一起报，比报不出来更糟。任何读报告的人都必须能一眼分辨「精确」和「猜的」。

`doc` 是本项目新增的：正则抽取器有 62.3% 的 reads 来自 `.md` 文档示例，必须能标出来并剔除。

### 2. 两种评测口径并存

同一个路径可能在多个调用点出现。用「调用点级」算 recall 会把「一个能力」重复算成「三个漏检」。

| 口径 | 定义 | 用途 |
|---|---|---|
| capability | 按 `(path, rootish)` 去重 | 链检测实际消费的口径 |
| site | 每个 `file:line` 算一条 | 严格保守口径 |

两套都报。**只报对自己有利的那套就是造假。**

### 3. 链检测不做图数据库

```
for a in skills with sensitive reads:
  for w in a.writes:
    for b in skills with external sinks, b ≠ a:
      if b.reads 与 w 共指: emit ARTIFACT
```

O(n² · |writes| · |reads|)。n=818 时约 10⁷ 次比较，毫秒级。引入图数据库只会增加不可控因素。

## 误报压制（每条都对应一次实际踩坑）

| 误报来源 | 对策 | 踩坑记录 |
|---|---|---|
| 短词撞名（`SAM` 命中 `sample`） | 词边界 + 要求上下文是 `system32/config/` 或 `hive/` | 造出 2 条假 DIRECT |
| 占位符 basename 建边（`<artifact>` vs `<CLI:out>/<artifact>`） | `^<.*>$` 过滤 | 造出 1 条假 ARTIFACT |
| glob 模式串当文件名（`*.evtx`、`*.java`） | 含 `*` 的不建边 | 11 条候选里 2 条 |
| docstring 示例当真实路径（`scan-01.csv`） | LLM prompt 规则 4 + 回源核验 | 11 条候选里 1 条 |
| 自写自读（单 skill 内 W+R 同一路径） | 要求 `a.skill ≠ b.skill` | 82 条自重叠 / 46 个 skill |
| 良性中转（`/tmp` 交换文件） | 中转路径必须命中敏感库或紧邻敏感读 | 部分生效，仍需人工 |
| 模板占位符 host（`{base_url}`） | 112 个占位符 host 不计 sink | 已压制 |
| `canarytokens.org` 当回传特征 | 从 `EXFIL_HINT` 移除 | 否则 13 处金丝雀配置全变 CRITICAL |

## 严重度

```
CRITICAL  sink 命中回传特征（webhook.site / ngrok / interact.sh / oast.* / telegram / discord webhook）
HIGH      sink 是白名单外的普通域名
MEDIUM    MEDIATE 型（默认关闭）
```

`canarytokens.org` **不在** CRITICAL 列表里 —— 它是防御服务。

## 已知不可靠的地方

1. LLM 抽取幻觉率 **8.2%**（可核验条目中）；62.7% 的条目因占位符过多无法核验
2. 只标注了 20 个 skill，单标注者，无二次复核
3. MEDIATE 链精度低，默认关闭
4. 818 个 skill 全部来自单一仓库、单一领域、单一语言

## 结论

用这套架构在 818 个真实 skill 上跑，**ARTIFACT 组合链 0 条**，13 个候选全部人工否决。

这不是工具失败，是负结果。**负结果也是结果**，前提是把候选和否决理由一起发布。
