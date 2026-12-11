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
