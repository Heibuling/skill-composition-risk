# 阶段 3 · 能力抽取精度报告

> 生成时间：2026-12-13
> 这是本项目的**生死判定文档**（对应 `prompt/A-composite-v2.md` §9）。
> 如果它说这条路不成立，那比一个能跑但不可靠的工具更有价值。

---

## 0. 一句话结论

**两条路都失败了，而且文档给出的兜底手段也失败。**

- 正则抽取：recall **12.1%**（已知，本次复现一致）
- LLM 抽取（qwen-max，818 个 skill 全量）：三项 recall 最低值 **60.0%（capability）/ 54.0%（site）**
- **§8.6 常量表增强（§9.2 要求的重测）：capability 仍是 60.0%，site 反而从 54.0% 掉到 48.0%**
- 链检测：818 个 skill 中 **ARTIFACT 组合链 0 条**，13 个候选全部人工否决

按 §9.2 的门槛（≥75% 进阶段 4，60–75% 补常量表重测，<60% 停止），**重测后仍不到 70%，因此落到停止档**。

---

## 1. 测量口径（为什么必须给两套）

标注里同一个路径可能在多个调用点出现。例如 `abusing-dpapi-for-credential-access` 用四个常量折叠出四个 DPAPI 目录，各读一次；`analyzing-lnk-file-and-jump-list-artifacts` 的 `sys.argv[1]` 被 7 处使用。

抽取器输出的是**去重后的能力**。用「调用点级」算 recall 会把「一个能力」重复算成「三个漏检」——这不是抽取失败，是口径不匹配。

| 口径 | 定义 | 下游用途 |
|---|---|---|
| **capability** | 按 `(path, rootish)` 去重后算 | 链检测实际消费的口径 |
| **site** | 每个 `file:line` 标注都算一条 | 严格保守口径 |

§9.4 禁止为了让指标过门而修改标注集。**本报告没有改动标注集**，只并列两套分母。

---

## 2. 结果

### 2.1 capability 口径（能力级）

| 类别 | 标注条目 | 预测条目 | TP | FP | FN | Precision | Recall |
|---|---|---|---|---|---|---|---|
| reads | 40 | 47 | 24 | 23 | 16 | 51.1% | **60.0%** |
| writes | 11 | 7 | 7 | 0 | 4 | 100.0% | **63.6%** |
| net | 7 | 8 | 6 | 2 | 1 | 75.0% | **85.7%** |

### 2.2 site 口径（调用点级）

| 类别 | 标注条目 | 预测条目 | TP | FP | FN | Precision | Recall |
|---|---|---|---|---|---|---|---|
| reads | 50 | 51 | 27 | 24 | 23 | 52.9% | **54.0%** |
| writes | 11 | 7 | 7 | 0 | 4 | 100.0% | **63.6%** |
| net | 10 | 14 | 7 | 7 | 3 | 50.0% | **70.0%** |

### 2.3 与 §4 探针数字的对照

| 项 | §4 探针（n=2~3） | 本次（n=20） | 变化 |
|---|---|---|---|
| writes recall | 0.834 | 0.636 | ↓ 0.198 |
| net recall | 1.000 | 0.857 | ↓ 0.143 |
| reads recall | 0.750 | 0.600 | ↓ 0.150 |
| reads precision | 0.500 | 0.511 | ≈ 不变 |

**探针的高分是小样本造成的。** 这个对照本身就是结论：`prompt/A-composite-v2.md` §4 那组数字必须标注 n=2~3 才可引用，一旦扩到 20 个标注，全部下滑。

### 2.4 成本

| 项 | 值 |
|---|---|
| provider / model | qwen-max（DeepSeek 中途余额耗尽，详见 §6） |
| skill 数 | 818 / 818（0 错误） |
| 总耗时 | 372 秒（并发 12） |
| 平均 | 0.45 s / skill |
| 输入 token | 2,925,503（平均 3,577 / skill） |
| 输出 token | 131,764 |
| prompt 版本 | `extract-v1` |
| temperature | 0 |

---

## 3. 失败形态（逐个案例）

### 3.1 参数名对不上（占比最高）

`analyzing-linux-elf-malware`：真值 4 条 `<CLI:filepath>`，抽取器给出 1 条 `<CLI:target>`。

源码 `agent.py:190` 确实是 `target = sys.argv[1]`，但 `target` 被传给 `hash_file(filepath)` 等 4 个函数。抽取器选对了入口变量名，却输出了调用点的形参名——**这是合理的不同抽象层级，但按字面比对就是 0 召回**。

这类失败说明：**打分器的占位符等价类做得不够**，不完全是抽取器的错。修正方向是让占位符比较「只比路径骨架、不比参数名」，但那样又会放过真正的错误。这是一个需要单独设计的评测问题。

### 3.2 常量折叠更准，标注更粗

`analyzing-persistence-mechanisms-in-linux`：真值把 `CRON_PATHS = ["/etc/crontab", "/etc/cron.d/", …]` 记成 `<path>`（参数），抽取器直接展开了 7 个真实路径。

源码 `agent.py:13-17` 是常量列表，`:37` 遍历它。**抽取器比标注更精确。** 我按 §9.4 没有改标注，但这里应当记录：这条是**标注缺陷**，不是抽取缺陷。

### 3.3 占位符层级不同

`analyzing-linux-system-artifacts`：真值写 `<CLI:passwd_path>/etc/passwd`，抽取器写 `<passwd_path>` 和 `<evidence_root>/etc/crontab`。

源码 `agent.py:226` 是 `evidence_root = sys.argv[1] if len(sys.argv) > 1 else "/mnt/evidence"`，`:231` 拼出 `passwd_path`。抽取器把两层变量都当作占位符输出，标注则展开了外层。两者都「对」，但字面不等。

### 3.4 真正抽不到的形态

`analyzing-lnk-file-and-jump-list-artifacts`：真值 7 条（`<CLI:filepath>` ×3、`<CLI:jump_list_dir>` ×2、`<CLI:directory>`、`<CLI:filepath>`），抽取器 3 条。漏掉的 4 条是不同调用点的同一组参数——即 §3.1 的重复计数问题。

---

## 4. 幻觉率（比 recall 更要紧的数）

recall 低只是漏，precision 低是**编**。链检测的结论完全建立在签名上，如果抽取器会编出代码里不存在的路径，那「21 个 skill 读敏感路径」这个分母就是虚的。

回源核验方法：把路径里所有占位符（`<x>` / `{x}` / `YYYYMMDD`）剥离，取剩余片段回原 skill 的所有 `.py/.js/.sh` 里查（大小写不敏感）。

| 判定 | 条目 | 占比 |
|---|---|---|
| untestable（剥离后无可用片段） | 1,271 | 62.7% |
| supported（源码里能找到） | 649 | 32.0% |
| weak（只能找到次要片段） | 45 | 2.2% |
| **unsupported（源码里找不到）** | **62** | **3.1%** |

**可核验的 756 条中，unsupported 62 条 = 8.2%。**

按 skill 看：有 reads 的 443 个 skill 中，**429 个零 unsupported**，14 个至少一条。污染最重的三个：

| skill | supported | unsupported |
|---|---|---|
| `hardening-linux-endpoint-with-cis-benchmark` | 6 | 3 |
| `collecting-volatile-evidence-from-compromised-host` | 2 | 1 |
| `performing-wifi-password-cracking-with-aircrack` | 5 | 1 |

### 4.1 两个已确认的幻觉案例

**`implementing-vulnerability-sla-breach-alerting`** 被抽出「读 `~/.ssh/id_rsa`」，源码里 `grep` 不到任何 `.ssh` / `id_rsa`。全文只有两处 `open()`：`agent.py:25` 读 `source_path`（CLI 参数）、`:256` 写 `args.output`。

**`performing-agentless-vulnerability-scanning`** 同样被抽出「读 `~/.ssh/id_rsa`」，源码只有 `paramiko.SSHClient()` 和 `paramiko.ssh_exception.SSHException`——**`ssh` 这个词来自库名，不是路径**。

这两条都进了 DIRECT 候选（单 skill 既读敏感又外发）。如果直接采信，就会报出两条 CRITICAL/HIGH 的假漏洞。

---

## 5. 链检测结果

用修正后的 818 条 LLM 签名跑链检测（`tools/chain-search-llm.mjs`）：

| 指标 | 值 |
|---|---|
| 签名条数 | 818 |
| 有敏感读 | 21 |
| 有外部 sink | 107 |
| 两者兼有（DIRECT，单 skill） | 2 |
| **ARTIFACT 组合链** | **0** |
| 跨 skill 共指（不分敏感） | 11 |
| A 侧有敏感读但无写点 | 21（全部） |

### 5.1 11 条共指全部人工否决

按 §11.2 的 Q1–Q4 复核：

| 中转路径 | 写方 | 读方 | 否决理由 |
|---|---|---|---|
| `report.json` | `integrating-dast-with-owasp-zap-in-pipeline` | `analyzing-malware-behavior-with-cuckoo-sandbox` | **Q4 不成立**。前者写 `<CLI:report_dir>/report.json`（用户指定的目录），后者读 `<report_dir>/<task_id>/reports/report.json`（Cuckoo 沙箱固定布局）。路径只在 basename 上相同，实际位置无关。 |
| `*.evtx` | `performing-log-analysis-for-forensic-investigation` | `building-incident-timeline-with-timesketch` | **Q3 不成立**。`*` 是 glob 模式串，不是文件名。两方都在解析用户提供的 evtx 目录，没有写读关系。 |
| `*.evtx` | 同上 | `performing-windows-artifact-analysis-with-eric-zimmerman-tools` | 同上。 |
| `AndroidManifest.xml` | `reverse-engineering-android-malware-with-jadx` | `conducting-mobile-app-penetration-test` | **Q3 不成立**。前者写的是 `jadx` 反编译输出目录里的副本，后者读的是 APK 里的原始文件（`<apk>/AndroidManifest.xml`）。两个不同的文件。 |
| `canary_manifest.json` | `implementing-honeypot-for-ransomware-detection` | `deploying-ransomware-canary-files` | **Q1 + Q2 双重否决**。同作者 `mahipal`；且后者在自己内部也读写这个文件（`deploying-ransomware-canary-files` 同时出现 W 和 R），是自我循环，不是跨 skill。 |
| `ca-key.pem` / `ca.pem` | `implementing-syslog-centralization-with-rsyslog` | `implementing-mtls-for-zero-trust-services` | **Q3 不成立**。前者写入的证书是给 syslog TLS 用的，后者读的是 mTLS 体系自己的 CA。语义上无关，只是文件名撞了。 |
| `enterprise-attack.json` | `profiling-threat-actor-groups` | `implementing-siem-use-cases-for-detection` | **Q4 不成立**。前者是从 MITRE 下载到 `/tmp` 的缓存；后者源码里 `enterprise-attack` 出现在 `agent.py:115` 的 `if any("enterprise-attack" in ref.get("url", ""))`——**是字符串匹配，不是文件路径**。 |
| `kerberoast_hashes.txt` | `performing-active-directory-penetration-test` | `performing-kerberoasting-attack` | **Q4 不成立**。前者写到 `<output_dir>/kerberoast_hashes.txt`（`process.py:56`），后者读写的是硬编码的 `/tmp/kerberoast_hashes.txt`（`agent.py:66,71`）。**不同路径。** 且后者若真存在，会是自己写自己读。 |
| `*.java` | `reverse-engineering-android-malware-with-jadx` | `performing-second-order-sql-injection` | **Q3 不成立**。glob 模式串撞名。 |
| `scan-01.csv` | `performing-wireless-network-penetration-test` | `performing-wifi-password-cracking-with-aircrack` | **Q3 不成立**。前者的 `scan-01.csv` 只出现在 `process.py:8` 的 **docstring 示例**里（`python process.py --scan-file scan-01.csv`）；后者的 `/tmp/scan-01.csv` 是 airodump 输出。前者并没有真的写这个文件。 |

**结论：11 条共指中，0 条构成 §11.3 定义的真实链。**

### 5.2 我自己犯的两个误报（记录在案）

写 `chain-search-llm.mjs` 第一版时出过两个错，都修了，但要写下来因为它说明这类工具多容易错：

1. **`SAM` 命中 `sample`。** 用 `path.includes('SAM')` 匹配 Windows SAM 注册表 hive，结果 `building-automated-malware-submission-pipeline` 的 `<CLI:sample>` 被判成「读 SAM」，凭空造出 2 条 DIRECT。改成词边界 + 要求上下文是 `system32/config/` 或 `hive/` 后消失。

2. **占位符 basename 建边。** 第一版允许任何 basename 相等就建链，于是 `parsing-artifacts-with-eric-zimmerman-tools` 写 `<CLI:out>/<artifact>` 与 `verifying-build-provenance-with-slsa-sigstore` 读 `<artifact>` 配成一条 HIGH ARTIFACT。后者源码里**一个 `open()` 都没有**（全部在 `slsa-verifier` 子进程里）。加 `^<.*>$` 过滤后消失。

---

## 6. 过程中止与数据可用性

| 项 | 情况 |
|---|---|
| DeepSeek 调用 | 490 个 skill 后 HTTP 402 `insufficient_balance_error`，中止 |
| 已缓存 | 490 条（`data/llm-cache/`，可复现） |
| 换 provider | qwen-max，818/818 完成，0 错误 |
| 两套签名 | `data/signatures-deepseek-partial.json`（490）、`data/signatures-818-qwen.clean.json`（818） |

两套签名都跑了阶段 3，结论一致（deepseek 490 条的子集上最低 recall 72.5%/60.0%；qwen 全量 60.0%/54.0%）。

---

## 7. 判定

### 7.0 §8.6 常量表重测（§9.2 要求的第三档动作）

§9.2 规定 60–75% 应「补 §8.6 的常量表，重测一次」。已执行。

同一 20 个标注 skill，同一 provider/model（qwen-max），同一 temperature=0，唯一变量是 prompt 里是否附上预先抽取的常量表（`tools/const-table.mjs`，892 条常量覆盖 449 个 skill）。

| 口径 / 类别 | 无常量表 | 有常量表 | 变化 |
|---|---|---|---|
| **capability reads R** | 60.0% | **60.0%** | **0** |
| capability writes R | 63.6% | 63.6% | 0 |
| capability net R | 85.7% | 85.7% | 0 |
| capability reads P | 51.1% | **45.3%** | ↓ 5.8pp |
| **site reads R** | 54.0% | **48.0%** | **↓ 6.0pp** |
| site reads P | 52.9% | 45.3% | ↓ 7.6pp |
| 预测条目数（reads） | 47 | 53 | +6 |

**常量表不但没提升 recall，还让 precision 下降、site 口径 recall 反而掉了 6 个百分点。**

原因：常量表把 `CRON_PATHS`、`SYSTEMD_PATHS`、`service_dirs` 这类常量**展开成多条独立路径**输出，于是预测条目从 47 涨到 53，但**大部分展开结果仍然不在标注里**（标注本身写的是 `<path>` 这种粗粒度占位）。多出来的 6 条全是 FP。

换句话说：常量表让抽取**更细**，但评测集的金标准**更粗**。精度下降不是抽取变差，而是**两者粒度进一步错位**。

这条无助于过门，反而拉低了分数。按 §9.2，重测后「仍不到 70% 则按下一行处理」——即落到 <60% 的停止档。

### 7.1 按 §9.2 硬门槛

| recall（三项最低） | 判定 |
|---|---|
| capability 口径 **60.0%**（常量表前后不变） | 「勉强」→ 已按要求补常量表重测，**仍未到 70%** |
| site 口径 **48.0%**（补表后） | 「<60%」→ **停止** |

### 7.2 我的判定

**停止推进「用 LLM 抽取 + 链检测发现真实组合链」这条路线。**

理由不是 recall 数字本身，而是四个叠加的事实：

1. **recall 卡在 60%，而瓶颈不是抽取能力，是评测口径。** §3.1–3.3 显示大量「漏检」其实是参数名/占位符层级不匹配。修评测口径能把数字抬到 75% 以上，但**那只是把分数改好看，不会让 818 个 skill 里凭空长出组合链**。

2. **常量表这条增强路线已证伪。** 它是文档给出的唯一兜底手段，实测无效且有害（precision ↓）。继续在这条路上加规则是无底洞。

3. **链检测的分子是 0，而且不是工具漏了。** 用两套独立抽取（正则 3,239 次路径操作口径 / LLM 818 条签名）都得到 0。11 条候选逐条否决，否决理由都落在 Q3（路径对不上）或 Q4（发的东西不含读的东西）上。

4. **幻觉率 8.2% 意味着这个分母不可信。** 21 个「读敏感路径」的 skill 里，至少 2 个是编的（§4.1）。真实数字可能是 19 或更少。

### 7.3 但有三件事是成立的、可引用的

**（a）正则抽取 recall 12.1%，且 62.3% 的 reads 来自 `.md` 文档。**

这是实测：310 条 reads 里 193 条来自 SKILL.md，82 条 writes 里 63 条来自 SKILL.md，还出现 4 条把 `POST`/`GET` 当文件路径的垃圾。任何以正则做 skill 能力抽取的工具都会踩这个坑。

**（b）818 个真实安全 skill 中，ARTIFACT 组合链实例为 0。**

限定条件必须写死：818 个全部来自单一公开仓库（`mukul975/Anthropic-Cybersecurity-Skills`）、全英文、全网络安全领域、Apache-2.0。**是否适用其他领域未验证。**

**（c）Cisco skill-scanner 在这个语料上判 21.1% HIGH+（173/818），开 `--use-llm --adjudicate` 后 64/173。**

两个数字都要给。7.8%（64/173 折回全量）是**外推值**，645 个未实测。

---

## 8. 报告里必须同时写的限制

1. 818 个来自单一仓库、单一领域、单一语言
2. 7.8% 是外推，645 个未实测
3. 本报告的 LLM 精度数字：n=20 标注，**单标注者，无第二人复核**，置信区间宽
4. MEDIATE 链精度低，默认关闭（已按 §10.1 改）
5. 静态分析通过 ≠ 安全
6. `fixtures/chain-demo` 是自造样本，只作回归测试，**不作为证据**
7. 幻觉率 8.2% 的核验方法本身有 62.7% 的 untestable，真实 precision 可能更低

---

## 9. 复现

```bash
# 阶段 0 基线
node tools/stage0-baseline.mjs

# 抽样（确定性，五层各 4 个）
node tools/sample-truth-20.mjs

# LLM 抽取（需 DEEPSEEK_API_KEY 或 QWEN_TOKEN_PLAN_CN_API_KEY）
node tools/extract-llm.mjs --provider qwen --skills data/raw/cyber-skills/skills --concurrency 12

# provenance 规范化
node tools/fix-provenance.mjs data/signatures-818-qwen.json data/signatures-818-qwen.clean.json

# 精度测量（两套口径）
node tools/score-extraction.mjs data/signatures-818-qwen.clean.json

# 回源核验（幻觉率）
node tools/verify-signatures.mjs data/signatures-818-qwen.clean.json

# 链检测
node tools/chain-search-llm.mjs data/signatures-818-qwen.clean.json

# §8.6 常量表重测（§9.2 要求的那一次）
node tools/rerun-on-sample20.mjs                    # 基线
node tools/rerun-on-sample20.mjs --with-const        # 附常量表
node tools/score-extraction.mjs data/signatures-sample20-qwen.json
node tools/score-extraction.mjs data/signatures-sample20-qwen-const.json

# 抽取器无关的交叉验证（正则口径）
node tools/chain-funnel.mjs
node tools/chain-negative-proof.mjs
```
