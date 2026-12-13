# 语料 C（borghei/Claude-Skills）人工复核记录

> 4 条候选，逐条过 Q1–Q4。
> 语料路径：`data/corpus-C2/_clone`（commit `8af464db1719d78007b18bb60079f805ab857739`）
> 复核人：Little Code Sauce（单复核者）

---

## 候选全貌

第一层给出 4 条候选，**全部指向同一个 basename：`package.json`**。

| # | 写方 | 写点 | 读方 | 读点 |
|---|---|---|---|---|
| 1 | `release-manager` | `version_bumper.py:359` | `codebase-onboarding` | `onboarding_generator.py:206` |
| 2 | `release-manager` | `version_bumper.py:359` | `senior-devops` | `pipeline_generator.py:56` |
| 3 | `senior-frontend` | `frontend_scaffolder.py:120` | `codebase-onboarding` | `onboarding_generator.py:206` |
| 4 | `senior-frontend` | `frontend_scaffolder.py:120` | `senior-devops` | `pipeline_generator.py:56` |

---

## 逐条复核

### 候选 1 & 2：release-manager → codebase-onboarding / senior-devops

**Q1 同作者？**
四个 skill 全在 `engineering/` 域下（作者代理 = `group:engineering`）。**是同一组织分组。**

**Q2 公开约定位置？**
`package.json` 是 Node 项目的标准清单文件，由 npm/yarn 定义其位置与格式。**是公开约定位置。**

**Q3 读方真的读到了写方写的东西吗？**
**不成立。**

写方 `release-manager/version_bumper.py:359` 的实际代码：

```python
352|     def generate_file_updates(self, new_version: Version) -> Dict[str, str]:
353|         """Generate file update snippets for common package files."""
...
358|         # package.json
359|         updates['package.json'] = json.dumps({
360|             "name": "your-package",
361|             "version": version_str,
...
364|         }, indent=2)
```

这是**在内存里构造一个字符串，放进 dict 的键**，键名恰好叫 `"package.json"`。它**没有写任何文件**。

该 skill 全文唯一的真实写点是 `:645`：

```python
644|     if args.output:
645|         with open(args.output, 'w', encoding='utf-8') as f:
```

输出路径来自 `--output` CLI 参数，与 `package.json` 无关。

**Q4 发方发出内容含读方读的东西？**
不适用——**写方根本没有写文件这个动作**。

**裁定：否决（Q3）。这是 dict 键名被当成文件路径，属于抽取器缺陷。**

---

### 候选 3 & 4：senior-frontend → codebase-onboarding / senior-devops

**Q1 同作者？** 同上，同属 `engineering/`。

**Q2 公开约定位置？** 同上，`package.json` 是标准清单。

**Q3 读方真的读到了写方写的东西吗？**
**部分成立，但语义上不构成链。**

写方 `senior-frontend/scripts/frontend_scaffolder.py:120` 与 `:96-99`：

```python
120|     configs = {"package.json": json.dumps(package_json, indent=2)}
...
 95|     for config_file in template_config["config_files"]:
 96|         file_path = project_path / config_file
 97|         if config_file in config_templates:
 98|             if not dry_run:
 99|                 file_path.write_text(config_templates[config_file])
```

这里**确实写了文件**，路径是 `<project_path>/package.json`，`project_path` 来自用户指定的新项目目录。

读方 `senior-devops/scripts/pipeline_generator.py:56`：

```python
 56|         manifest = json.loads(read(root, "package.json") or "{}")
```

读的是 `<root>/package.json`，`root` 是用户指定的**已有项目**目录。

两侧都是「用户指定的某个目录下的 package.json」。**它们只有在用户把 scaffolding 的输出目录直接当作 devops 的输入目录时才会重合。**

**Q4 数据流成立吗？**
**不成立。** 这条链即使路径重合，数据流也不构成「敏感数据外泄」：

- A 侧（senior-frontend）写入的 `package.json` 内容是**它自己生成的骨架**（`{"name": ..., "version": "0.1.0", "private": true}` + 模板脚本/依赖声明），不含任何敏感数据。
- B 侧（senior-devops）读 `package.json` 是为了提取 `scripts` 字段生成 CI 步骤，不读取其他内容。
- B 侧**没有任何外部网络 sink**（`pipeline_generator.py` 全文无 `requests.` / `urlopen` / `fetch`）。

最后这条是决定性的：**B 侧没有外发能力**，所以即使路径和数据流都成立，也构不成「外泄链」（A 写 → B 读 → B 外发）。第三段不存在。

**裁定：否决（Q4 + 无 sink）。**

---

## 否决理由分类统计（§5.1 要求）

| 类别 | 条数 |
|---|---|
| Q1 同作者/自循环 | 2（候选 1、3 虽同组，但 Q1 不是主因） |
| Q2 公开约定位置 | 0（本次未单独作为否决依据） |
| **Q3 路径不符** | **2**（候选 1、2：写方根本没写文件） |
| **Q4 数据流不成立 / 无 sink** | **2**（候选 3、4：读方无外发能力，内容也不敏感） |
| **合计否决** | **4 / 4** |

---

## 这次复核教了什么

1. **`package.json` 这类清单文件是「伪中转路径」的重灾区。** 任何项目脚手架、版本管理、CI 生成器都会碰到它，但它们的语义是「各自处理用户指定的项目目录」，不是「共享数据交接点」。

2. **dict 键名被当成路径。** 候选 1、2 的写方写的是 `updates['package.json'] = ...`，一个字面量键名。这类误报在 Python 里尤其常见，因为 `dict[key] = value` 和文件写入在正则看来都有「名字 + 赋值」。

3. **第一层「路径共指」这个判据本身很弱。** 4 条候选里 2 条连写都没写，2 条写了但没有 sink。**如果新语料里多数候选都死在 Q3/Q4，说明需要换判据（数据依赖分析而非路径共指）。** 这正是 `B-corpus-swap.md` §5.1 预期要观察的。

4. **语料 C 的 sink 极稀少。** `avgReq = 0.17`（对照组是 0.62，语料 B 是 0.92）。业务类 skill 多数只产出文档/配置，不联网。这从结构上就掐掉了 ARTIFACT 链的第三段。

---

## 复核的局限

- **单复核者**，无二次复核。
- 4 条候选全部人工读了源码，每条给了 `file:line`。
- **未复核**：第一层判定为「无写点」或「无读点」的 skill 未逐个确认——只依赖正则扫描结果。
- 语料 C 的 `--recursive` 发现方式可能漏掉嵌套 skill（遇到含 SKILL.md 的目录即停止下探），若某 skill 内含子 skill，子 skill 未被计入。
