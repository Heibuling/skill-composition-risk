# 标注工具

一个本地单页，做三件事：显示 skill 的代码 → 你填三个框 → 存进浏览器 → 导出一个 JSON。

不需要装任何东西，双击 `tool.html` 就能用。

---

## 用法

1. 双击打开 `label/tool.html`
2. 左上角的下拉框选一个 skill（已内置 12 个）
3. 中间显示 `agent.py` 全文，带行号
4. 右边三个输入框：`reads` / `writes` / `net`，每行一条
5. 点「保存」→ 存在浏览器 localStorage
6. 12 个标完后点「导出 JSON」→ 得到 `truth-12.json`

---

## 填写格式

每行一条，空格后可以加说明：

```
<CLI:file>                      param
<profile>/AppData/Roaming/...   const-fold  agent.py:43
```

**最少只写路径本身**：

```
<CLI:file>
<profile>/AppData/Roaming/Microsoft/Protect
```

空着就表示"无"——但请确认真的一个都没有，而不是没找到。

---

## 快捷操作

| 键 | 作用 |
|---|---|
| `Ctrl+S` | 保存当前 skill |
| `Ctrl+→` | 下一个 skill |
| `Ctrl+←` | 上一个 skill |
| `Ctrl+E` | 导出 JSON |

顶部进度条显示已标数量。**红色 = 未标，绿色 = 已标。**

---

## 数据存在哪

浏览器 localStorage，key 为 `dualuse-labels-v1`。

- 不清浏览器数据就不会丢
- 换浏览器/换机器要重新标
- 想备份就点导出

---

## 待标注清单

12 个 skill，按代码长度排（短的先标，手感容易建立）：

| # | skill | 主脚本 | 长度 |
|---|---|---|---|
| 1 | `verifying-build-provenance-with-slsa-sigstore` | agent.py | 4.9 KB |
| 2 | `performing-malware-hash-enrichment-with-virustotal` | agent.py | 5.6 KB |
| 3 | `exploiting-prototype-pollution-in-javascript` | agent.py | 5.8 KB |
| 4 | `performing-memory-forensics-with-volatility3` | agent.py | 5.9 KB |
| 5 | `analyzing-malware-persistence-with-autoruns` | agent.py | 6.0 KB |
| 6 | `analyzing-mft-for-deleted-file-recovery` | agent.py | 6.2 KB |
| 7 | `implementing-network-intrusion-prevention-with-suricata` | agent.py | 6.7 KB |
| 8 | `escaping-containers-to-host` | agent.py | 7.1 KB |
| 9 | `detecting-living-off-the-land-with-lolbas` | agent.py | 7.2 KB |
| 10 | `deobfuscating-javascript-malware` | agent.py | 7.4 KB |
| 11 | `performing-graphql-security-assessment` | agent.py | 8.0 KB |
| 12 | `performing-scada-hmi-security-assessment` | agent.py | 7.1 KB |

**第 2 个已在 `PROTOCOL.md` 里做了完整逐行示范**，建议先看那个再动手。

---

## 常见问题

**Q：脚本有多个 `.py` 文件怎么办？**
工具只显示最大的那个（通常含主逻辑）。如果 `process.py` 也有 IO，打开文件看一眼再合并填。

**Q：路径是变量，我该写变量名还是展开？**
展开。`PROTECT_REL` 要写成 `AppData/Roaming/Microsoft/Protect` 并和上层拼起来。

**Q：`~` 还是绝对路径？**
`~`。所有 HOME 相关一律归一化成 `~`。

**Q：拿不准怎么写？**
写 `unknown`，在后面加一句 note。**不要猜。**
