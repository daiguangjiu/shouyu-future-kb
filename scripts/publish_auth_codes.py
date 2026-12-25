#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把网页后台导出的 auth_codes.json 发布到 GitHub Pages（全端生效）。

用法：
  python3 scripts/publish_auth_codes.py ~/Downloads/auth_codes.json
  python3 scripts/publish_auth_codes.py /path/to/auth_codes.json --no-push   # 只写本地不推送

安全约束：
  - 只接受网页后台「导出线上码库」生成的文件（只含哈希 h 与规则），拒绝包含明文 code / note 字段的文件，
    防止误把含客户微信备注和明文授权码的后台备份文件公开上传。
"""
import json
import os
import re
import subprocess
import sys
import time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
WS_CAND = os.path.dirname(SCRIPT_DIR)
WS = WS_CAND if os.path.basename(SCRIPT_DIR) == 'work' else (
    WS_CAND if os.path.isdir(os.path.join(WS_CAND, 'work')) else None
)
if WS:
    OUT = os.path.join(WS, 'output', '授渔未来')
else:
    OUT = WS_CAND
if not os.path.isfile(os.path.join(OUT, 'index.html')):
    raise SystemExit('找不到网站目录（index.html），请确认脚本位于仓库的 scripts/ 目录内。')

HEX64 = re.compile(r'^[0-9a-f]{64}$')


def validate_pack(j):
    if not isinstance(j, dict):
        raise SystemExit('文件内容不是 JSON 对象。')
    if 'codes' in j or any(isinstance(x, dict) and ('code' in x or 'note' in x) for x in j.get('items', [])):
        raise SystemExit('安全检查拦截：该文件包含明文授权码或客户备注（像是后台备份文件）。\n'
                         '请回到网页后台点击「导出线上码库」下载 auth_codes.json 后再运行本脚本。')
    items = j.get('items')
    if not isinstance(items, list):
        raise SystemExit('缺少 items 数组，请确认使用的是「导出线上码库」下载的 auth_codes.json。')
    clean_items = []
    for it in items:
        if not isinstance(it, dict) or not HEX64.match(str(it.get('h', ''))):
            raise SystemExit('items 中存在非法的哈希值 h。')
        clean_items.append({
            'h': it['h'],
            'n': str(it.get('n') or '会员授权')[:24],
            'm': max(0, int(it.get('m') or 0)),
            'd': max(0, int(it.get('d') or 0)),
            'u': int(it['u']) if it.get('u') else None,
            'a': it.get('a') is not False,
        })
    revoked = [x for x in j.get('revoked', []) if HEX64.match(str(x))]
    return {
        'version': 1,
        'updatedAt': int(time.time() * 1000),
        'legacyEnabled': j.get('legacyEnabled') is not False,
        'items': clean_items,
        'revoked': revoked,
    }


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    no_push = '--no-push' in sys.argv
    if not args:
        raise SystemExit(__doc__)
    src = os.path.expanduser(args[0])
    if not os.path.isfile(src):
        raise SystemExit('找不到文件：' + src)
    with open(src, encoding='utf-8') as f:
        pack = validate_pack(json.load(f))

    text = json.dumps(pack, ensure_ascii=False, indent=2)
    dst = os.path.join(OUT, 'auth_codes.json')
    tmp = dst + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write(text + '\n')
    os.replace(tmp, dst)
    print(f'已写入 {dst}（有效规则 {len(pack["items"])} 条，作废 {len(pack["revoked"])} 个）')

    # 同步内联到 index.html（离线 file:// 直接打开时也使用最新码库）
    idx = os.path.join(OUT, 'index.html')
    with open(idx, encoding='utf-8') as f:
        html = f.read()
    inline = 'const INLINE_AUTH_CODES = ' + json.dumps(pack, ensure_ascii=False, separators=(',', ':')) + ';'
    html2, n = re.subn(r'const INLINE_AUTH_CODES = \{[^\n]*?\};', lambda _m: inline, html, count=1)
    if n == 1 and html2 != html:
        with open(idx, 'w', encoding='utf-8') as f:
            f.write(html2)
        print('已同步内联码库到 index.html')

    if WS:
        wpath = os.path.join(WS, 'work', 'auth_codes.json')
        with open(wpath, 'w', encoding='utf-8') as f:
            f.write(text + '\n')
        print('已同步工作区', wpath)

    if no_push:
        print('--no-push：未执行 git 提交与推送。')
        return

    env = dict(os.environ, GIT_SSH_COMMAND='ssh -o ConnectTimeout=15')
    subprocess.run(['git', '-C', OUT, 'add', 'auth_codes.json', 'index.html'], check=True, env=env)
    subprocess.run(['git', '-C', OUT, 'commit', '-m', f'chore: 更新线上授权码库 ({time.strftime("%Y-%m-%d %H:%M")})'], env=env)
    subprocess.run(['git', '-C', OUT, 'push',
                    'ssh://git@ssh.github.com:443/daiguangjiu/shouyu-future-kb.git', 'main:main'],
                   check=True, env=env)
    print('已推送到 GitHub！约 1 分钟后全站生效。')


if __name__ == '__main__':
    main()
