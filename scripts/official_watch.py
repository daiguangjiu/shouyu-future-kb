#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""授渔未来 · 官方一手规则与协议快照监测器（离线可重复、无登录抓取）

监测源（均为官方域名，不抓上游运营手册、不抓 xygj.pro 旧学堂 CMS）：
1. 闲鱼官方「规则中心」聚合页（h5.m.goofish.com .../pages/v3Lv4OO6VbJS）：
   - 自动解析内嵌的 29 项官方规则标题与链接（官方新增规则会自动发现并抓回）；
   - 逐个抓取每项规则详情页全文（含生效/修订日期）。
2. 阿里官方协议库 terms.alicdn.com 的核心现行协议（用户服务协议、软件许可协议、隐私政策）。
3. 超强擦亮官方 PC 投放平台 dayu.goofish.com 首页（监测品牌名与产品定位变化）。

输出：
- work/official_snapshots/snapshots.json：上次成功抓取的各 URL 全文条款行与哈希（持久保留）
- work/official_changes.json：本次与上次的对比报告（变更规则的新旧生效日期 + 增删条款 diff 摘录）

用法：
  python3 work/official_watch.py            # 抓取、比对并更新基线快照
  python3 work/official_watch.py --no-save  # 只比对报告，不覆盖上次基线快照
"""
import difflib
import hashlib
import html as H
import json
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(ROOT, 'work')
SNAP_DIR = os.path.join(WORK, 'official_snapshots')
SNAP_PATH = os.path.join(SNAP_DIR, 'snapshots.json')
REPORT_PATH = os.path.join(WORK, 'official_changes.json')

RULE_CENTER_URL = 'https://h5.m.goofish.com/wow/moyu/moyu-project/doc/pages/v3Lv4OO6VbJS'

EXTRA_SOURCES = [
    ('terms-xyfw', '闲鱼社区用户服务协议（官方协议库最新版）',
     'https://terms.alicdn.com/legal-agreement/terms/suit_bu1_other/suit_bu1_other201708081618_51146.html'),
    ('terms-xkrj', '闲鱼社区软件许可使用协议（官方协议库）',
     'https://terms.alicdn.com/legal-agreement/terms/common_platform_service/20230509172204596/20230509172204596.html'),
    ('terms-y sz', '闲鱼社区隐私政策（官方协议库）'.replace(' ', ''),
     'https://terms.alicdn.com/legal-agreement/terms/suit_bu1_taobao/suit_bu1_taobao202103021554_43790.html'),
    ('brand-dayu', '超强擦亮官方投放平台（大鱼动力官网首页）',
     'https://dayu.goofish.com/'),
]

UA = ('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) '
      'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')
DATE_FULL = r'(?:[0-9]{4}\s*年\s*[0-9]{1,2}\s*月\s*[0-9]{1,2}\s*日|[0-9]{4}[-./][0-9]{1,2}[-./][0-9]{1,2})'
DATE_RE = re.compile(r'(?:最新版本日期|版本生效日|生效日期|生效时间|最新修订时间|最新修订日期|修订日期|实施日期)\s*[：:]\s*(' + DATE_FULL + r')'
                     r'|(' + DATE_FULL + r')\s*(?:最新修订|首次生效|起生效|生效|修订|发布|实施|更新)')


def fetch(url, timeout=25, retries=3):
    last_err = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
            # goofish / alicdn 页面均为 utf-8
            return raw.decode('utf-8', 'replace')
        except Exception as e:
            last_err = e
            time.sleep(1.2 * (i + 1))
    raise last_err


def clean_inline(s):
    s = s.replace('﻿', '').replace('​', '').replace('\xa0', ' ')
    return re.sub(r'\s+', ' ', s).strip()


def blocks_to_lines(frag):
    # 按闭合标签切分（</div> 只切出自己那一段文本，不会因嵌套 div 重复计入）
    parts = re.split(r'</(?:p|div|li|h[1-6]|tr)>|<br\s*/?>', frag, flags=re.I)
    lines = []
    for part in parts:
        if '<td' in part or '<th' in part:
            # 行内单元格拼接为一段
            part_clean = re.sub(r'</t[dh]>', ' | ', part, flags=re.I)
            t = clean_inline(re.sub(r'<[^>]+>', ' ', part_clean))
        else:
            t = clean_inline(re.sub(r'<[^>]+>', ' ', part))
        if t and (not lines or lines[-1] != t):
            lines.append(t)
    return lines

def text_of_cj(node):
    if isinstance(node, str):
        return node
    if isinstance(node, list):
        if len(node) >= 2 and isinstance(node[0], str):
            return ''.join(text_of_cj(c) for c in node[2:])
        return ''.join(text_of_cj(c) for c in node)
    return ''


def parse_cj_links(node, out):
    if isinstance(node, list) and len(node) >= 2 and isinstance(node[0], str):
        if node[0] == 'a' and isinstance(node[1], dict) and node[1].get('href'):
            href = node[1]['href']
            txt = text_of_cj(node[2:]).strip()
            if href.startswith('https://h5.m.goofish.com/wow/') and txt:
                out.append((txt, href))
        for c in node[2:]:
            parse_cj_links(c, out)
    elif isinstance(node, list):
        for c in node:
            parse_cj_links(c, out)


def get_zebra_data(raw_html):
    m = re.search(r'data-detail="([^"]+)"', raw_html)
    if not m:
        return None
    return json.loads(H.unescape(m.group(1)))


def extract_cj_block_lines(sd):
    """Cangjie 富文本树 savedData 形如 ['root', {}, block1, block2...]；每个顶层子块是一段/一条款。"""
    lines = []
    if not (isinstance(sd, list) and sd and sd[0] == 'root'):
        return lines

    def node_text(n):
        # 叶子文本为纯字符串或带 style 的字符串
        if isinstance(n, str):
            return n
        if isinstance(n, list) and len(n) >= 2 and isinstance(n[0], str):
            tag = n[0]
            if tag == 'br':
                return '\n'
            # 表格行/单元格加空格分隔
            sep = ' | ' if tag == 'tr' else ''
            inner = ''.join(node_text(c) for c in n[2:])
            return (sep + inner + sep) if tag in ('td', 'th') else inner
        if isinstance(n, list):
            return ''.join(node_text(c) for c in n)
        return ''

    def emit_block(b):
        if isinstance(b, list) and len(b) >= 2 and isinstance(b[0], str) and b[0] in ('table', 'thead', 'tbody'):
            for sub in b[2:]:
                emit_block(sub)
        else:
            t = clean_inline(node_text(b))
            if t:
                lines.append(t)

    for child in sd[2:]:
        emit_block(child)
    return lines


def extract_goofish_lines(raw_html):
    data = get_zebra_data(raw_html)
    if data is None:
        return None, []
    sd_roots = []
    links = []

    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k == 'savedData' and isinstance(v, list) and v and v[0] == 'root':
                    sd_roots.append(v)
                    parse_cj_links(v, links)
                else:
                    walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    walk(data)
    lines = []
    for sd in sd_roots:
        lines.extend(extract_cj_block_lines(sd))
    return lines, links


def extract_alicdn_lines(raw_html):
    body = re.sub(r'<script\b.*?</script>', '', raw_html, flags=re.S | re.I)
    body = re.sub(r'<style\b.*?</style>', '', body, flags=re.S | re.I)
    body = re.sub(r'<!--.*?-->', '', body, flags=re.S)
    # 去掉顶部工具栏表单文字
    m = re.search(r'<body[^>]*>(.*)</body>', body, re.S | re.I)
    if m:
        body = m.group(1)
    return blocks_to_lines(body)


def extract_brand_lines(raw_html):
    # 官网品牌与核心文案监测：抓 <title>、meta description、可见中文短句
    title = re.findall(r'<title[^>]*>(.*?)</title>', raw_html, re.S | re.I)
    metas = re.findall(r'<meta[^>]+(?:name|property)=["\'](?:description|og:title|keywords)["\'][^>]+content=["\']([^"\']+)["\']', raw_html, re.I)
    plain = re.sub(r'<script\b.*?</script>', ' ', raw_html, flags=re.S | re.I)
    plain = re.sub(r'<style\b.*?</style>', ' ', plain, flags=re.S | re.I)
    plain = clean_inline(re.sub(r'<[^>]+>', '\n', plain))
    zh_segs = [s.strip() for s in plain.split('\n') if 4 <= len(s.strip()) <= 80 and re.search(r'[一-龥]', s)]
    out = [f'TITLE: {t.strip()}' for t in title] + [f'META: {m}' for m in metas]
    seen = set()
    for s in zh_segs:
        if s not in seen:
            seen.add(s)
            out.append(s)
    srcs = re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', raw_html)
    for s_ in srcs[:8]:
        out.append('SCRIPT: ' + s_)
    return out[:80]


def extract_dates(text_blob):
    dates = []
    for m in DATE_RE.finditer(text_blob[:12000]):
        d = m.group(1) or m.group(2) or ''
        d2 = re.sub(r'\s+', '', d)
        if d2 and d2 not in dates:
            dates.append(d2)
    return dates


def sha_of(lines):
    return hashlib.sha256('\n'.join(lines).encode('utf-8')).hexdigest()


def run_watch(save=True):
    os.makedirs(SNAP_DIR, exist_ok=True)
    prev = {}
    if os.path.exists(SNAP_PATH):
        try:
            prev = json.load(open(SNAP_PATH, encoding='utf-8')).get('docs', {})
        except Exception:
            prev = {}

    errors = []
    targets = {}  # url -> (key, title)

    # 1. 规则中心索引
    try:
        idx_html = fetch(RULE_CENTER_URL)
        lines, links = extract_goofish_lines(idx_html)
        if not links:
            raise RuntimeError('规则中心页面未解析出任何规则链接（页面结构可能已变）')
        seen_u = set()
        for title, url in links:
            if url not in seen_u:
                seen_u.add(url)
                targets[url] = ('rule-' + hashlib.md5(url.encode()).hexdigest()[:8], title)
        print(f'规则中心索引解析成功：{len(seen_u)} 项官方规则', flush=True)
    except Exception as e:
        errors.append({'url': RULE_CENTER_URL, 'title': '闲鱼官方规则中心索引', 'error': str(e)})
        print(f'!! 规则中心索引抓取失败：{e}', flush=True)

    for key, title, url in EXTRA_SOURCES:
        targets[url] = (key, title)

    # 2. 并发抓取详情页
    cur = {}
    results = {}

    def job(item):
        url, (key, title) = item
        raw_html = fetch(url)
        if 'terms.alicdn.com' in url:
            lns = extract_alicdn_lines(raw_html)
        elif 'dayu.goofish.com' in url:
            lns = extract_brand_lines(raw_html)
        else:
            lns, _ = extract_goofish_lines(raw_html)
            if not lns:
                lns = extract_alicdn_lines(raw_html)
        joined = '\n'.join(lns)
        if len(joined) < 30:
            raise RuntimeError(f'提取正文过短（{len(joined)} 字），疑似页面未返回正文')
        # 标题修正：优先用正文第一段更完整的标题（若与索引标题相似）
        doc_title = title
        dates = extract_dates(joined)
        return url, {
            'key': key, 'title': doc_title, 'url': url, 'sha256': sha_of(lns),
            'dates': dates, 'lines': lns, 'chars': len(joined),
            'fetched_at': time.strftime('%Y-%m-%d %H:%M:%S'),
        }

    items = list(targets.items())
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(job, it): it[0] for it in items}
        for fut in as_completed(futs):
            u = futs[fut]
            try:
                url, doc = fut.result()
                cur[url] = doc
                results[url] = doc
            except Exception as e:
                title = targets[u][1]
                errors.append({'url': u, 'title': title, 'error': str(e)})
                # 失败时保留旧快照，避免下周误判为变更
                if u in prev:
                    cur[u] = prev[u]
                print(f'  !! 抓取失败 {title}: {e}', flush=True)

    # 3. 对比旧快照
    changes = []
    new_rules = []
    unchanged = 0
    removed_rules = []
    first_baseline = not prev

    for url, doc in cur.items():
        old = prev.get(url)
        if not old:
            if first_baseline:
                continue
            new_rules.append({
                'type': 'new', 'title': doc['title'], 'url': url,
                'new_dates': doc['dates'], 'chars': doc['chars'],
                'preview': doc['lines'][:15],
            })
            changes.append({
                'type': 'new', 'title': doc['title'], 'url': url,
                'old_dates': [], 'new_dates': doc['dates'],
                'added_lines': doc['lines'][:25], 'removed_lines': [],
            })
        elif old.get('sha256') != doc['sha256']:
            # 行级 diff，聚焦新增/删除条款
            diff = list(difflib.unified_diff(old.get('lines', []), doc['lines'], lineterm='', n=0))
            added, removed = [], []
            for ln in diff:
                if ln.startswith('+++') or ln.startswith('---') or ln.startswith('@@'):
                    continue
                if ln.startswith('+'):
                    added.append(ln[1:])
                elif ln.startswith('-'):
                    removed.append(ln[1:])
            changes.append({
                'type': 'changed', 'title': doc['title'], 'url': url,
                'old_dates': old.get('dates', []), 'new_dates': doc['dates'],
                'added_lines': added[:30], 'removed_lines': removed[:30],
                'added_total': len(added), 'removed_total': len(removed),
            })
        else:
            unchanged += 1

    for url, old in prev.items():
        if url not in cur and not first_baseline:
            removed_rules.append({'title': old.get('title'), 'url': url})

    report = {
        'checked_at': time.strftime('%Y-%m-%d %H:%M:%S'),
        'baseline_created': first_baseline,
        'checked_count': len(cur),
        'unchanged_count': unchanged if not first_baseline else 0,
        'changed_count': len(changes),
        'new_count': len(new_rules),
        'removed_count': len(removed_rules),
        'fetch_error_count': len(errors),
        'changes': changes,
        'removed_rules': removed_rules,
        'fetch_errors': errors,
        'rule_center_url': RULE_CENTER_URL,
    }
    with open(REPORT_PATH, 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=1)

    if save:
        tmp = SNAP_PATH + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump({'updated_at': report['checked_at'], 'docs': cur}, f, ensure_ascii=False, indent=1)
        os.replace(tmp, SNAP_PATH)

    if first_baseline:
        print(f'已建立官方规则基线快照：{len(cur)} 份官方规则/协议（下次起自动做条款级 diff）')
    else:
        print(f'官方核查完成：共监测 {len(cur)} 份，未变 {unchanged}，内容变更 {len(changes) - len(new_rules)}，'
              f'新出现规则 {len(new_rules)}，抓取失败 {len(errors)}')
        for c in changes[:20]:
            print(f"  [{c['type']}] {c['title']} 旧日期={c.get('old_dates')} 新日期={c.get('new_dates')}")
            for a in c.get('added_lines', [])[:3]:
                print('     +', a[:110])
            for r in c.get('removed_lines', [])[:3]:
                print('     -', r[:110])
    print('报告文件：' + REPORT_PATH)
    return report


if __name__ == '__main__':
    run_watch(save=('--no-save' not in sys.argv))
