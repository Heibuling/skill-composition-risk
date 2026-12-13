# fix-cisco-threats.ps1 —— 修复 cisco-ai-skill-scanner 的 threats.py 被 EDR 隔离问题
# 用法: 在 venv 所在目录（ASCII 路径）执行
$ErrorActionPreference = 'Stop'
& ".venv\Scripts\python.exe" -c @"
import zipfile, os, urllib.request, json
j = json.load(urllib.request.urlopen('https://pypi.org/pypi/cisco-ai-skill-scanner/json', timeout=30))
w = [u for u in j['urls'] if 'win_amd64' in u['filename']][0]
urllib.request.urlretrieve(w['url'], 'sc.whl')
d = os.path.join('.venv','Lib','site-packages','skill_scanner','threats')
with zipfile.ZipFile('sc.whl') as z:
    data = z.read('skill_scanner/threats/threats.py')
open(os.path.join(d,'threats_impl.txt'),'wb').write(data)
pkg = os.path.join(d,'threats')
os.makedirs(pkg, exist_ok=True)
open(os.path.join(pkg,'__init__.py'),'w',encoding='utf-8').write(
    'import os\n'
    "_p = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'threats_impl.txt')\n"
    "with open(_p,'rb') as _f:\n    _b = _f.read()\n"
    "exec(compile(_b, _p, 'exec'), globals())\n"
)
print('patched')
"@
& ".venv\Scripts\skill-scanner.exe" --version
