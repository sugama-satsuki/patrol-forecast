"""犯罪統計書の PDF から表を読むための共通の部品。

pdftotext -bbox が出す単語の座標（xMin, yMin, xMax, yMax）を使う。
- 単語を行にまとめる（行の中心の y が近いものを同じ行にする）
- 数字を列に割り当てる（数字の右端の x がいちばん近い列にする）
- 合計が合うかを確かめる（合わなければ ValueError を出す）
空欄は 0 として扱う（統計書では 0 の欄を空けて印刷している）。
"""
import json
import re
import subprocess
import tempfile

NUM = re.compile(r'[0-9][0-9,]*')
WORD = re.compile(r'xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<')

# 刑法犯の罪種。key・印刷された名前・包括罪種・小計かどうか。
PENAL_TYPES = [
    ('total', '刑法犯総数', None, True),
    ('heinous', '凶悪犯計', '凶悪犯', True),
    ('murder', '殺人', '凶悪犯', False),
    ('robbery', '強盗', '凶悪犯', False),
    ('arson', '放火', '凶悪犯', False),
    ('rape', '不同意性交等', '凶悪犯', False),
    ('violent', '粗暴犯計', '粗暴犯', True),
    ('unlawful_assembly', '凶器準備集合', '粗暴犯', False),
    ('assault', '暴行', '粗暴犯', False),
    ('injury', '傷害', '粗暴犯', False),
    ('intimidation', '脅迫', '粗暴犯', False),
    ('extortion', '恐喝', '粗暴犯', False),
    ('theft', '窃盗犯計', '窃盗犯', True),
    ('burglary', '侵入盗', '窃盗犯', False),
    ('vehicle_theft', '乗り物盗', '窃盗犯', False),
    ('non_burglary', '非侵入盗', '窃盗犯', False),
    ('intellectual', '知能犯計', '知能犯', True),
    ('fraud', '詐欺', '知能犯', False),
    ('embezzlement', '横領', '知能犯', False),
    ('forgery', '偽造', '知能犯', False),
    ('bribery', '汚職', '知能犯', False),
    ('breach_of_trust', '背任', '知能犯', False),
    ('moral', '風俗犯計', '風俗犯', True),
    ('gambling', '賭博', '風俗犯', False),
    ('sexual_assault', '不同意わいせつ', '風俗犯', False),
    ('indecency_other', 'わいせつその他', '風俗犯', False),
    ('voyeurism', '性的姿態撮影等処罰法', '風俗犯', False),
    ('other', 'その他の刑法犯計', 'その他の刑法犯', True),
    ('lost_property', '占有離脱物横領', 'その他の刑法犯', False),
    ('obstruction', '公務執行妨害', 'その他の刑法犯', False),
    ('trespass', '住居侵入', 'その他の刑法犯', False),
    ('vandalism', '器物損壊', 'その他の刑法犯', False),
    ('kidnapping', '略取誘拐・人身売買', 'その他の刑法犯', False),
    ('other_misc', 'その他', 'その他の刑法犯', False),
]
PENAL_KEYS = [t[0] for t in PENAL_TYPES]


def types_json(types):
    """罪種の一覧を JSON に書く形 [{key, label, group, subtotal}] にする。"""
    return [{'key': k, 'label': l, 'group': g, 'subtotal': s} for k, l, g, s in types]


def penal_structure(types=PENAL_TYPES):
    """小計の key → その内訳の key の一覧。総数は包括罪種の小計の一覧になる。"""
    parts = {}
    for k, _, g, sub in types:
        if g is None:
            continue
        head = next(kk for kk, _, gg, s in types if gg == g and s)
        if sub:
            parts.setdefault(types[0][0], []).append(k)
        else:
            parts.setdefault(head, []).append(k)
    return parts


def is_number(text):
    return NUM.fullmatch(text) is not None


def to_int(text):
    return int(text.replace(',', ''))


def parse_bbox(html):
    """pdftotext -bbox の HTML を、ページごとの単語 (x0, y0, x1, y1, text) の一覧にする。"""
    return [
        [(float(a), float(b), float(c), float(d), w) for a, b, c, d, w in WORD.findall(page)]
        for page in html.split('<page ')[1:]
    ]


def read_pages(pdf, first, last):
    """PDF の first〜last ページ（1 始まり）の単語を読む。"""
    with tempfile.NamedTemporaryFile(suffix='.html') as f:
        subprocess.run(['pdftotext', '-f', str(first), '-l', str(last), '-bbox', pdf, f.name], check=True)
        with open(f.name, encoding='utf-8') as g:
            return parse_bbox(g.read())


def rotate_ccw_page(words, height):
    """下から上へ読む向き（反時計回りに 90 度回した）のページを、ふつうの向きの座標に直す。

    文字の進む向きが x、行が y になる。単語の終わり（元の yMin）が右端 x1 になる。
    """
    return [(height - y1, x0, height - y0, x1, w) for x0, y0, x1, y1, w in words]


def group_rows(words, tol):
    """中心の y が tol 未満の差の単語を同じ行にまとめる。[(中心 y, [単語…])] を y の順に返す。"""
    rows = []
    for w in sorted(words, key=lambda t: (t[1] + t[3]) / 2):
        yc = (w[1] + w[3]) / 2
        if rows and abs(rows[-1][0] - yc) < tol:
            rows[-1][1].append(w)
        else:
            rows.append((yc, [w]))
    return [(yc, sorted(ws)) for yc, ws in rows]


def cluster(values, tol):
    """近い値（隣との差が tol 未満）をまとめ、まとまりの平均を小さい順に返す。"""
    out = []
    for v in sorted(values):
        if out and v - out[-1][-1] < tol:
            out[-1].append(v)
        else:
            out.append([v])
    return [sum(c) / len(c) for c in out]


def assign_columns(words, anchors, tol, where=''):
    """数字の単語を、右端の x がいちばん近い列に割り当てる。{列の番号: 値} を返す。

    どの列にも近くない数字や、同じ列に 2 つ入る数字があれば ValueError を出す。
    """
    out = {}
    for word in words:
        x1, w = word[2], word[4]
        if not is_number(w):
            continue
        i = min(range(len(anchors)), key=lambda j: abs(anchors[j] - x1))
        if abs(anchors[i] - x1) >= tol:
            raise ValueError(f'{where}: 数字 {w}（右端 {x1:.1f}）がどの列にも合わない')
        if i in out:
            raise ValueError(f'{where}: 列 {i} に数字が 2 つある（{out[i]} と {w}）')
        out[i] = to_int(w)
    return out


def check_breakdown(name, values, parts):
    """1 行の中で、小計が内訳の合計と合うかを確かめる。parts は penal_structure の形。"""
    for head, keys in parts.items():
        s = sum(values.get(k, 0) for k in keys)
        if s != values.get(head, 0):
            raise ValueError(f'{name}: {head} {values.get(head, 0)} ≠ 内訳の合計 {s}')


def check_total(total_name, total, rows, keys):
    """列ごとに、各行の合計が合計行と合うかを確かめる。rows は [(名前, {key: 値})]。"""
    for k in keys:
        s = sum(v.get(k, 0) for _, v in rows)
        if s != total.get(k, 0):
            raise ValueError(f'{total_name}・{k}: 行の合計 {s} ≠ {total_name} {total.get(k, 0)}')


def write_json(dest, data):
    """indent 付きで JSON を書く。数字だけの配列は 1 行にまとめる。"""
    text = json.dumps(data, ensure_ascii=False, indent=1)
    text = re.sub(r'\[\s*(-?\d+(?:,\s*-?\d+)*)\s*\]', lambda m: '[' + ','.join(re.split(r',\s*', m.group(1))) + ']', text)
    with open(dest, 'w', encoding='utf-8') as f:
        f.write(text + '\n')
