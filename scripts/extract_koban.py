"""沖縄県警察「犯罪統計書」の「刑法犯 罪種別 交番・駐在所別 認知件数（警察署別）」を取り出す。

使い方: python3 -I scripts/extract_koban.py <統計書.pdf> <最初の PDF ページ> <最後の PDF ページ> <出力.json> [penal_by_city.json]
表のページは横向き（下から上へ読む）に印刷されているので、座標をふつうの向きに直してから読む。
直したあとは、行が交番・駐在所、列が罪種になる。列の位置は、全ページの数字の右端をまとめて決める（34 列）。
確かめること: 警察署ごとに交番・駐在所の合計が刑法犯総数の行と合う／各行で小計が内訳の合計と合う／
刑法犯総数が包括罪種の小計の合計と合う／全警察署の刑法犯総数の合計が市町村別の表の刑法犯総数と合う。
交番・駐在所の位置（座標）は統計書に無いので、名前だけを持つ。
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from pdf_table import (  # noqa: E402
    PENAL_KEYS, PENAL_TYPES, assign_columns, check_breakdown, check_total, cluster, group_rows,
    is_number, penal_structure, read_pages, rotate_ccw_page, types_json, write_json,
)

PAGE_HEIGHT = 841.89
FOOTER_Y = 800
NAME_Y = 728
ROW_TOL = 4
COL_TOL = 2
TOTAL_NAME = '刑法犯総数'
UNKNOWN_NOTE = '不明（他署管内発生を自署で認知したもの、外国発生、不明）'


def normalize(words):
    """ページ番号を除き、横向きのページの座標をふつうの向きに直す。名前の欄の単語に印を付ける。

    返すのは (x0, y0, x1, y1, text, 名前の欄か)。
    """
    body = [w for w in words if w[1] < FOOTER_Y]
    return [r + (w[1] > NAME_Y,) for w, r in zip(body, rotate_ccw_page(body, PAGE_HEIGHT))]


def number_anchors(pages, n):
    """全ページの数字の右端をまとめて列の位置にする。n 列でなければ ValueError。"""
    xs = [w[2] for page in pages for w in page if is_number(w[4]) and not w[5]]
    anchors = cluster(xs, COL_TOL)
    if len(anchors) != n:
        raise ValueError(f'数字の列が {len(anchors)} 個（{n} 個のはず）: {[round(a, 1) for a in anchors]}')
    return anchors


def parse_page(words, anchors, keys, page_label, station=None, col_tol=COL_TOL):
    """1 ページから [(警察署名, 刑法犯総数の値, [(交番・駐在所名, 値)])] を作る。

    station はページに警察署名が無いときに使う署名。col_tol は数字を列に割り当てるときの許す差。
    """
    stations = []
    label = station
    current = None
    for y, ws in group_rows(words, ROW_TOL):
        texts = [w[4] for w in ws]
        police = [t for t in texts if t.endswith('警察署')]
        if police:
            label, current = police[0], None
            continue
        name = ''.join(w[4] for w in ws if w[5] and not is_number(w[4]))
        nums = [w for w in ws if not w[5] and is_number(w[4])]
        where = f'{page_label} {label} {name}'
        if name.startswith('※'):
            current = None
            continue
        if name == TOTAL_NAME:
            if label is None:
                raise ValueError(f'{where}: 警察署名より前に刑法犯総数がある')
            v = {keys[i]: n for i, n in assign_columns(nums, anchors, col_tol, where).items()}
            current = (label, v, [])
            stations.append(current)
            continue
        if current is not None and name:
            v = {keys[i]: n for i, n in assign_columns(nums, anchors, col_tol, where).items()}
            current[2].append((name, v))
            continue
        if nums:
            raise ValueError(f'{where}: どの交番・駐在所にも入らない数字がある（y={y:.1f}）')
    return stations


def extract(pages):
    norm = [normalize(p) for p in pages]
    anchors = number_anchors(norm, len(PENAL_KEYS))
    stations = []
    for i, page in enumerate(norm):
        stations += parse_page(page, anchors, PENAL_KEYS, f'{i + 1} ページ目')
    return stations


def validate(stations, city=None):
    parts = penal_structure()
    rows = 0
    for name, total, koban in stations:
        check_total(name, total, koban, PENAL_KEYS)
        check_breakdown(f'{name} {TOTAL_NAME}', total, parts)
        for kname, v in koban:
            check_breakdown(f'{name} {kname}', v, parts)
        rows += len(koban)
    total = sum(t.get('total', 0) for _, t, _ in stations)
    log = [
        f'警察署ごとに、列ごとの交番・駐在所の合計 = 刑法犯総数の行: {len(stations)} 署・{len(PENAL_KEYS)} 列すべて一致',
        f'各行の小計 = 内訳の合計、刑法犯総数 = 包括罪種の小計の合計: {rows + len(stations)} 行すべて一致',
    ]
    if city is not None:
        want = dict(zip([t['key'] for t in city['types']], city['total']['counts']))
        for k in PENAL_KEYS:
            s = sum(t.get(k, 0) for _, t, _ in stations)
            if s != want[k]:
                raise ValueError(f'{k}: 全警察署の合計 {s} ≠ 市町村別の表の刑法犯総数 {want[k]}')
        log.append(f'全警察署の合計 = 市町村別の表の刑法犯総数: {len(PENAL_KEYS)} 列すべて一致（刑法犯総数 {total}）')
    else:
        log.append(f'全警察署の刑法犯総数の合計: {total}')
    return log


def build(stations, first, last):
    return {
        'year': 2024,
        'measure': '認知件数',
        'source': {
            'name': '沖縄県警察「令和６年犯罪統計書」８ 刑法犯 罪種別 交番・駐在所別 認知件数（警察署別）',
            'url': 'https://www.police.pref.okinawa.jp/docs/2025103000014/',
            'pdf': 'https://www.police.pref.okinawa.jp/docs/2025103000014/file_contents/R7_01_10_.pdf',
            'pages': f'206〜{206 + last - first}',
            'pdf_pages': f'{first}〜{last}',
            'note': f'空欄は 0。交番・駐在所の「不明」は {UNKNOWN_NOTE}。交番・駐在所の位置は統計書に無い。',
        },
        'types': types_json(PENAL_TYPES),
        'stations': [
            {
                'station': name,
                'total': [total.get(k, 0) for k in PENAL_KEYS],
                'koban': [{'name': kn, 'counts': [v.get(k, 0) for k in PENAL_KEYS]} for kn, v in koban],
            }
            for name, total, koban in stations
        ],
    }


def main():
    pdf, first, last, dest = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
    city = None
    if len(sys.argv) > 5:
        with open(sys.argv[5], encoding='utf-8') as f:
            city = json.load(f)
    stations = extract(read_pages(pdf, first, last))
    for line in validate(stations, city):
        print('OK', line)
    data = build(stations, first, last)
    write_json(dest, data)
    for s in data['stations']:
        print(f'  {s["station"]}: {len(s["koban"])} 行・刑法犯総数 {s["total"][0]}')


if __name__ == '__main__':
    main()
