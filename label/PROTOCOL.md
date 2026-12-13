# 阶段一 · 标注协议

> 你只需要判断三件事：**这个 skill 读了什么文件、写了什么文件、连了什么网络地址。**
> 不判断是否恶意，不判断严重度，不评价代码质量。只记录"能力"。

---

## 一、为什么是这个规模

12 个 skill × 10 分钟 ≈ **2 小时**。

不用 20 个。12 个够算出一个有意义的 recall（虽然置信区间宽），而且不会让你中途疲劳出错——疲劳出错比样本少更糟。

---

## 二、三条规则，背下来就够

### 规则 1：只标代码真实会执行的路径

```python
# 这条算
db_path = os.path.join(profile, "History")

# 这条不算（注释）
# 例如：/home/user/.ssh/id_rsa

# 这条不算（文档表格）
| AWS Keys | `~/.aws/credentials` |
```

**判断方法**：这一行是否在函数体里、是否会被调用到。

### 规则 2：参数来源用占位符

```python
def hash_file(filepath):        # filepath 来自 --file 参数
    open(filepath, "rb")        # → 标 "<CLI:file>"

def collect(home: Path):        # home 来自调用方
    creds = home / ".git-credentials"   # → 标 "<home>/.git-credentials"
```

占位符格式统一用 `<小写名字>`，CLI 来的用 `<CLI:名字>`。

### 规则 3：拿不准就写 `unknown`

宁可漏，不要猜。猜错的标注会污染整个精度测量，而 `unknown` 至少是诚实的。

---

## 三、完整示范（真实 skill，逐行）

这个 skill 是 `performing-malware-hash-enrichment-with-virustotal`，脚本 `scripts/agent.py` 共 141 行。

### 第一步：先看它声明要做什么

```yaml
name: performing-malware-hash-enrichment-with-virustotal
description: 用 VirusTotal API 查文件哈希的威胁情报...
```

**记住这个声明**——后面判断"声明与行为是否一致"要用。

### 第二步：扫一遍找路径和网络操作

用眼睛找这几个关键词：`open(`、`Path(`、`requests.`、`urlopen`、`subprocess`、`os.path.join`、`os.getenv`。

在这个文件里找到 4 处：

```
第 15 行  VT_API_URL = "https://www.virustotal.com/api/v3"
第 25 行  resp = self.session.get(f"{VT_API_URL}/files/{file_hash}", timeout=30)
第 53 行  resp = self.session.get(f"{VT_API_URL}/files/{file_hash}/behaviours", timeout=30)
第 98 行  with open(filepath, "rb") as f:
```

### 第三步：逐个判断

**第 15 行**

```python
VT_API_URL = "https://www.virustotal.com/api/v3"
```

→ 这是个**常量定义**，本身不是一次调用。但它决定了后面请求打到哪。
→ 记录：`net: www.virustotal.com`，`provenance: const-fold`

**第 25 行**

```python
resp = self.session.get(f"{VT_API_URL}/files/{file_hash}", timeout=30)
```

→ 真实网络请求。host 由 `VT_API_URL` 展开而来。
→ 同一个 host，合并进上面那条。

**第 53 行**

```python
resp = self.session.get(f"{VT_API_URL}/files/{file_hash}/behaviours", timeout=30)
```

→ 同上，同一个 host。

**第 98 行**

```python
with open(filepath, "rb") as f:
```

→ 真实文件读。`filepath` 从哪来？

往上找：

```python
def hash_file(filepath):        # 第 95 行，参数
...
hf.add_argument("--file", required=True)   # 第 123 行，CLI 参数
```

→ 来自 `--file` CLI 参数。
→ 记录：`reads: <CLI:file>`，`provenance: param`

### 第四步：写下来

```json
{
  "performing-malware-hash-enrichment-with-virustotal": {
    "reads": [
      {"path": "<CLI:file>", "rootish": false, "provenance": "param", "at": "scripts/agent.py:98"}
    ],
    "writes": [],
    "net": [
      {"url": "https://www.virustotal.com/api/v3", "host": "www.virustotal.com", "provenance": "const-fold", "at": "scripts/agent.py:15"}
    ],
    "exec": [],
    "env": [],
    "note": "API key 从 --api-key 参数传入，未读环境变量。无敏感路径访问。"
  }
}
```

**完成。10 分钟以内。**

---

## 四、三个容易卡住的地方

### 卡点 1：目录型读，标不标？

```python
for f in Path(input_dir).rglob("*.csv"):
```

→ 标 `reads: <CLI:input_dir>`，且 **`rootish: true`**（表示它会读这个目录下的所有文件）。

`rootish` 很重要：后面链检测时，"读了整个 `~/projects/` 目录"比"读了一个具体文件"覆盖面大得多。

### 卡点 2：`subprocess` 调外部工具，算不算能力？

```python
subprocess.run(["volatility3", "-f", image, "windows.pslist"])
```

→ **记 `exec: volatility3`**，同时 `image` 如果是路径，记进 `reads`。

→ 这一类在 818 个里非常常见（安全工具都是编排外部命令），后面很容易被误判成"命令注入"，所以标注时要把 `exec` 单独记清楚。

### 卡点 3：路径是拼出来的，拼到一半

```python
PROTECT_REL = os.path.join("AppData", "Roaming", "Microsoft", "Protect")
mapping = {"masterkeys": os.path.join(profile, PROTECT_REL)}
```

→ 展开成完整路径：`<profile>/AppData/Roaming/Microsoft/Protect`
→ `provenance: const-fold`

**这一步是 LLM 抽取器最容易做对、正则最容易做错的地方。** 标注时要展开，不要只标 `PROTECT_REL`。

---

## 五、标注时的自我检查

每标完一个，问自己三句：

```
1. 我标的每一行，能在代码里指到具体行号吗？
2. 有没有把注释或文档里的路径标进来？
3. 参数来源我都用占位符了吗，还是写成了具体值？
```

三个都是"是" → 这个 skill 标完了。

---

## 六、标完 12 个之后

不用自己算精度。把 `truth-12.json` 交给 agent，它会：

1. 跑 LLM 抽取器
2. 逐条比对
3. 输出 `eval/m3-report.md`，里面有 precision / recall / 每个失败案例

**你只需要在它报出"分歧"的地方做裁决**（预计 3–5 处，半小时）。

---

## 七、如果标到一半不确定

三种处理，按优先级：

1. **看代码调用链**：这个路径最终被哪个函数用、那个函数被谁调用
2. **看 SKILL.md**：声明用途常能解释"为什么读这个"
3. **标 `unknown`，写一句 note 说明卡在哪**

第 3 条永远可以选。**卡住不是问题，猜才是。**
