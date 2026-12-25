#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""授渔未来 · 每周更新构建与发布流水线（V2：官方规则 + 全网最新动态驱动）

不再做的事情：
  - 不再联网抓取上游运营手册 MANUAL_URL（xianyu-ops-manual），也不重跑 parse_manual.py；
  - 不再抓取上游学堂旧 CMS（work/scrape.py 的 xygj.pro 接口）；
  - 不对旧手册外链图重新做全量镜像（本地 assets/img 已齐，内容修正层会清理死图）。

底座说明：
  work/manual.json、work/data.json 仅作为既有 90 篇已入库文章的「静态历史底座缓存」离线读取，
  每周新增与修订来自：
    1) work/official_watch.py —— 官方规则中心 29 项规则 + 官方协议 + 超强擦亮官网的快照 diff；
    2) 每周智能体 WebSearch/WebFetch 核查官方公告与全网最新运营动态后，写入持久累积文件
       work/weekly_updates.json（new_items 新增文章 / patches 给既有条目打补丁）；
    3) work/content_corrections.py —— 术语与准确性防回退规则层。

运行方式：
  python3 work/refresh.py --list-sections   查看现有 9 大模块及 37 个板块名称（写 weekly_updates 时对照）
  python3 work/refresh.py --build-only      离线融合+重建+构建+回写基线，不 git 提交推送（供构建后 Playwright 自检）
  python3 work/refresh.py --publish         不重新构建，直接提交 output/授渔未来 已有产物并推送 + 线上 SHA-256 校验
  python3 work/refresh.py                   一条龙：离线构建 + 提交推送 + 线上 SHA-256 校验

环境变量：
  KB_CHANGE_NOTE：本次更新说明（写入更新日志 note 与 git 提交信息）
"""
import datetime
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)

PY = sys.executable
REPO = 'daiguangjiu/shouyu-future-kb'
PAGES_BASE = f'https://{REPO.split("/")[0]}.github.io/{REPO.split("/")[1]}/'
OUT = os.path.join(ROOT, 'output', '授渔未来')


def step(msg):
    print(f'[{datetime.datetime.now():%H:%M:%S}] {msg}', flush=True)


def run(cmd, desc, allow_fail=False):
    step(desc)
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True, cwd=ROOT)
    out = (r.stdout or '').strip().splitlines()
    err = (r.stderr or '').strip().splitlines()
    for l in out[-10:]:
        print('   ', l, flush=True)
    if r.returncode != 0:
        for l in err[-12:]:
            print('  !', l, flush=True)
        if not allow_fail:
            step(f'✗ 失败中止：{desc}')
            sys.exit(1)
        step(f'⚠ 忽略失败：{desc}')
    return r.returncode


def list_sections():
    import re as _re
    src = open('work/rebuild.py', encoding='utf-8').read()
    ns = {'__file__': os.path.abspath('work/rebuild.py')}
    exec(src[src.index('M = ['):src.index('# ---- 2.5')], ns)
    for mod, sub, col, secs in ns['M']:
        print(f'模块【{mod}】（{sub}）')
        for sname, ids in secs:
            print(f'   - 板块「{sname}」：{len(ids)} 篇')


def offline_build():
    step('=== 授渔未来 · 每周离线构建开始（不抓上游手册/旧学堂 CMS） ===')

    # 1. 同步比对基线，防止重复把旧批次误标为更新
    snap = os.path.join(OUT, 'data_prev.json')
    if os.path.exists(snap):
        shutil.copy(snap, 'work/data_prev.json')
        step('已同步 output/授渔未来/data_prev.json 到 work/ 作为本次差异比对基线')

    # 2. 本地生成 100 问 / 工具 / 新手养号来源
    run(f'{PY} work/add_new_sources.py', '本地生成 100 问、工具与新手养号数据源（离线）')
    # 3. 本地静态底座融合为 data2.json
    run(f'{PY} work/merge.py', '本地静态底座融合为 data2.json（离线）')
    # 4. 重建 + 合入 weekly_updates.json + 勘误层 + 指纹差异比对
    run(f'{PY} work/rebuild.py', '重建数据（含每周精选沉淀 weekly_updates.json、防回退规则与指纹比对）')
    # 5. 构建静态站点（内部自动同步 scripts/ 到仓库目录）
    run(f'{PY} work/build3.py', '构建静态站点 output/授渔未来/index.html')

    # 6. 回写最新指纹基线
    try:
        shutil.copy(os.path.join(OUT, 'data_prev.json'), 'work/data_prev.json')
        step('已回写最新内容指纹基线供下次比对')
    except Exception as e:
        step(f'⚠ 基线回写失败 {e}')

    # 7. 打印本轮真实发生的新增/更新条目（直接看 data3.json 的 is_new/is_updated，不受当天日志合并干扰）
    d3 = json.load(open('work/data3.json', encoding='utf-8'))
    items = [it for s in d3['sections'] for it in s['items']]
    added = [it for it in items if it.get('is_new')]
    upd = [it for it in items if it.get('is_updated')]
    step(f"本轮真实内容变化：新增 {len(added)} 条 / 更新 {len(upd)} 条（知识库总计 {len(items)} 条）")
    for it in added + upd:
        tag = '新增' if it['is_new'] else '更新'
        step(f"   [{tag}] {it['module']} / {it['section']} :: {it['title']}")
    return len(added) + len(upd), len(added), len(upd)


def verify_online_sha(timeout_rounds=15):
    local_path = os.path.join(OUT, 'index.html')
    local_bytes = open(local_path, 'rb').read()
    local_sha = hashlib.sha256(local_bytes).hexdigest()
    n = len(local_bytes)
    ch = 65536
    url = PAGES_BASE + 'index.html'
    ranges = [(i, min(n - 1, i + ch - 1)) for i in range(0, n, ch)]

    def fetch_range(a, b):
        want = b - a + 1
        for _ in range(8):
            try:
                req = urllib.request.Request(url, headers={
                    'Range': f'bytes={a}-{b}',
                    'Cache-Control': 'no-cache',
                    'Pragma': 'no-cache',
                    'User-Agent': 'Mozilla/5.0',
                })
                with urllib.request.urlopen(req, timeout=20) as resp:
                    if resp.status == 206:
                        data = resp.read(want)
                    else:
                        data = resp.read(b + 1)[a:]
                if len(data) == want:
                    return data
            except Exception:
                pass
            time.sleep(1.2)
        raise RuntimeError(f'range {a}-{b} failed')

    step('开始并行 Range 分块校验线上 index.html SHA-256…')
    for rnd in range(1, timeout_rounds + 1):
        try:
            with ThreadPoolExecutor(max_workers=12) as ex:
                parts = list(ex.map(lambda ab: fetch_range(*ab), ranges))
            blob = b''.join(parts)
            sha = hashlib.sha256(blob).hexdigest()
            if sha == local_sha and len(blob) == n:
                step(f'✓ 线上 index.html SHA-256 完全一致（第 {rnd} 轮命中，{sha[:16]}…）')
                break
            step(f'  第 {rnd} 轮尚未命中最新版本（线上 sha={sha[:12]}… 本地={local_sha[:12]}…），10 秒后重试')
        except Exception as e:
            step(f'  第 {rnd} 轮分块探测异常：{e}，10 秒后重试')
        time.sleep(10)
    else:
        raise RuntimeError('线上 index.html 多次重试后仍未与本地 SHA-256 一致，请检查 GitHub Pages 状态')

    # 校验线上授权码库未被破坏
    req = urllib.request.Request(PAGES_BASE + 'auth_codes.json', headers={'Cache-Control': 'no-cache'})
    ac = json.loads(urllib.request.urlopen(req, timeout=20).read().decode('utf-8'))
    items = ac['items']
    vals = items.values() if isinstance(items, dict) else items
    act = sum(1 for v in vals if isinstance(v, dict) and v.get('a', True))
    step(f"线上 auth_codes.json：有效 {act} 条 / 作废 {len(ac.get('revoked', []))} 条 / legacyEnabled={ac.get('legacyEnabled')}")


def publish():
    step('=== 提交并推送站点产物到 GitHub（SSH 443） ===')
    if not os.path.isdir(os.path.join(OUT, '.git')):
        step('✗ 未找到 output/授渔未来 git 仓库')
        sys.exit(1)

    git_c = f'git -C "{OUT}"'
    run(f'{git_c} add -A', 'git add 暂存变更')
    note = os.environ.get('KB_CHANGE_NOTE', '').strip()
    msg = note[:60] if note else f'每周官方规则与全网运营动态核查更新 {datetime.date.today():%Y-%m-%d}'
    # 检查暂存区是否有变更
    r_diff = subprocess.run(f'{git_c} diff --cached --quiet', shell=True, cwd=ROOT)
    pushed_new = False
    if r_diff.returncode == 0:
        step('暂存区无文件差异，无需产生空提交，直接做线上状态核验')
    else:
        run(f'{git_c} commit -q -m {json.dumps(msg, ensure_ascii=False)}', 'git commit 提交变更')
        env_cmd = 'GIT_SSH_COMMAND="ssh -o ConnectTimeout=15"'
        run(f'{env_cmd} {git_c} push ssh://git@ssh.github.com:443/{REPO}.git main:main', '推送到 GitHub main')
        pushed_new = True

    rev = subprocess.check_output(f'{git_c} rev-parse --short HEAD', shell=True, cwd=ROOT).decode().strip()
    step(f'当前提交：{rev}')
    verify_online_sha()
    step(f'=== 发布完成：https://{REPO.split("/")[0]}.github.io/{REPO.split("/")[1]}/ ===')


if __name__ == '__main__':
    args = sys.argv[1:]
    if '--list-sections' in args:
        list_sections()
        sys.exit(0)
    if '--watch' in args:
        run(f'{PY} work/official_watch.py', '运行官方规则中心与协议快照监测 official_watch.py')
    if '--publish' in args and '--build-only' not in args:
        publish()
        sys.exit(0)

    n_change, n_add, n_upd = offline_build()
    if '--build-only' in args:
        step('离线构建完成（--build-only 未执行 git 提交推送）。自检无误后运行：python3 work/refresh.py --publish')
        sys.exit(0)
    if n_change == 0 and '--force-push' not in args:
        # 检查 scripts 等是否有非内容改动
        r_st = subprocess.run(f'git -C "{OUT}" status --porcelain', shell=True, capture_output=True, text=True)
        non_gen = [l for l in (r_st.stdout or '').splitlines()
                   if not any(f in l for f in ('index.html', 'data.json', 'data_prev.json', 'changelog.json'))]
        if not non_gen:
            step('本轮无实质内容更新，不产生空提交（线上保持当前版本）')
            sys.exit(0)
    publish()
