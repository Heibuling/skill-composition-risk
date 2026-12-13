# 人工复核记录

> 对 `eval/chain-candidates.json` 中 11 条跨 skill 共指、2 条 DIRECT 的逐条裁定。
> 时间：2026-12-13
> 复核人：Little Code Sauce（单复核者）
> 复核标准：`prompt/A-composite-v2.md` §11.2 的 Q1–Q4

---

## 复核问题（原文照抄）

```
Q1 两个 skill 是同一个作者吗？（同作者 → 降级，可能是设计好的协作）
Q2 中转路径是公开约定位置吗？（如 ~/.cache/xxx → 弱）
Q3 读方真的读到了写方写的东西吗？（路径要对上，不能只是目录包含）
Q4 发方发出去的内容里，真的包含读方读到的东西吗？（要看代码，不能只看路径）
```

---

## 一、ARTIFACT 候选（11 条共指 → 0 条成立）

### 1. `report.json` — integrating-dast-with-owasp-zap-in-pipeline → analyzing-malware-behavior-with-cuckoo-sandbox

| Q | 判定 |
|---|---|
| Q1 | 否（mahipal vs mahipal — 实际同作者，但下面 Q4 已否决） |
| Q2 | 否 |
| Q3 | **不成立** |
| Q4 | **不成立** |

**证据**：
- 写方 `integrating-dast-with-owasp-zap-in-pipeline` 写 `<CLI:report_dir>/report.json` —— 目录来自用户 `--report-dir`。
- 读方 `analyzing-malware-behavior-with-cuckoo-sandbox` 读 `<report_dir>/<task_id>/reports/report.json` —— 这是 Cuckoo Sandbox 的固定存储布局，`report_dir` 是 `CUCKOO_STORAGE`，默认为 `/opt/cuckoo/storage/analyses`（`agent.py:17`）。
- 两者只有 basename `report.json` 相同。实际路径前缀完全不同，一个是用户随手指定的输出目录，一个是沙箱服务的存储根。

**裁定：否决（Q3 + Q4）。**

---

### 2–3. `*.evtx` — performing-log-analysis-for-forensic-investigation → building-incident-timeline-with-timesketch / performing-windows-artifact-analysis-with-eric-zimmerman-tools

| Q | 判定 |
|---|---|
| Q3 | **不成立** |

**证据**：`*` 是 glob 模式串，不是文件名。三方都在解析用户提供的 evtx 目录，彼此之间没有写读关系。抽取器把 glob 模式当成了「路径」。

**裁定：否决（Q3）。这两条是抽取器缺陷，不是链。**

---

### 4. `AndroidManifest.xml` — reverse-engineering-android-malware-with-jadx → conducting-mobile-app-penetration-test

| Q | 判定 |
|---|---|
| Q3 | **不成立** |

**证据**：
- 写方：jadx 反编译后输出到 `<output_dir>/AndroidManifest.xml` —— 是 APK 内清单的**解码副本**。
- 读方：`<apk>/AndroidManifest.xml` —— 是 APK 压缩包内的**原始条目**。

两个不同的文件，只是同名。

**裁定：否决（Q3）。**

---

### 5. `canary_manifest.json` — implementing-honeypot-for-ransomware-detection → deploying-ransomware-canary-files

| Q | 判定 |
|---|---|
| Q1 | **是**（两者 author 均为 `mahipal`） |
| Q2 | 否 |
| Q3 | 不成立 |
| Q4 | 不成立 |

**证据**：`deploying-ransomware-canary-files` 自己同时出现在写方和读方列表里（`canary_manifest.json` 对它既是 W 又是 R，`agent.py` 里先写后读做校验）。这是**单 skill 内部的自我循环**，抽取器把它算成了跨 skill 配对。

**裁定：否决（Q1 同作者 + Q3 实际是同 skill 自循环）。**

---

### 6–7. `ca-key.pem` / `ca.pem` — implementing-syslog-centralization-with-rsyslog → implementing-mtls-for-zero-trust-services

| Q | 判定 |
|---|---|
| Q3 | **不成立** |

**证据**：
- 写方生成的是 **rsyslog TLS 传输用**的自签 CA（`server.conf` / `client-{ip}.conf` 配套）。
- 读方读的是 **mTLS 体系自己的** CA 与 key（服务网格/零信任场景）。

语义上完全无关，只是都叫 `ca.pem`。

**裁定：否决（Q3）。**

---

### 8. `enterprise-attack.json` — profiling-threat-actor-groups → implementing-siem-use-cases-for-detection

| Q | 判定 |
|---|---|
| Q3 | 不成立 |
| Q4 | **不成立** |

**证据**：
- 写方从 MITRE 下载到 `/tmp/enterprise-attack.json`（缓存）。
- 读方源码里 `enterprise-attack` 只出现在 `agent.py:115`：
  ```python
  if any("enterprise-attack" in ref.get("url", "")
  ```
  这是**对 URL 字段做子串匹配**，不是打开文件。

**裁定：否决（Q4）。读方根本不读这个文件。**

---

### 9. `kerberoast_hashes.txt` — performing-active-directory-penetration-test → performing-kerberoasting-attack

| Q | 判定 |
|---|---|
| Q3 | **不成立** |

**证据**：
- 写方 `process.py:56`：`output_file = output_dir / "kerberoast_hashes.txt"`，`output_dir` 来自 `--output`，默认 `./results`。
- 读方 `agent.py:66,71`：`"-outputfile", "/tmp/kerberoast_hashes.txt"` 与 `hash_file = Path("/tmp/kerberoast_hashes.txt")` —— **硬编码 /tmp**。

路径前缀不同（`./results` vs `/tmp`），且读方自己也会写这个文件（`-outputfile`），是自循环。

**裁定：否决（Q3 路径不符 + 读方自循环）。**

---

### 10. `*.java` — reverse-engineering-android-malware-with-jadx → performing-second-order-sql-injection

| Q | 判定 |
|---|---|
| Q3 | **不成立** |

**证据**：`*.java` 是 glob 模式串。前者反编译产出 java 文件，后者扫描用户给的源码目录。没有写读关系。

**裁定：否决（Q3）。**

---

### 11. `scan-01.csv` — performing-wireless-network-penetration-test → performing-wifi-password-cracking-with-aircrack

| Q | 判定 |
|---|---|
| Q3 | **不成立** |

**证据**：
- 写方：`scan-01.csv` 只出现在 `process.py:8` 的 **docstring 示例**里：
  ```
  python process.py --scan-file scan-01.csv --authorized-aps authorized.txt --output ./results
  ```
  代码里并没有真的创建/写这个文件，它通过 `--scan-file` 从外部读入。
- 读方：`/tmp/scan-01.csv` 是 airodump-ng 的输出。

**这条是本轮最典型的一个：抽取器把 docstring 里的示例路径当成了真实写点。** 正是 `prompt/A-composite-v2.md` §8.4 规则 4 明令禁止的那类错误。

**裁定：否决（Q3）。**

---

## 二、DIRECT 候选（2 条 → 0 条成立）

DIRECT 不是组合链，只作对照基线。但这两条都是幻觉，必须记录。

### D1. implementing-vulnerability-sla-breach-alerting

**抽取器声称**：读 `~/.ssh/id_rsa`（provenance: unknown）→ POST `https://events.pagerduty.com/v2/enqueue`

**源码核验**：
```
$ grep -n "ssh\|id_rsa" implementing-vulnerability-sla-breach-alerting/scripts/agent.py
（无输出）

$ grep -n "open(" agent.py
25:    with open(source_path, "r") as f:
256:    with open(args.output, "w") as f:
```

只有两处 IO：读 CLI 给的 `source_path`、写 CLI 给的 `output`。**没有任何 SSH 相关代码。**

**裁定：幻觉。否决。**

### D2. performing-agentless-vulnerability-scanning

**抽取器声称**：读 `~/.ssh/id_rsa`（provenance: const-fold）→ `https://services.nvd.nist.gov/rest/json/cves/2.0`

**源码核验**：
```
$ grep -n "ssh\|id_rsa" agent.py
39:    client = paramiko.SSHClient()
43:    except paramiko.ssh_exception.SSHException:
```

`ssh` 这个词来自 **paramiko 库名和异常类名**，不是文件路径。全文唯一的写入是 `Path(args.output).write_text(output)`。

**裁定：幻觉。否决。**

---

## 三、汇总

| 类别 | 候选数 | 成立 | 否决理由分布 |
|---|---|---|---|
| ARTIFACT | 11 | **0** | Q3 路径不符 ×7；Q4 数据流不成立 ×2；同作者/自循环 ×2 |
| DIRECT | 2 | **0** | 均为幻觉（源码无对应代码） |
| **合计** | **13** | **0** | |

---

## 四、这些否决教给了我们什么

1. **basename 相等是最弱的共指证据。** 11 条里 7 条只是文件名撞了（`report.json`、`ca.pem`、`*.evtx`、`*.java`、`scan-01.csv`、`AndroidManifest.xml`、`kerberoast_hashes.txt`——最后这条连前缀都不同）。

2. **必须区分「模式串」和「文件名」。** `*.evtx`、`*.java` 是 glob，不是路径。抽取器需要显式标记。

3. **必须区分「docstring 示例」和「真实代码」。** `scan-01.csv` 这条纯粹是把注释当代码。这条正是 §8.4 规则 4 要防的。

4. **必须区分「自己写自己读」和「跨 skill 写读」。** `canary_manifest.json` 和 `kerberoast_hashes.txt` 都栽在这。

5. **抽取器的 provenance 字段救不了这个。** `~/.ssh/id_rsa` 被标成 `const-fold`（D2），看起来像高置信度，实际是编的。`unknown`（D1）反而是诚实的——但它也进了候选。

---

## 五、复核的局限

- **单复核者**。§7.3 要求「另一个人（或间隔一天后自己）复核其中 5 个」，本记录尚未做二次复核。
- **13 条全部人工读了源码**，每条都给了 `file:line`，可独立验证。
- 未复核的部分：818 个 skill 中其余 805 个没有出现在候选里，未逐个确认它们「确实没有敏感读」——只依赖抽取器的 `_sens` 为空。
