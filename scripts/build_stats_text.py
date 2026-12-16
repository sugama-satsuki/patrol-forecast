"""沖縄県警察「犯罪統計書」の本文を、キーワード検索に使うためにページごとのテキストにする。

使い方: python3 -I scripts/build_stats_text.py <統計書.pdf> <出力.json>
pdftotext -layout でページごとに読み、空白をまとめる（漢字・かなの間の空白は消す）。
印刷されたページ番号は、ページ下の「- 206 -」の形の数字から読む。無いページは null。
見出しは、ページの最初の数行にある表・節の題（「８ 刑法犯 …」「第３表 …」など）。
無ければ前のページの見出しを引き継ぐ。
"""
import json
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from pdf_table import parse_bbox  # noqa: E402

CJK = r'　-ヿ㐀-鿿豈-﫿！-～'
CJK_GAP = re.compile(rf'(?<=[{CJK}])\s+(?=[{CJK}])')
PAGE_NO = re.compile(r'^[-－]\s*[0-9]{1,3}\s*[-－]$')
HEADING = re.compile(r'^(?:第[0-9０-９]+表 ?|第[0-9０-９]+ |[0-9０-９]{1,2} )[^\s0-9０-９]')
HEADING_MAX = 80
FRONT_TITLES = {'凡例', '別表', '目次'}
TOC_LEADER = '･････'
DASH = {'-', '－'}
HEADING_LINES = 3


def collapse(line):
    """空白の並びを 1 つにする。"""
    return re.sub(r'\s+', ' ', line).strip()


def clean_line(line):
    """空白をまとめ、漢字・かなの間の空白を消す。"""
    return CJK_GAP.sub('', collapse(line))


def raw_lines(text):
    """空行とページ番号の行を除き、空白をまとめた行の一覧。"""
    lines = [collapse(l) for l in text.splitlines()]
    return [l for l in lines if l and not PAGE_NO.fullmatch(l)]


def clean_page(text):
    """ページのテキストを、空白をまとめて漢字・かなの間の空白を消した行の一覧にする。"""
    return [CJK_GAP.sub('', l) for l in raw_lines(text)]


def find_heading(lines):
    """最初の行が凡例・別表・目次ならそれを、目次の点線があれば「目次」を、でなければ最初の数行から「番号 + 空白 + 題」の形の行を探す。

    無ければ None。lines は空白をまとめただけの行。
    """
    if lines and CJK_GAP.sub('', lines[0]) in FRONT_TITLES:
        return CJK_GAP.sub('', lines[0])
    if any(TOC_LEADER in l for l in lines):
        return '目次'
    for l in lines[:HEADING_LINES]:
        outside = re.sub(r'[（(][^）)]*[）)]', '', l)
        if HEADING.match(l) and len(l) <= HEADING_MAX and '。' not in l and '、' not in outside \
                and len(re.findall(r'(?<!\S)[0-9０-９,]+(?!\S)', l)) <= 1:
            return CJK_GAP.sub('', l)
    return None


def page_numbers(words, height):
    """ページ下（高さの 9 割より下）の「- N -」の N を読む。"""
    ws = sorted(words, key=lambda t: (round(t[1]), t[0]))
    out = []
    for a, b, c in zip(ws, ws[1:], ws[2:]):
        if a[4] in DASH and c[4] in DASH and b[4].isascii() and b[4].isdigit() \
                and abs(a[1] - c[1]) < 2 and b[1] > height * 0.9:
            out.append(int(b[4]))
    return out


def build(texts, bbox_pages, heights):
    entries = []
    heading = None
    for i, (text, words, h) in enumerate(zip(texts, bbox_pages, heights)):
        raw = raw_lines(text)
        lines = [CJK_GAP.sub('', l) for l in raw]
        heading = find_heading(raw) or heading
        nums = page_numbers(words, h)
        entries.append({
            'page': nums[0] if nums else None,
            'pdf_page': i + 1,
            'heading': heading if lines else None,
            'text': '\n'.join(lines),
        })
    return entries


def main():
    pdf, dest = sys.argv[1], sys.argv[2]
    layout = subprocess.run(['pdftotext', '-layout', pdf, '-'], check=True, capture_output=True, text=True).stdout
    bbox = subprocess.run(['pdftotext', '-bbox', pdf, '-'], check=True, capture_output=True, text=True).stdout
    heights = [float(h) for h in re.findall(r'<page width="[\d.]+" height="([\d.]+)"', bbox)]
    bbox_pages = parse_bbox(bbox)
    texts = layout.split('\f')[:len(bbox_pages)]
    if len(texts) != len(bbox_pages):
        raise ValueError(f'ページ数が合わない: テキスト {len(texts)}・座標 {len(bbox_pages)}')
    data = {
        'year': 2024,
        'measure': '認知件数',
        'source': {
            'name': '沖縄県警察「令和６年犯罪統計書」',
            'url': 'https://www.police.pref.okinawa.jp/docs/2025103000014/',
            'pdf': 'https://www.police.pref.okinawa.jp/docs/2025103000014/file_contents/R7_01_10_.pdf',
            'pages': f'全ページ（PDF 1〜{len(texts)}）',
            'note': '本文の検索用。表は数字の並びのまま。認知件数のほか検挙件数・検挙人員などの表も含む。'
                    'page は印刷されたページ番号（無いページは null）。',
        },
        'pages': build(texts, bbox_pages, heights),
    }
    with open(dest, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    with_no = sum(1 for p in data['pages'] if p['page'] is not None)
    print(f'{dest}: {len(data["pages"])} ページ（印刷ページ番号あり {with_no}）・{os.path.getsize(dest):,} バイト')


if __name__ == '__main__':
    main()
