import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import build_stats_text as st  # noqa: E402
import extract_koban as kb  # noqa: E402
import extract_penal_by_city as city  # noqa: E402
import pdf_table as t  # noqa: E402


def word(x1, y, text, width=8.0, height=8.0):
    """右端 x1・中心 y の単語（x0, y0, x1, y1, text）。"""
    return (x1 - width, y - height / 2, x1, y + height / 2, text)


def full_row(**values):
    """PENAL_KEYS の全列の値の dict。指定の無い列は 0。"""
    return {k: values.get(k, 0) for k in t.PENAL_KEYS}


class ParseBbox(unittest.TestCase):
    def test_words_per_page(self):
        html = (
            '<page width="595" height="841">'
            '<word xMin="1.5" yMin="2.0" xMax="10.0" yMax="9.0">那覇</word>'
            '<word xMin="20.0" yMin="2.0" xMax="30.25" yMax="9.0">1,234</word>'
            '</page><page width="595" height="841"><word xMin="1" yMin="2" xMax="3" yMax="4">5</word></page>'
        )
        pages = t.parse_bbox(html)
        self.assertEqual(len(pages), 2)
        self.assertEqual(pages[0][1], (20.0, 2.0, 30.25, 9.0, '1,234'))
        self.assertEqual(pages[1][0][4], '5')

    def test_number_is_ascii_digits_with_commas_only(self):
        self.assertTrue(t.is_number('9,578'))
        self.assertFalse(t.is_number('８'))
        self.assertFalse(t.is_number('-'))
        self.assertEqual(t.to_int('9,578'), 9578)


class GroupRows(unittest.TestCase):
    def test_words_within_tolerance_share_a_row(self):
        ws = [word(50, 100.0, 'a'), word(80, 102.0, 'b'), word(50, 120.0, 'c')]
        rows = t.group_rows(ws, 5)
        self.assertEqual([[w[4] for w in r] for _, r in rows], [['a', 'b'], ['c']])

    def test_row_words_are_sorted_left_to_right(self):
        ws = [word(80, 100.0, 'right'), word(30, 100.5, 'left')]
        self.assertEqual([w[4] for w in t.group_rows(ws, 5)[0][1]], ['left', 'right'])


class Cluster(unittest.TestCase):
    def test_close_values_are_averaged(self):
        self.assertEqual(t.cluster([10.0, 10.5, 30.0, 29.5], 2), [10.25, 29.75])


class AssignColumns(unittest.TestCase):
    anchors = [100.0, 130.0, 160.0]

    def test_number_goes_to_column_with_nearest_right_edge(self):
        ws = [word(100.2, 0, '12', width=8), word(159.0, 0, '1,069', width=20), word(40, 0, '那覇')]
        self.assertEqual(t.assign_columns(ws, self.anchors, 3), {0: 12, 2: 1069})

    def test_blank_cell_is_absent(self):
        self.assertEqual(t.assign_columns([word(130, 0, '7')], self.anchors, 3), {1: 7})

    def test_number_between_columns_is_an_error(self):
        with self.assertRaises(ValueError):
            t.assign_columns([word(115, 0, '3')], self.anchors, 3)

    def test_two_numbers_in_one_column_is_an_error(self):
        with self.assertRaises(ValueError):
            t.assign_columns([word(100, 0, '3', width=4), word(99, 0, '4', width=4)], self.anchors, 3)


class RotateCcw(unittest.TestCase):
    def test_end_of_bottom_to_top_text_becomes_right_edge(self):
        x0, y0, x1, y1, w = t.rotate_ccw_page([(184.0, 708.2, 193.0, 727.3, '2331')], 841.89)[0]
        self.assertAlmostEqual(x1, 841.89 - 708.2)
        self.assertAlmostEqual(x0, 841.89 - 727.3)
        self.assertEqual((y0, y1, w), (184.0, 193.0, '2331'))


class PenalStructure(unittest.TestCase):
    def test_total_is_sum_of_six_category_subtotals(self):
        parts = t.penal_structure()
        self.assertEqual(parts['total'], ['heinous', 'violent', 'theft', 'intellectual', 'moral', 'other'])
        self.assertEqual(parts['heinous'], ['murder', 'robbery', 'arson', 'rape'])
        self.assertEqual(len(t.PENAL_KEYS), 34)

    def test_types_json_marks_subtotals(self):
        types = t.types_json(t.PENAL_TYPES)
        self.assertEqual(types[1], {'key': 'heinous', 'label': '凶悪犯計', 'group': '凶悪犯', 'subtotal': True})
        self.assertFalse(types[2]['subtotal'])


class Checks(unittest.TestCase):
    def setUp(self):
        self.ok = full_row(total=3, heinous=1, murder=1, theft=2, burglary=2)

    def test_breakdown_that_adds_up_passes(self):
        t.check_breakdown('那覇市', self.ok, t.penal_structure())

    def test_breakdown_fails_when_subtotal_differs_from_parts(self):
        bad = dict(self.ok, murder=2)
        with self.assertRaises(ValueError):
            t.check_breakdown('那覇市', bad, t.penal_structure())

    def test_breakdown_fails_when_total_differs_from_category_subtotals(self):
        bad = dict(self.ok, total=4)
        with self.assertRaises(ValueError):
            t.check_breakdown('那覇市', bad, t.penal_structure())

    def test_column_sum_fails_when_rows_do_not_add_up_to_total_row(self):
        rows = [('a', {'x': 1}), ('b', {'x': 2})]
        t.check_total('総数', {'x': 3}, rows, ['x'])
        with self.assertRaises(ValueError):
            t.check_total('総数', {'x': 4}, rows, ['x'])


class CityTable(unittest.TestCase):
    def table(self):
        naha = full_row(total=3, heinous=1, murder=1, other=2, kidnapping=2)
        tomi = full_row(total=1, moral=1, sexual_assault=1)
        total = {k: naha[k] + tomi[k] for k in t.PENAL_KEYS}
        return [('刑法犯総数', total), ('那覇市', naha), ('豊見城市', tomi)]

    def major(self, naha_murder=1):
        return {
            'types': ['殺人', '強盗', '放火', '不同意性交等', '略取誘拐・人身売買', '不同意わいせつ'],
            'cities': [
                {'city': '那覇市', 'counts': [naha_murder, 0, 0, 0, 2, 0]},
                {'city': '豊見城市', 'counts': [0, 0, 0, 0, 0, 1]},
            ],
        }

    def test_validate_passes_and_matches_major_crimes(self):
        log = city.validate(self.table(), self.major())
        self.assertIn('major_crimes.json と一致', log[-1])

    def test_validate_fails_when_major_crimes_differ(self):
        with self.assertRaises(ValueError):
            city.validate(self.table(), self.major(naha_murder=2))

    def test_validate_fails_when_a_city_cell_is_off(self):
        table = self.table()
        table[1][1]['kidnapping'] = 1
        table[1][1]['other_misc'] = 1
        with self.assertRaises(ValueError):
            city.validate(table)

    def test_extract_reads_spread_and_joins_rows_by_y(self):
        lx = [120.0 + 20 * i for i in range(16)]
        rx = [60.0 + 20 * i for i in range(18)]
        left = [word(60, 115, '刑'), word(100, 115, '数')]
        left += [word(x, 115, str(i + 1)) for i, x in enumerate(lx)]
        left += [word(60, 130, '那覇市'), word(lx[0], 130, '5'), word(lx[12], 130, '5')]
        right = [word(x, 115, str(i + 1)) for i, x in enumerate(rx)]
        right += [word(rx[0], 131, '7')]
        table = city.extract(left, right)
        self.assertEqual(table[0][0], '刑数')
        self.assertEqual(table[0][1]['other_misc'], 18)
        self.assertEqual(table[1], ('那覇市', {'total': 5, 'theft': 5, 'intellectual': 7}))

    def test_extract_fails_when_total_row_has_a_missing_column(self):
        lx = [120.0 + 20 * i for i in range(15)]
        left = [word(60, 115, '刑')] + [word(x, 115, '1') for x in lx]
        right = [word(60.0 + 20 * i, 115, '1') for i in range(18)]
        with self.assertRaises(ValueError):
            city.extract(left, right)


class KobanPage(unittest.TestCase):
    keys = ['total', 'a', 'b']
    anchors = [100.0, 130.0, 160.0]

    def w(self, x1, y, text, name=False):
        return word(x1, y, text) + (name,)

    def page(self):
        return [
            self.w(60, 50, '那覇警察署'),
            self.w(40, 70, '刑法犯総数', True), self.w(100, 70, '3'), self.w(130, 70, '1'), self.w(160, 70, '2'),
            self.w(30, 82, '県', True), self.w(45, 82, '庁前', True), self.w(100, 82, '3'), self.w(160, 82, '2'),
            self.w(130, 83, '1'),
            self.w(40, 94, '儀間', True),
            self.w(40, 106, '※', True),
            self.w(60, 118, '豊見城警察署'),
            self.w(40, 130, '刑法犯総数', True), self.w(100, 130, '1'), self.w(130, 130, '1'),
            self.w(40, 142, '不明', True), self.w(100, 142, '1'), self.w(130, 142, '1'),
        ]

    def test_rows_are_grouped_into_stations(self):
        stations = kb.parse_page(self.page(), self.anchors, self.keys, 'p')
        self.assertEqual([s[0] for s in stations], ['那覇警察署', '豊見城警察署'])
        naha = stations[0]
        self.assertEqual(naha[1], {'total': 3, 'a': 1, 'b': 2})
        self.assertEqual(naha[2], [('県庁前', {'total': 3, 'a': 1, 'b': 2}), ('儀間', {})])
        self.assertEqual(stations[1][2], [('不明', {'total': 1, 'a': 1})])

    def test_number_outside_any_station_is_an_error(self):
        page = [self.w(100, 40, '9')] + self.page()
        with self.assertRaises(ValueError):
            kb.parse_page(page, self.anchors, self.keys, 'p')

    def test_validate_fails_when_koban_rows_do_not_add_up_to_station_total(self):
        total = full_row(total=2, theft=2, burglary=2)
        koban = [('県庁前', full_row(total=1, theft=1, burglary=1))]
        with self.assertRaises(ValueError):
            kb.validate([('那覇警察署', total, koban)])
        koban.append(('不明', full_row(total=1, theft=1, burglary=1)))
        self.assertIn('2', kb.validate([('那覇警察署', total, koban)])[-1])

    def test_validate_compares_with_city_table_total(self):
        total = full_row(total=2, theft=2, burglary=2)
        stations = [('那覇警察署', total, [('県庁前', dict(total))])]
        city_json = {'types': t.types_json(t.PENAL_TYPES), 'total': {'counts': [total[k] for k in t.PENAL_KEYS]}}
        kb.validate(stations, city_json)
        city_json['total']['counts'][0] = 3
        with self.assertRaises(ValueError):
            kb.validate(stations, city_json)


class StatsText(unittest.TestCase):
    def test_spaces_between_kanji_are_removed_but_numbers_stay_apart(self):
        self.assertEqual(st.clean_line('  那   覇   市   2,713    31     3  '), '那覇市 2,713 31 3')

    def test_page_number_line_is_dropped(self):
        self.assertEqual(st.clean_page('罪 種\n\n   - 234 -  \n'), ['罪種'])
        self.assertEqual(st.clean_page('－ 52 －'), [])

    def test_numbered_table_title_is_a_heading(self):
        self.assertEqual(st.find_heading(['８ 刑法犯 罪種別 交番・駐在所別 認知件数（警察署別）']),
                         '８刑法犯罪種別交番・駐在所別認知件数（警察署別）')
        self.assertEqual(st.find_heading(['第３表 暴力団犯罪 刑法犯']), '第３表暴力団犯罪刑法犯')

    def test_column_labels_and_sentences_are_not_headings(self):
        self.assertIsNone(st.find_heading(['３ 犯 ４ 犯 ５ 犯 以 上']))
        self.assertIsNone(st.find_heading(['１ この統計書は、犯罪統計規則（昭和40年）等に基づき、県下']))
        self.assertIsNone(st.find_heading(['刑法犯総数 9,578 91']))

    def test_heading_is_carried_to_following_pages(self):
        entries = st.build(['８ 刑法犯 罪種別\n1 2', '1 2 3', ''], [[], [], []], [841.0] * 3)
        self.assertEqual([e['heading'] for e in entries], ['８刑法犯罪種別', '８刑法犯罪種別', None])
        self.assertEqual([e['pdf_page'] for e in entries], [1, 2, 3])

    def test_printed_page_number_is_read_from_page_bottom(self):
        ws = [(278, 809, 283, 820, '-'), (289, 809, 305, 820, '206'), (311, 809, 316, 820, '-')]
        self.assertEqual(st.page_numbers(ws, 841.0), [206])
        high = [(x0, 100, x1, 110, w) for x0, _, x1, _, w in ws]
        self.assertEqual(st.page_numbers(high, 841.0), [])


if __name__ == '__main__':
    unittest.main()
