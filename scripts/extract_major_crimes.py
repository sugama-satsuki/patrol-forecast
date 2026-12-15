"""沖縄県警察「犯罪統計書」の「刑法犯 罪種別 市町村別 認知件数」から、重要犯罪の市町村別件数を取り出す。

使い方: python3 scripts/extract_major_crimes.py <統計書.pdf> <最初のページ番号> <出力.json>
pdftotext（poppler）が要る。数字の右端の x 座標で列を決め、行ごとの合計が総数と合うかを確かめる。
"""
import json
import re
import subprocess
import sys
import tempfile

TYPES = ['殺人', '強盗', '放火', '不同意性交等', '略取誘拐・人身売買', '不同意わいせつ']
COLS_LEFT = {'凶悪犯計': 165, '殺人': 188, '強盗': 210, '放火': 232, '不同意性交等': 263}
COLS_RIGHT = {'不同意わいせつ': 269, '略取誘拐・人身売買': 518}
NUM = re.compile(r'[\d,]+')


def words(page_html):
    return [
        (float(a), float(b), float(c), float(d), w)
        for a, b, c, d, w in re.findall(r'xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<', page_html)
    ]


def rows(ws):
    by = {}
    for x0, y0, x1, y1, w in sorted(ws, key=lambda t: (t[1] + t[3]) / 2):
        if y0 < 105:
            continue
        yc = (y0 + y1) / 2
        key = next((k for k in by if abs(k - yc) < 5), None)
        if key is None:
            key = yc
            by[key] = []
        by[key].append((x0, x1, w))
    return by


def assign(items, cols):
    out = {}
    for _, x1, w in items:
        if not NUM.fullmatch(w):
            continue
        for k, right in cols.items():
            if abs(x1 - right) < 3:
                out[k] = int(w.replace(',', ''))
    return out


def extract(pdf, first_page):
    with tempfile.NamedTemporaryFile(suffix='.html') as f:
        subprocess.run(['pdftotext', '-f', str(first_page), '-l', str(first_page + 1), '-bbox', pdf, f.name], check=True)
        pages = open(f.name, encoding='utf-8').read().split('<page ')[1:]
    left, right = rows(words(pages[0])), rows(words(pages[1]))
    out = []
    for y in sorted(left):
        items = left[y]
        name = ''.join(w for x0, _, w in sorted(items) if x0 < 110 and not NUM.fullmatch(w))
        if not name:
            continue
        v = assign(items, COLS_LEFT)
        for yy, its in right.items():
            if abs(yy - y) < 5:
                v.update(assign(its, COLS_RIGHT))
        out.append((name, v))
    return out


def check(table):
    (total_name, total), body = table[0], table[1:]
    assert total_name == '刑法犯総数', total_name
    for k in TYPES + ['凶悪犯計']:
        s = sum(v.get(k, 0) for _, v in body)
        assert s == total.get(k, 0), f'{k}: 市町村の合計 {s} ≠ 総数 {total.get(k)}'
    for name, v in body:
        s = sum(v.get(k, 0) for k in TYPES[:4])
        assert s == v.get('凶悪犯計', 0), f'{name}: 凶悪犯の内訳 {s} ≠ 凶悪犯計 {v.get("凶悪犯計")}'


def main():
    pdf, first_page, dest = sys.argv[1], int(sys.argv[2]), sys.argv[3]
    table = extract(pdf, first_page)
    check(table)
    body = table[1:]
    data = {
        'year': 2024,
        'measure': '認知件数',
        'source': {
            'name': '沖縄県警察「令和６年犯罪統計書」10 刑法犯 罪種別 市町村別 認知件数',
            'url': 'https://www.police.pref.okinawa.jp/docs/2025103000014/',
            'pages': '234〜235',
        },
        'types': TYPES,
        'cities': [{'city': n, 'counts': [v.get(k, 0) for k in TYPES]} for n, v in body],
    }
    with open(dest, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print(f'{dest}: {len(body)}行・重要犯罪 {sum(sum(c["counts"]) for c in data["cities"])}件')


if __name__ == '__main__':
    main()
