import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import build  # noqa: E402


class ParseDate(unittest.TestCase):
    def test_slash_format_without_zero_padding(self):
        self.assertEqual(build.parse_date("2025/1/5"), "2025-01-05")

    def test_hyphen_format(self):
        self.assertEqual(build.parse_date("2025-12-01"), "2025-12-01")

    def test_compact_format_used_in_2024_files(self):
        self.assertEqual(build.parse_date("20240926"), "2024-09-26")

    def test_unknown_returns_none(self):
        self.assertIsNone(build.parse_date("不明"))
        self.assertIsNone(build.parse_date(""))


class ParseHour(unittest.TestCase):
    def test_zero_padded_and_plain(self):
        self.assertEqual(build.parse_hour("09"), 9)
        self.assertEqual(build.parse_hour("9"), 9)
        self.assertEqual(build.parse_hour("23"), 23)

    def test_unknown_returns_none(self):
        self.assertIsNone(build.parse_hour("不明"))

    def test_hour_block_splits_day_into_four(self):
        self.assertEqual([build.hour_block(h) for h in (0, 5, 6, 11, 12, 17, 18, 23)], [0, 0, 1, 1, 2, 2, 3, 3])


class SplitTown(unittest.TestCase):
    def test_fullwidth_chome(self):
        self.assertEqual(build.split_town("丸の内１丁目"), ("丸の内", 1))

    def test_two_digit_chome(self):
        self.assertEqual(build.split_town("西新宿１２丁目"), ("西新宿", 12))

    def test_space_between_old_village_and_town_is_removed(self):
        self.assertEqual(build.split_town("首里\u3000石嶺町４丁目"), ("首里石嶺町", 4))

    def test_town_candidates_try_aza_prefix_and_small_aza(self):
        self.assertEqual(build.town_candidates("平良字下里"), ["平良字下里", "字平良字下里", "下里"])
        self.assertEqual(build.town_candidates("宇地泊"), ["宇地泊", "字宇地泊"])

    def test_no_chome(self):
        self.assertEqual(build.split_town("宇田川町"), ("宇田川町", None))


class MoonIllumination(unittest.TestCase):
    def test_known_full_moon_is_bright(self):
        # 2025-11-05 was a full moon
        self.assertGreater(build.moon_illumination("2025-11-05"), 0.95)

    def test_known_new_moon_is_dark(self):
        # 2025-11-20 was a new moon
        self.assertLess(build.moon_illumination("2025-11-20"), 0.05)


class ReadCsvText(unittest.TestCase):
    def test_utf8_with_bom(self):
        self.assertEqual(build.decode_csv("\ufeff罪名,手口\n".encode("utf-8")), "罪名,手口\n")

    def test_shift_jis(self):
        self.assertEqual(build.decode_csv("罪名,手口\n".encode("cp932")), "罪名,手口\n")


class Region(unittest.TestCase):
    def test_islands_use_their_own_weather(self):
        self.assertEqual(build.region_of("石垣市"), "yaeyama")
        self.assertEqual(build.region_of("竹富町"), "yaeyama")
        self.assertEqual(build.region_of("宮古島市"), "miyako")

    def test_main_island_uses_naha(self):
        self.assertEqual(build.region_of("那覇市"), "hontou")
        self.assertEqual(build.region_of("北谷町"), "hontou")


class AddressApiName(unittest.TestCase):
    def test_towns_and_villages_get_their_county(self):
        self.assertEqual(build.address_api_name("北谷町"), "中頭郡北谷町")
        self.assertEqual(build.address_api_name("竹富町"), "八重山郡竹富町")

    def test_cities_stay_as_is(self):
        self.assertEqual(build.address_api_name("那覇市"), "那覇市")


class MonthDays(unittest.TestCase):
    def test_december_has_31_days(self):
        days = build.month_days("2025-12")
        self.assertEqual(len(days), 31)
        self.assertEqual(days[-1], "2025-12-31")


class PoissonFit(unittest.TestCase):
    def test_recovers_known_coefficients(self):
        import numpy as np

        rng = np.random.default_rng(0)
        n = 4000
        x = rng.normal(size=(n, 2))
        X = np.column_stack([np.ones(n), x])
        beta = np.array([1.5, 0.3, -0.2])
        y = rng.poisson(np.exp(X @ beta))
        b, se = build.fit_poisson(X, y)
        np.testing.assert_allclose(b, beta, atol=0.05)
        self.assertTrue((se > 0).all())


if __name__ == "__main__":
    unittest.main()


JMA_SAMPLE = """<table id='tablefix1' class='data2_s'>
<tr><th>日</th><th>気圧(hPa)</th></tr>
<tr><th>現地</th></tr>
<tr><th>平均</th></tr>
<tr><th>1時間</th></tr>
<tr class="mtx" style="text-align:right;"><td style="white-space:nowrap"><div class="a_print"><a href='x'>1</a></div></td><td>1020.0</td><td>1026.0</td><td>12.5</td><td>3.0</td><td>1.0</td><td>17.4</td><td>19.8</td><td>15.4</td></tr>
<tr class="mtx" style="text-align:right;"><td>2</td><td>1019.3</td><td>1025.2</td><td>--</td><td>--</td><td>--</td><td>17.9</td><td>19.4 )</td><td>16.7</td></tr>
<tr class="mtx" style="text-align:right;"><td>3</td><td>1019.3</td><td>1025.2</td><td>4.5 ]</td><td>--</td><td>--</td><td>17.9</td><td>×</td><td>16.7</td></tr>
</table>"""


class JmaDaily(unittest.TestCase):
    def test_reads_rain_total_and_max_temperature_per_day(self):
        d = build.parse_jma_daily(JMA_SAMPLE, 2023, 1)
        self.assertEqual(d["2023-01-01"], {"precip": 12.5, "tmax": 19.8})

    def test_no_rain_mark_is_zero_and_quasi_normal_value_is_kept(self):
        d = build.parse_jma_daily(JMA_SAMPLE, 2023, 1)
        self.assertEqual(d["2023-01-02"], {"precip": 0.0, "tmax": 19.4})

    def test_insufficient_or_missing_values_become_none(self):
        d = build.parse_jma_daily(JMA_SAMPLE, 2023, 1)
        self.assertEqual(d["2023-01-03"], {"precip": None, "tmax": None})

    def test_cell_marks(self):
        self.assertEqual(build.jma_value("0.0"), 0.0)
        self.assertEqual(build.jma_value("--"), 0.0)
        self.assertEqual(build.jma_value("21.3 )"), 21.3)
        self.assertIsNone(build.jma_value("4.5 ]"))
        self.assertIsNone(build.jma_value("×"))
        self.assertIsNone(build.jma_value("///"))
        self.assertIsNone(build.jma_value(""))


class MissingWeather(unittest.TestCase):
    W = {
        "2025-12-09": {"precip": 3.0, "tmax": 23.0},
        "2025-12-10": {"precip": None, "tmax": 24.4},
        "2025-12-11": {"precip": 0.0, "tmax": None},
    }

    def test_complete_only_when_both_values_exist(self):
        self.assertTrue(build.weather_complete(self.W["2025-12-09"]))
        self.assertFalse(build.weather_complete(self.W["2025-12-10"]))
        self.assertFalse(build.weather_complete(self.W["2025-12-11"]))

    def test_missing_rain_is_treated_as_no_rain_and_reported(self):
        f, missing = build.day_features_filled("2025-12-10", self.W, tmax_fill=22.0)
        self.assertEqual((f["rain"], f["heavy"], f["tmax"]), (0.0, 0.0, 24.4))
        self.assertEqual(missing, ["precip"])

    def test_missing_temperature_uses_given_fill_and_is_reported(self):
        f, missing = build.day_features_filled("2025-12-11", self.W, tmax_fill=22.0)
        self.assertEqual(f["tmax"], 22.0)
        self.assertEqual(missing, ["tmax"])

    def test_complete_day_reports_nothing(self):
        f, missing = build.day_features_filled("2025-12-09", self.W, tmax_fill=22.0)
        self.assertEqual((f["rain"], missing), (1.0, []))


class NgsiIncident(unittest.TestCase):
    BASE = {"type": "zitensyatou", "city": "那覇市", "town": "牧志１丁目", "date": "2025-12-05", "hour": 19,
            "place": "道路上", "placeDetail": "駐車（輪）場", "lock": "施錠せず", "station": "那覇"}

    def test_includes_place_detail_and_lock(self):
        e = build.ngsi_incident(1, self.BASE, None)
        self.assertEqual(e["placeDetail"]["value"], "駐車（輪）場")
        self.assertEqual(e["lockStatus"]["value"], "施錠せず")

    def test_unknown_values_are_left_out_not_null(self):
        r = dict(self.BASE, hour=None, date=None, placeDetail=None, lock=None)
        e = build.ngsi_incident(2, r, None)
        for k in ("occurredHour", "occurredDate", "placeDetail", "lockStatus"):
            self.assertNotIn(k, e)
        self.assertNotIn(None, [v.get("value") for v in e.values() if isinstance(v, dict)])

    def test_blank_lock_in_existing_column_is_kept_as_unknown(self):
        e = build.ngsi_incident(3, dict(self.BASE, lock=""), None)
        self.assertEqual(e["lockStatus"]["value"], "不明")


class BacktestMonths(unittest.TestCase):
    def test_six_months_end_with_test_month_and_train_until_previous_month_end(self):
        self.assertEqual(build.backtest_months("2025-12", 6), [
            ("2025-07", "2025-06-30"),
            ("2025-08", "2025-07-31"),
            ("2025-09", "2025-08-31"),
            ("2025-10", "2025-09-30"),
            ("2025-11", "2025-10-31"),
            ("2025-12", "2025-11-30"),
        ])

    def test_crosses_year_boundary(self):
        self.assertEqual(build.backtest_months("2025-02", 3), [
            ("2024-12", "2024-11-30"),
            ("2025-01", "2024-12-31"),
            ("2025-02", "2025-01-31"),
        ])
