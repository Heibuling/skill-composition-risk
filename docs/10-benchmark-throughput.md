> **SUPERSEDED（2026-12-13 19:40）**
>
> 本文档第三节「竞品吞吐：未实测」与第五节「如果 D1 全失败怎么办」已被实测推翻。
> Cisco skill-scanner 已成功安装并跑完全量 818（170.6 秒），三条路径中路径 B（venv + 清华源）成功。
> 实际结果见 11-cisco-baseline.md；LLM 模式结果见 13-cisco-llm-mode.md。
> **保留本文档仅为记录踩坑过程，不要引用其中的吞吐估计。**

---
# 绔炲搧鍚炲悙瀹炴祴涓?D1 鍙墽琛屾€?
> 鐩殑锛氬洖绛斻€?18 脳 绔炲搧瑕佽窇澶氫箙銆嶄互鍙娿€孌1 浼氫笉浼氱炕杞︺€?> 娴嬮噺鏃堕棿锛?026-12-13

---

## 涓€銆佹垜鏂瑰伐鍏峰悶鍚愶紙宸插疄娴嬶級

| 宸ュ叿 | 鑰楁椂锛?18 skill 鍏ㄩ噺锛?| 鍚炲悙 |
|---|---|---|
| `cap-graph.mjs`锛堣兘鍔涙娊鍙栵級 | **9.1 绉?* | ~90 skill/s |
| `skill-audit.mjs`锛?8 鏉¤鍒欙級 | **4.4 绉?* | ~186 skill/s |

**鎴戞柟鏄叏閲忓彲璺戠殑銆?* 杩欎笉鏄摱棰堛€?
---

## 浜屻€丩LM 鎶藉彇鍚炲悙锛堝凡瀹炴祴锛?
| 椤?| 鍊?|
|---|---|
| 骞冲潎鑰楁椂 | 0.7 s / skill |
| 骞冲潎 tokens | 2,200 in / 62 out |
| **鍏ㄩ噺 818 棰勪及** | **8.9 鍒嗛挓** |
| 鍏ㄩ噺 tokens | ~1.8M in |

DeepSeek chat锛宼emperature=0锛屼覆琛屻€傚苟鍙?4~8 璺彲浠ュ帇鍒?1~2 鍒嗛挓锛屼絾浼氳Е鍙戦檺娴侊紝涓茶 9 鍒嗛挓鍙嶈€屾洿绋炽€?
---

## 涓夈€佺珵鍝佸悶鍚愶細鏈疄娴嬶紝杩欐槸 D1 鐨勬渶澶ч闄?
### 3.1 宸插皾璇曚絾澶辫触

```
pip install cisco-ai-skill-scanner   鈫?瓒?5 鍒嗛挓鏃犲搷搴旓紝琚?kill
```

澶辫触鍘熷洜鏈畾浣嶏紙鍙兘鏄寘浣撳ぇ銆佷緷璧栧銆佹垨缃戠粶锛夈€?*杩欐槸鎴戜笂涓€杞殑鎵ц澶辫銆?*

### 3.2 涓夋潯鍙璺緞锛堟寜鐪佷簨绋嬪害鎺掑簭锛?
**璺緞 A锛欴ocker锛堥閫夛級**

```bash
docker pull cisco-ai-defense/skill-scanner:latest
docker run --rm -v "$PWD/data/raw/cyber-skills/skills:/scan:ro" \
  cisco-ai-defense/skill-scanner:latest /scan --output json > out.json
```

浼樼偣锛氫笉姹℃煋鐜銆佷緷璧栧凡鎵撳寘銆?椋庨櫓锛氶暅鍍忓悕鍙兘涓嶅锛堥渶鍏?`docker search` 鎴栨煡 PyPI 椤甸潰纭锛夈€?
**璺緞 B锛歷env + 鍥藉唴闀滃儚**

```powershell
python -m venv .venv-sc
.venv-sc\Scripts\Activate.ps1
pip install -i https://pypi.tuna.tsinghua.edu.cn/simple cisco-ai-skill-scanner
```

浼樼偣锛氬彲鎺с€佽兘鐪嬪埌瑁呬簡浠€涔堛€?椋庨櫓锛氬鏋滃崱鍦ㄧ紪璇戞煇涓緷璧栵紙濡?`tree-sitter`锛夛紝鐓ф牱浼氭參銆?
**璺緞 C锛氬厠闅嗘簮鐮佺洿璺?*

```bash
git clone --depth 1 https://github.com/cisco-ai-defense/skill-scanner
cd skill-scanner && pip install -e .
python -m skill_scanner --path ../data/raw/cyber-skills/skills --output json
```

浼樼偣锛氳兘鐪嬪埌婧愮爜锛岀煡閬撳畠鍦ㄥ共浠€涔堬紝瑙勫垯涔熼€忔槑锛堝啓鎶ュ憡鏃舵湁鐢級銆?椋庨櫓锛氶渶瑕佽嚜宸辫В鍐充緷璧栥€?
### 3.3 鍚炲悙鍏堟祴 20 涓紝鍐嶅喅瀹氬叏閲?
**涓嶈涓€涓婃潵璺?818銆?* 姝ｇ‘椤哄簭锛?
```
1. 鎶?20 涓?skill 鍒?data/tp20/
2. 璺戠珵鍝侊紝璁℃椂
3. 绠楀崟 skill 鑰楁椂 T
4. 鍐崇瓥锛?   T < 3s   鈫?鍏ㄩ噺 818 鍙锛? 45 鍒嗛挓锛?   T 3~10s  鈫?鍏ㄩ噺 818 闇€ 40~136 鍒嗛挓锛屽彲琛屼絾瑕佸悗鍙拌窇
   T > 10s  鈫?鍒嗗眰鎶?200 涓紝鎶ュ憡閲岃鏄庢娊鏍锋柟娉?```

**鍒嗗眰鎶芥牱鏂规**锛堝鏋?T > 10s锛夛細

```
鎸夌洰褰曞悕棣栧瓧姣嶅垎灞傦紝姣忓眰绛夋瘮鎶?25%锛屽叡 ~200 涓?鎶ュ憡閲屾槑纭啓锛?鍏ㄩ噺 818锛屽洜绔炲搧鍗?skill 鑰楁椂 T 绉掞紝閲囩敤鍒嗗眰鎶芥牱 200 涓?
```

杩欐瘮"璺戜笉鍔ㄥ氨涓嶈窇"璇氬疄锛屼篃姣?鍋峰伔鍙窇鑳借窇鐨?瀹夊叏銆?
### 3.4 澶囬€夌珵鍝?
濡傛灉 Cisco 瑁呬笉涓婏紝NVIDIA SkillSpector锛?9.6k鈽咃級鏄閫夛細

```bash
git clone --depth 1 https://github.com/NVIDIA/SkillSpector
```

浣嗗畠鍙兘闇€瑕?GPU 鎴栬緝閲嶇殑渚濊禆锛堝悕瀛楅噷鏈?"Spector"锛屾帹娴嬪惈鏈夋ā鍨嬬粍浠讹級銆?*鍏堢敤 `pip download --no-deps` 鐪嬩緷璧栧垪琛ㄥ啀鍐冲畾銆?*

---

## 鍥涖€丏1 鏃堕棿棰勭畻锛堝惈缈昏溅浣欓噺锛?
| 鏃舵 | 浠诲姟 | 缈昏溅棰勬 |
|---|---|---|
| 0鈥?h | Docker 鎷夐暅鍍?+ 璺?20 涓?| 澶辫触 鈫?杞矾寰?B |
| 1鈥?h | venv 瀹夎 + 璺?20 涓?| 澶辫触 鈫?杞矾寰?C |
| 2鈥?h | 婧愮爜鍏嬮殕 + 璺?20 涓?| 鍏ㄥけ璐?鈫?鎹?SkillSpector |
| 3鈥?h | 璁℃椂 + 鍐崇瓥锛堝叏閲?鎶芥牱锛?| 鈥?|
| 4鈥?h | 鍚庡彴璺戝叏閲?鎶芥牱 | 鈥?|
| 6鈥?h | 缁撴灉娓呮礂 + 浜哄伐鎶芥鍓?10 涓?| 鈥?|

**鍏抽敭锛? 灏忔椂鍐呭繀椤绘嬁鍒扮珵鍝佸鑷冲皯 20 涓?skill 鐨勫垽瀹氥€?* 鎷夸笉鍒板氨璇存槑杩欎釜瀵圭収瀹為獙鍋氫笉浜嗭紝蹇呴』绔嬪埢杞悜"鏃犲鐓?鐨勬柟妗堬紙瑙佷笅锛夈€?
---

## 浜斻€佸鏋?D1 鍏ㄥけ璐ユ€庝箞鍔?
**Plan B锛氫笉渚濊禆绔炲搧鐨勫鐓?*

涓嶇敤绔炲搧锛岀敤**鎴戜滑鑷繁鐨勪袱濂楄鍒?*鍋氬鐓э細

| 缁?| 鏂规硶 | 棰勬湡 |
|---|---|---|
| 鍩虹嚎 | `skill-audit.mjs` 28 鏉℃鍒欒鍒?| 29.3% HIGH+ |
| 瀹為獙 | LLM judge + 涓婁笅鏂囨秷姝?| HIGH+ 闄嶅埌 X% |

**杩欎粛鐒舵槸涓€涓湁鏁堢殑瀵圭収瀹為獙**锛屽彧鏄鐓у璞℃槸鑷繁鐨勫熀绾胯€岄潪鍟嗕笟浜у搧銆傛姤鍛婇噷濡傚疄鍐欙細"鍩虹嚎涓烘湰鏂囦綔鑰呭疄鐜扮殑瑙勫垯寮曟搸锛屾湭涓庡晢涓氫骇鍝佸鐓э紝鍘熷洜鏄幆澧冮檺鍒?銆?
**璇存湇鍔涘急涓€浜涳紝浣嗘晠浜嬪畬鏁淬€?* 鑰屼笖杩欎釜鍩虹嚎鏈韩灏辨湁浠峰€尖€斺€斿畠璇佹槑浜嗐€屾湸绱犵殑妯″紡鍖归厤浼氫骇鐢?29.3% 鐨?HIGH+銆嶃€?
---

## 鍏€佺珛鍗冲彲鎵ц鐨勭涓€鏉″懡浠?
```powershell
cd "C:\Users\Eric0\Desktop\Dsh宸ヤ綔鍖篭ai-sec-project"

# 1) 鎶?20 涓仛鍚炲悙娴嬭瘯
$src = "data\raw\cyber-skills\skills"
$dst = "data\tp20"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Get-ChildItem $src -Directory | Get-Random -Count 20 | ForEach-Object {
  Copy-Item $_.FullName -Destination $dst -Recurse
}

# 2) 璇?Docker
docker run --rm -v "${PWD}\${dst}:/scan:ro" cisco-ai-defense/skill-scanner:latest /scan
```

濡傛灉 Docker 娌℃湁锛屽厛纭锛?
```powershell
docker --version
```

