"""沖縄県警察「犯罪統計書」の「窃盗 手口別 交番・駐在所別 認知件数（警察署別）」を取り出す。

使い方: python3 -I scripts/extract_theft_methods.py <統計書.pdf> <最初の PDF ページ> <最後の PDF ページ> <出力.json> \
            <koban_counts.json> <penal_by_city.json>
表のページは横向き（下から上へ読む）に印刷されているので、座標をふつうの向きに直してから読む。
1 ページに表のまとまり（ブロック）が 1 つか 2 つあり、それぞれ「手口」の見出しで始まる。
ブロックは「侵入盗＋乗り物盗」の組か「非侵入盗」の組のどちらか。
列はブロックごとに、手口名の文字の位置から決める（数字の右端は手口名の中心から一定の距離にある）。
2 つの組を警察署・交番・駐在所の名前で合わせ、1 本の列の並びにまとめる。
確かめること: ブロックごとに交番・駐在所の合計が刑法犯総数の行と合う／各組の総数が内訳の合計と合う／
侵入盗・乗り物盗・非侵入盗の総数が koban_counts.json の同じ署・同じ交番・駐在所の値と合う／
全警察署の合計が penal_by_city.json の県全体の値と合う。
"""
import json
import os
import statistics
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import extract_koban as kb  # noqa: E402
from pdf_table import (  # noqa: E402
    assign_columns, check_breakdown, check_total, group_rows, is_number, read_pages, write_json,
)

BURGLARY, VEHICLE, NON_BURGLARY = '侵入盗', '乗り物盗', '非侵入盗'
# 手口。key・印刷された名前・組・総数かどうか。
METHODS = [
    ('burglary_total', '総数', BURGLARY, True),
    ('empty_house', '空き巣', BURGLARY, False),
    ('night_burglary', '忍込み', BURGLARY, False),
    ('occupied_house', '居空き', BURGLARY, False),
    ('atm_break', 'ＡＴＭ破り', BURGLARY, False),
    ('safe_break', '金庫破り', BURGLARY, False),
    ('hotel', '旅館荒し', BURGLARY, False),
    ('government_office', '官公署荒し', BURGLARY, False),
    ('school', '学校荒し', BURGLARY, False),
    ('hospital', '病院荒らし', BURGLARY, False),
    ('gas_station', '給油所荒し', BURGLARY, False),
    ('office', '事務所荒し', BURGLARY, False),
    ('shop_after_hours', '出店荒し', BURGLARY, False),
    ('factory', '工場荒し', BURGLARY, False),
    ('locker_room', '更衣室荒し', BURGLARY, False),
    ('warehouse', '倉庫荒し', BURGLARY, False),
    ('burglary_other', 'その他', BURGLARY, False),
    ('vehicle_total', '総数', VEHICLE, True),
    ('car_key', '自動車盗（キーあり）', VEHICLE, False),
    ('car_no_key', '自動車盗（キーなし）', VEHICLE, False),
    ('motorcycle_key', 'オートバイ盗（キーあり）', VEHICLE, False),
    ('motorcycle_no_key', 'オートバイ盗（キーなし）', VEHICLE, False),
    ('bicycle_locked', '自転車盗（施錠あり）', VEHICLE, False),
    ('bicycle_unlocked', '自転車盗（施錠なし）', VEHICLE, False),
    ('non_burglary_total', '総数', NON_BURGLARY, True),
    ('shopping', '買物盗', NON_BURGLARY, False),
    ('visiting', '訪問盗', NON_BURGLARY, False),
    ('withdrawal', '払出盗', NON_BURGLARY, False),
    ('atm_target', 'ＡＴＭねらい', NON_BURGLARY, False),
    ('counter', '窓口ねらい', NON_BURGLARY, False),
    ('en_route', '途中ねらい', NON_BURGLARY, False),
    ('indoor', '室内ねらい', NON_BURGLARY, False),
    ('guest_room', '客室ねらい', NON_BURGLARY, False),
    ('hospital_room', '病室ねらい', NON_BURGLARY, False),
    ('snatching', 'ひったくり', NON_BURGLARY, False),
    ('pickpocket', 'すり', NON_BURGLARY, False),
    ('unattended', '置引き', NON_BURGLARY, False),
    ('sleeping_person', '仮睡者ねらい', NON_BURGLARY, False),
    ('car_break_in_locked', '車上ねらい（施錠あり）', NON_BURGLARY, False),
    ('car_break_in_unlocked', '車上ねらい（施錠なし）', NON_BURGLARY, False),
    ('car_parts', '部品ねらい', NON_BURGLARY, False),
    ('changing_room', '脱衣場ねらい', NON_BURGLARY, False),
    ('vending_machine', '自販機ねらい', NON_BURGLARY, False),
    ('underwear', '色情ねらい', NON_BURGLARY, False),
    ('construction_site', '工事場ねらい', NON_BURGLARY, False),
    ('shoplifting', '万引き', NON_BURGLARY, False),
    ('workplace', '職場ねらい', NON_BURGLARY, False),
    ('cohabitant', '同居ねらい', NON_BURGLARY, False),
    ('non_burglary_other', 'その他', NON_BURGLARY, False),
]
METHOD_KEYS = [m[0] for m in METHODS]
GROUP_TOTAL = {g: k for k, _, g, s in METHODS if s}
GROUP_KEYS = {g: [k for k, _, gg, _ in METHODS if gg == g] for g in GROUP_TOTAL}
LABELS = {k: l for k, l, _, _ in METHODS}
# koban_counts.json の窃盗犯の内訳 key と、この表の組の総数の key。
PENAL_GROUP_KEYS = {'burglary': 'burglary_total', 'vehicle_theft': 'vehicle_total', 'non_burglary': 'non_burglary_total'}

BLOCK_MARK = '手口'
TOTAL_NAME = '刑法犯総数'
LABEL_ROW_TOL = 1
COL_TOL = 6
GRID_TOL = 3
OFFSET_RANGE = (5, 20)
PAREN = set('（）()')


def label_chars(label):
    """手口名の文字の数え上げ（かっこと空白は除く）。縦書きの見出しの文字の並び順に左右されずに比べるため。"""
    return Counter(c for c in label if c not in PAREN and not c.isspace())


def label_cells(words, methods=METHODS):
    """見出しの単語（ふつうの向きの座標）を、手口ごとのまとまりにする。

    見出しは縦書きで 1〜4 行に分かれる。中心の x が近い単語を 1 行にし、x の順に行を足していき、
    たまった文字が手口名のどれかの文字とちょうど同じになったら 1 つの手口とする。
    [(中心 x（行の中心の平均）, 文字の数え上げ)] を x の順に返す。どの手口名にもならなければ ValueError。
    """
    known = [label_chars(m[1]) for m in methods]
    lines = group_rows([(w[1], w[0], w[3], w[2], w[4]) for w in words], LABEL_ROW_TOL)
    cells = []
    xs, chars = [], Counter()
    for xc, ws in lines:
        xs.append(xc)
        chars.update(label_chars(''.join(w[4] for w in ws)))
        if chars in known:
            cells.append((sum(xs) / len(xs), chars))
            xs, chars = [], Counter()
    if xs:
        raise ValueError(f'知らない手口名: {"".join(sorted(chars.elements()))}')
    return cells


def match_methods(cells, methods=METHODS):
    """まとまりの文字を手口名と比べ、手口の key の一覧にする。

    「総数」と「その他」は組ごとにあるので、総数は次の手口の組、その他は前の手口の組とする。
    組の総数が無い・同じ手口が 2 回出る・並びが違うときは ValueError。
    印刷されていない手口（ほかの署の表にはある手口）があってもよい。
    """
    cands = [[m for m in methods if label_chars(m[1]) == chars] for _, chars in cells]
    for c, (_, chars) in zip(cands, cells):
        if not c:
            raise ValueError(f'知らない手口名: {"".join(sorted(chars.elements()))}')
    groups = [c[0][2] if len({m[2] for m in c}) == 1 else None for c in cands]
    for i in range(1, len(groups)):
        if groups[i] is None and cands[i][0][1] == 'その他':
            groups[i] = groups[i - 1]
    for i in reversed(range(len(groups) - 1)):
        if groups[i] is None:
            groups[i] = groups[i + 1]
    keys = []
    for c, g in zip(cands, groups):
        m = [m for m in c if m[2] == g]
        if len(m) != 1:
            raise ValueError(f'手口の組が決まらない: {c[0][1]}')
        keys.append(m[0][0])
    if len(set(keys)) != len(keys):
        raise ValueError(f'同じ手口が 2 回ある: {keys}')
    order = [m[0] for m in methods]
    for g in {m[2] for m in methods if m[0] in keys}:
        got = [k for k in keys if k in GROUP_KEYS[g]]
        if got[0] != GROUP_TOTAL[g] or got != sorted(got, key=order.index):
            raise ValueError(f'{g} の手口の並びが違う: {got}')
    return keys


def grid(centers, tol=GRID_TOL):
    """手口名の中心から、等間隔の列の位置を決める。

    見出しの列は等間隔に並ぶ。間隔は隣どうしの差の中央値、起点は中央値で決めるので、
    1 つの見出しが印刷でずれていても列の位置は動かない。
    (列の位置の一覧, 列の位置から tol 以上ずれた見出しの番号の一覧) を返す。
    """
    step = statistics.median(b - a for a, b in zip(centers, centers[1:]))
    start = statistics.median(c - i * step for i, c in enumerate(centers))
    cols = [start + i * step for i in range(len(centers))]
    return cols, [i for i, (c, g) in enumerate(zip(centers, cols)) if abs(c - g) >= tol]


def number_offset(blocks):
    """数字の右端と、その左の列の位置との距離（全ブロックの中央値）。blocks は [(単語, 列の位置)]。"""
    ds = []
    for words, cols in blocks:
        for w in words:
            if is_number(w[4]) and not w[5]:
                ds += [w[2] - c for c in cols if OFFSET_RANGE[0] < w[2] - c < OFFSET_RANGE[1]][:1]
    if not ds:
        raise ValueError('数字と手口名の距離が測れない')
    return statistics.median(ds)


def split_blocks(words):
    """ページの単語（ふつうの向きの座標）を「手口」の見出しごとのブロックに分ける。

    ブロックの範囲は、その「手口」の上端から次の「手口」の上端の手前まで（y はふつうの向きでの行の位置）。
    [(警察署名か None, ブロックの単語)] を返す。警察署名はそのブロックより前で最後に出たもの。
    """
    marks = sorted(w[1] for w in words if w[4] == BLOCK_MARK)
    out = []
    for i, top in enumerate(marks):
        bottom = marks[i + 1] if i + 1 < len(marks) else float('inf')
        block = [w for w in words if top - 2 <= w[1] < bottom - 2]
        before = [w for w in words if w[1] < top - 2 and w[4].endswith('警察署')]
        out.append((max(before, key=lambda w: w[1])[4] if before else None, block))
    return out


def block_labels(block):
    """ブロックの見出しの単語（手口名）を取り出す。組の名前（侵入盗など）の列と名前の欄は除く。"""
    mark = next(w for w in block if w[4] == BLOCK_MARK)
    total = next(w for w in block if w[4] == TOTAL_NAME)
    return [
        w for w in block
        if not w[5] and not is_number(w[4]) and w[1] > mark[1] + 2 and w[3] < total[1]
    ]


def parse_blocks(pages):
    """全ページからブロックを読む。

    [(警察署名, 印刷された手口の key, 刑法犯総数の値, [(交番・駐在所名, 値)])] と、
    数字の右端と列の位置との距離・ずれていた見出しの一覧を返す。
    """
    raw = []
    shifted = []
    station = None
    for i, page in enumerate(pages):
        for st, block in split_blocks(kb.normalize(page)):
            station = st or station
            where = f'{i + 1} ページ目'
            if station is None:
                raise ValueError(f'{where}: 警察署名より前にブロックがある')
            cells = label_cells(block_labels(block))
            keys = match_methods(cells)
            cols, off = grid([c for c, _ in cells])
            shifted += [f'{where} {station} {LABELS[keys[j]]}' for j in off]
            raw.append((where, station, block, cols, keys))
    offset = number_offset([(b, c) for _, _, b, c, _ in raw])
    out = []
    for where, station, block, cols, keys in raw:
        parsed = kb.parse_page(block, [c + offset for c in cols], keys, where, station=station, col_tol=COL_TOL)
        if len(parsed) != 1:
            raise ValueError(f'{where} {station}: ブロックの中の刑法犯総数の行が {len(parsed)} 個')
        name, total, koban = parsed[0]
        out.append((name, keys, total, koban))
    return out, offset, shifted


def block_groups(keys):
    return [g for g in GROUP_TOTAL if GROUP_TOTAL[g] in keys]


def merge_blocks(blocks):
    """同じ警察署のブロック（組ごと）を、交番・駐在所の名前で合わせて 1 本にまとめる。

    [(警察署名, 印刷された手口の key, 刑法犯総数の値, [(交番・駐在所名, 値)])] と、
    {(警察署, 交番・駐在所): [その行があった組…]} を返す。同じ署で同じ組が 2 回出たら ValueError。
    """
    stations = {}
    covered = {}
    for name, keys, total, koban in blocks:
        st = stations.setdefault(name, {'keys': [], 'total': {}, 'koban': {}})
        for g in block_groups(keys):
            if GROUP_TOTAL[g] in st['keys']:
                raise ValueError(f'{name}: {g} の組が 2 回ある')
        st['keys'] += keys
        st['total'].update(total)
        for kname, v in koban:
            st['koban'].setdefault(kname, {}).update(v)
            covered.setdefault((name, kname), []).extend(block_groups(keys))
    return [(n, s['keys'], s['total'], list(s['koban'].items())) for n, s in stations.items()], covered


def validate_blocks(blocks):
    """ブロックごとに、交番・駐在所の合計 = 刑法犯総数の行、各行で組の総数 = 印刷された内訳の合計。"""
    for name, keys, total, koban in blocks:
        groups = block_groups(keys)
        check_total(f'{name}（{"・".join(groups)}）', total, koban, keys)
        parts = {GROUP_TOTAL[g]: [k for k in GROUP_KEYS[g][1:] if k in keys] for g in groups}
        for kname, v in [(TOTAL_NAME, total)] + koban:
            check_breakdown(f'{name} {kname}', v, parts)


def validate(stations, covered, koban_json, city_json):
    """koban_counts.json・penal_by_city.json と比べる。結果を文字列の一覧で返す。"""
    log = []
    for name, keys, _, _ in stations:
        if block_groups(keys) != list(GROUP_TOTAL):
            raise ValueError(f'{name}: 組が {block_groups(keys)}（3 つそろっていない）')
    ref = {s['station']: s for s in koban_json['stations']}
    pkeys = [t['key'] for t in koban_json['types']]
    if [n for n, *_ in stations] != list(ref):
        raise ValueError(f'警察署の並びが koban_counts.json と違う: {[n for n, *_ in stations]}')
    filled = []
    for name, _, total, koban in stations:
        r = ref[name]
        rk = {k['name']: dict(zip(pkeys, k['counts'])) for k in r['koban']}
        if sorted(n for n, _ in koban) != sorted(rk):
            raise ValueError(f'{name}: 交番・駐在所の名前が koban_counts.json と違う: '
                             f'{sorted(set(n for n, _ in koban) ^ set(rk))}')
        rows = [(TOTAL_NAME, total, dict(zip(pkeys, r['total'])))] + [(n, v, rk[n]) for n, v in koban]
        for kname, v, want in rows:
            for pk, mk in PENAL_GROUP_KEYS.items():
                if v.get(mk, 0) != want[pk]:
                    raise ValueError(f'{name} {kname}: {mk} {v.get(mk, 0)} ≠ koban_counts.json の {pk} {want[pk]}')
        for kname, _ in koban:
            missing = [g for g in GROUP_TOTAL if g not in covered[(name, kname)]]
            if missing:
                filled.append(f'{name} {kname}（{"・".join(missing)}）')
    log.append(f'侵入盗・乗り物盗・非侵入盗の総数 = koban_counts.json の同じ署・同じ交番・駐在所の値: '
               f'{len(stations)} 署・{sum(len(k) + 1 for *_, k in stations)} 行すべて一致')
    if filled:
        log.append(f'組の表に行が無く、koban_counts.json で 0 と確かめて 0 にした交番・駐在所: {"、".join(filled)}')
    want = dict(zip([t['key'] for t in city_json['types']], city_json['total']['counts']))
    sums = {}
    for pk, mk in PENAL_GROUP_KEYS.items():
        s = sum(t.get(mk, 0) for _, _, t, _ in stations)
        if s != want[pk]:
            raise ValueError(f'{mk}: 全警察署の合計 {s} ≠ penal_by_city.json の県全体 {want[pk]}')
        sums[mk] = s
    log.append(f'全警察署の合計 = penal_by_city.json の県全体: 侵入盗 {sums["burglary_total"]}・'
               f'乗り物盗 {sums["vehicle_total"]}・非侵入盗 {sums["non_burglary_total"]}'
               f'（窃盗犯 {sum(sums.values())}、窃盗犯計 {want["theft"]}）')
    return log


# 「６ 窃盗 手口別 認知・検挙件数（警察署別）」の手口名と、この表の手口の key（足し合わせる）。
STATION_TABLE_NAME = '窃盗総数'
STATION_TABLE_GROUPS = {'侵入盗': BURGLARY, '乗り物盗': VEHICLE, '非侵入盗': NON_BURGLARY}
STATION_TABLE_MAP = {
    (BURGLARY, '病院荒し'): ['hospital'],
    (VEHICLE, '自動車盗'): ['car_key', 'car_no_key'],
    (VEHICLE, 'オートバイ盗'): ['motorcycle_key', 'motorcycle_no_key'],
    (VEHICLE, '自転車盗'): ['bicycle_locked', 'bicycle_unlocked'],
    (NON_BURGLARY, '車上ねらい'): ['car_break_in_locked', 'car_break_in_unlocked'],
    (NON_BURGLARY, '自動販売機ねらい'): ['vending_machine'],
    (NON_BURGLARY, 'その他'): ['shopping', 'visiting', 'non_burglary_other'],
}
STATION_TABLE_LABEL_RIGHT = 150
STATION_TABLE_ROW_TOL = 5


def station_table_keys(group, label):
    """警察署別の表の手口名を、この表の手口の key の一覧にする。"""
    if label in STATION_TABLE_GROUPS:
        return [GROUP_TOTAL[STATION_TABLE_GROUPS[label]]]
    if (group, label) in STATION_TABLE_MAP:
        return STATION_TABLE_MAP[(group, label)]
    m = [k for k, l, g, s in METHODS if g == group and l == label and not s]
    if len(m) != 1:
        raise ValueError(f'警察署別の表の手口名が分からない: {group} {label}')
    return m


def parse_station_table(left_words, right_words, stations):
    """「６ 窃盗 手口別 認知・検挙件数（警察署別）」の見開きから、警察署ごとの認知件数を読む。

    列は「窃盗総数」の行の数字の右端で決める（総数・各署の認知・検挙の順）。
    [(組, 手口名, {警察署名: 認知件数})] を返す。stations は署名の並び。
    """
    def rows(words):
        return group_rows(words, STATION_TABLE_ROW_TOL)

    left, right = rows(left_words), rows(right_words)
    start = next(i for i, (_, ws) in enumerate(left)
                 if ''.join(w[4] for w in ws if w[0] < STATION_TABLE_LABEL_RIGHT and not is_number(w[4]))
                 == STATION_TABLE_NAME)
    ly = left[start][0]
    la = [w[2] for w in left[start][1] if is_number(w[4])]
    rstart = next(i for i, (y, ws) in enumerate(right) if abs(y - ly) < STATION_TABLE_ROW_TOL)
    ra = [w[2] for w in right[rstart][1] if is_number(w[4])]
    cols = ['総数'] + list(stations)
    if len(la) + len(ra) != 2 * len(cols):
        raise ValueError(f'警察署別の表の列が {len(la) + len(ra)} 個（{2 * len(cols)} 個のはず）')
    out = []
    group = None
    for y, ws in left[start:]:
        label = ''.join(w[4] for w in ws if w[0] < STATION_TABLE_LABEL_RIGHT and not is_number(w[4]))
        if not label:
            continue
        v = dict(assign_columns(ws, la, 3, label))
        for yy, rws in right[rstart:]:
            if abs(yy - y) < STATION_TABLE_ROW_TOL:
                v.update({i + len(la): n for i, n in assign_columns(rws, ra, 3, label).items()})
        group = STATION_TABLE_GROUPS.get(label, group)
        out.append((group, label, {c: v.get(2 * i, 0) for i, c in enumerate(cols)}))
    return out


def validate_station_table(stations, table):
    """警察署ごとの手口の件数を、警察署別の表と比べる。

    警察署別の表は手口の分け方が粗い（自動車盗のキーあり・なしを分けない等）ので、この表の手口を足して比べる。
    この表に列の無い手口しか当たらない行は、警察署別の表で 0 であることを確かめる。
    """
    ref = {n: (set(keys), t) for n, keys, t, _ in stations}
    rows = 0
    for group, label, counts in table:
        if label == STATION_TABLE_NAME:
            keys = list(GROUP_TOTAL.values())
        else:
            keys = station_table_keys(group, label)
        for n, (printed, t) in ref.items():
            have = [k for k in keys if k in printed]
            if not have:
                if counts[n] != 0:
                    raise ValueError(f'{n} {label}: 警察署別の表は {counts[n]} だが、この表に列が無い')
                continue
            got = sum(t.get(k, 0) for k in have)
            if got != counts[n]:
                raise ValueError(f'{n} {group} {label}: {got} ≠ 警察署別の表 {counts[n]}')
        rows += 1
    return f'警察署ごとの手口の件数 = 「６ 窃盗 手口別 認知・検挙件数（警察署別）」の認知件数: {rows} 手口・{len(ref)} 署すべて一致'


def unprinted(stations):
    """警察署ごとの、表に列が印刷されていない手口の名前。"""
    return {n: [LABELS[k] for k in METHOD_KEYS if k not in keys] for n, keys, _, _ in stations}


def build(stations, first, last):
    printed = {n: set(keys) for n, keys, _, _ in stations}

    def counts(name, v):
        return [v.get(k, 0) if k in printed[name] else None for k in METHOD_KEYS]

    missing = '、'.join(f'{n}は{"・".join(ls)}' for n, ls in unprinted(stations).items() if ls)

    return {
        'year': 2024,
        'measure': '認知件数',
        'source': {
            'name': '沖縄県警察「令和６年犯罪統計書」９ 窃盗 手口別 交番・駐在所別 認知件数（警察署別）',
            'url': 'https://www.police.pref.okinawa.jp/docs/2025103000014/',
            'pdf': 'https://www.police.pref.okinawa.jp/docs/2025103000014/file_contents/R7_01_10_.pdf',
            'pages': f'214〜{214 + last - first}',
            'pdf_pages': f'{first}〜{last}',
            'note': f'空欄は 0。交番・駐在所の「不明」は {kb.UNKNOWN_NOTE}。交番・駐在所の位置は統計書に無い。'
                    '組（侵入盗・乗り物盗／非侵入盗）の表に行が無い交番・駐在所は、刑法犯 罪種別の表（８）で'
                    'その組が 0 件と確かめたうえで 0 としている。'
                    f'null はその警察署の表にその手口の列が印刷されていないもの（{missing}）。0 ではない。'
                    '警察署ごとの件数は「６ 窃盗 手口別 認知・検挙件数（警察署別）」と一致することを確かめている'
                    '（その表は自動車盗などのキーあり・なし、車上ねらいの施錠あり・なしを分けず、'
                    '買物盗・訪問盗をその他に含める）。',
        },
        'methods': [{'key': k, 'label': l, 'group': g, 'subtotal': s} for k, l, g, s in METHODS],
        'stations': [
            {'station': n, 'total': counts(n, t), 'koban': [{'name': kn, 'counts': counts(n, v)} for kn, v in koban]}
            for n, _, t, koban in stations
        ],
    }


def order_like(stations, koban_json):
    """交番・駐在所の並びを koban_counts.json と同じにする。"""
    ref = {s['station']: [k['name'] for k in s['koban']] for s in koban_json['stations']}
    out = []
    for n, g, t, koban in stations:
        d = dict(koban)
        names = ref.get(n, [])
        out.append((n, g, t, [(k, d[k]) for k in names if k in d] + [(k, v) for k, v in koban if k not in names]))
    return out


def main():
    pdf, first, last, station_page, dest, koban_path, city_path = sys.argv[1:8]
    first, last, station_page = int(first), int(last), int(station_page)
    with open(koban_path, encoding='utf-8') as f:
        koban_json = json.load(f)
    with open(city_path, encoding='utf-8') as f:
        city_json = json.load(f)
    blocks, offset, shifted = parse_blocks(read_pages(pdf, first, last))
    print(f'列の位置: 見出しから等間隔に決めた。数字の右端は列の位置から {offset:.1f}')
    if shifted:
        print(f'  列の位置からずれて印刷された見出し（列の位置は等間隔のほうを使う）: {"、".join(shifted)}')
    validate_blocks(blocks)
    print(f'OK ブロックごとに、交番・駐在所の合計 = 刑法犯総数の行、各行で組の総数 = 内訳の合計: '
          f'{len(blocks)} ブロックすべて一致')
    stations, covered = merge_blocks(blocks)
    stations = order_like(stations, koban_json)
    for line in validate(stations, covered, koban_json, city_json):
        print('OK', line)
    left, right = read_pages(pdf, station_page, station_page + 1)
    print('OK', validate_station_table(stations, parse_station_table(left, right, [n for n, *_ in stations])))
    for n, ls in unprinted(stations).items():
        if ls:
            print(f'  {n}: 表に列が無い手口（null にした）: {"・".join(ls)}')
    write_json(dest, build(stations, first, last))
    for n, _, t, koban in stations:
        print(f'  {n}: {len(koban)} 行・窃盗 {sum(t.get(GROUP_TOTAL[g], 0) for g in GROUP_TOTAL)}')


if __name__ == '__main__':
    main()
