"""沖縄県警察「犯罪統計書」の「刑法犯 罪種別 市町村別 認知件数」を、すべての罪種の列について取り出す。

使い方: python3 -I scripts/extract_penal_by_city.py <統計書.pdf> <表の最初の PDF ページ番号> <出力.json> [major_crimes.json]
表は見開き 2 ページ（左に総数〜窃盗犯、右に知能犯〜その他の刑法犯）。
列の位置は「刑法犯総数」の行（すべての列に数字がある）の数字の右端から決める。
確かめること: 列ごとに市町村の合計が刑法犯総数の行と合う／各行で小計が内訳の合計と合う／
刑法犯総数が包括罪種の小計の合計と合う／重要犯罪の件数が major_crimes.json と同じ。
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from pdf_table import (  # noqa: E402
    PENAL_KEYS, PENAL_TYPES, assign_columns, check_breakdown, check_total, group_rows, is_number,
    penal_structure, read_pages, types_json, write_json,
)

LEFT_KEYS = PENAL_KEYS[:16]
RIGHT_KEYS = PENAL_KEYS[16:]
TOTAL_NAME = '刑法犯総数'
HEADER_BOTTOM = 105
FOOTER_TOP = 800
NAME_RIGHT = 110
ROW_TOL = 5
COL_TOL = 4
MAJOR_KEYS = {'殺人': 'murder', '強盗': 'robbery', '放火': 'arson', '不同意性交等': 'rape',
              '略取誘拐・人身売買': 'kidnapping', '不同意わいせつ': 'sexual_assault'}


def body_rows(words):
    """見出しとページ番号を除いた行。"""
    return [(y, ws) for y, ws in group_rows(words, ROW_TOL) if HEADER_BOTTOM < y < FOOTER_TOP]


def anchors_from_total(rows, n, where):
    """最初の数字のある行（刑法犯総数）の数字の右端を、列の位置にする。"""
    for _, ws in rows:
        nums = [w for w in ws if is_number(w[4])]
        if nums:
            if len(nums) != n:
                raise ValueError(f'{where}: 刑法犯総数の行の数字が {len(nums)} 個（{n} 個のはず）')
            return [w[2] for w in nums]
    raise ValueError(f'{where}: 数字のある行がない')


def extract(left_words, right_words):
    """見開き 2 ページの単語から [(市町村名, {key: 値})] を作る。最初の行が刑法犯総数。"""
    left, right = body_rows(left_words), body_rows(right_words)
    la = anchors_from_total(left, len(LEFT_KEYS), '左ページ')
    ra = anchors_from_total(right, len(RIGHT_KEYS), '右ページ')
    table = []
    used = set()
    for y, ws in left:
        name = ''.join(w[4] for w in ws if w[0] < NAME_RIGHT and not is_number(w[4]))
        if not name:
            if any(is_number(w[4]) for w in ws):
                raise ValueError(f'左ページ y={y:.1f}: 名前のない数字の行')
            continue
        v = {LEFT_KEYS[i]: n for i, n in assign_columns(ws, la, COL_TOL, name).items()}
        for j, (yy, rws) in enumerate(right):
            if abs(yy - y) < ROW_TOL:
                used.add(j)
                v.update({RIGHT_KEYS[i]: n for i, n in assign_columns(rws, ra, COL_TOL, name).items()})
        table.append((name, v))
    for j, (yy, rws) in enumerate(right):
        if j not in used and any(is_number(w[4]) for w in rws):
            raise ValueError(f'右ページ y={yy:.1f}: 左ページのどの行にも合わない数字の行')
    return table


def validate(table, major=None):
    """合計の確かめ。結果を文字列の一覧で返し、合わなければ ValueError を出す。"""
    (total_name, total), body = table[0], table[1:]
    if total_name != TOTAL_NAME:
        raise ValueError(f'最初の行が {total_name}（{TOTAL_NAME} のはず）')
    check_total(TOTAL_NAME, total, body, PENAL_KEYS)
    parts = penal_structure()
    for name, v in table:
        check_breakdown(name, v, parts)
    log = [
        f'列ごとの市町村の合計 = 刑法犯総数の行: {len(PENAL_KEYS)} 列すべて一致（刑法犯総数 {total["total"]}）',
        f'各行の小計 = 内訳の合計、刑法犯総数 = 包括罪種の小計の合計: {len(table)} 行すべて一致',
    ]
    if major is not None:
        mtypes = major['types']
        got = {name: [v.get(MAJOR_KEYS[t], 0) for t in mtypes] for name, v in body}
        want = {c['city']: c['counts'] for c in major['cities']}
        if got != want:
            diff = sorted(n for n in set(got) | set(want) if got.get(n) != want.get(n))
            raise ValueError(f'重要犯罪が major_crimes.json と違う: {diff}')
        log.append(f'重要犯罪 6 種が major_crimes.json と一致: {len(want)} 市町村')
    return log


def build(table, first_pdf_page):
    body = table[1:]
    return {
        'year': 2024,
        'measure': '認知件数',
        'source': {
            'name': '沖縄県警察「令和６年犯罪統計書」10 刑法犯 罪種別 市町村別 認知件数',
            'url': 'https://www.police.pref.okinawa.jp/docs/2025103000014/',
            'pdf': 'https://www.police.pref.okinawa.jp/docs/2025103000014/file_contents/R7_01_10_.pdf',
            'pages': '234〜235',
            'pdf_pages': f'{first_pdf_page}〜{first_pdf_page + 1}',
            'note': '空欄は 0。不明は発生した市町村が分からないもの。',
        },
        'types': types_json(PENAL_TYPES),
        'total': {'name': table[0][0], 'counts': [table[0][1].get(k, 0) for k in PENAL_KEYS]},
        'cities': [{'city': n, 'counts': [v.get(k, 0) for k in PENAL_KEYS]} for n, v in body],
    }


def main():
    pdf, first, dest = sys.argv[1], int(sys.argv[2]), sys.argv[3]
    major = None
    if len(sys.argv) > 4:
        with open(sys.argv[4], encoding='utf-8') as f:
            major = json.load(f)
    left, right = read_pages(pdf, first, first + 1)
    table = extract(left, right)
    for line in validate(table, major):
        print('OK', line)
    data = build(table, first)
    write_json(dest, data)
    print(f'{dest}: {len(data["cities"])} 行・{len(PENAL_KEYS)} 列')


if __name__ == '__main__':
    main()
