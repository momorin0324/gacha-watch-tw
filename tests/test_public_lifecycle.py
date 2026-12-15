"""Test scheduled handoffs with the current public examples and isolated edge cases."""

from datetime import datetime
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from publish_public_lifecycle import (ACTIVE_FROM, advance_public_schedule, combine_phases, local_time,
                                      next_gate)


def moment(time):
    return datetime.fromisoformat(f"2026-12-03T{time}+08:00")


# Fixed snapshots of the public announcement fields so these regression tests
# remain valid as the live feed and editorial snapshot advance.
def examples():
    official = "https://www.browndust2.com/zh-tw/news"
    nikke_official = "https://nikke.hotcool.tw/News_detail-251"
    bunnies = "苦甜兔女郎達麗安、酷魅兔女郎艾尼爾"
    return (
        {"games": [], "history": []},
        {"games": {
            "bd2": {
                "for_version": "營運中", "current": "Cheer On! 加油！",
                "next": "3.5 週年", "date": "2026-12-03",
                "status": "12/3 05:50–11:25 預定停服維護；3.5 週年與首批卡池於維護後開放",
                "next_version_source": official,
                "phases": [
                    {"characters": "勝利應援貝那卡", "label": "服裝抽取",
                     "start": "2026-11-19（維護後）", "end": "2026-12-03T05:50:00+08:00"}
                ],
                "special_banners": [
                    {"characters": "最後希望羅安", "label": "服裝抽取",
                     "start": "2026-11-26 08:00", "end": "2026-12-03T05:50:00+08:00"},
                    {"characters": bunnies, "label": "復刻",
                     "start": "2026-11-27 08:00", "end": "2026-12-17 維護前",
                     "banner_image": "https://image.example/bunnies.webp", "weapons": "裝備"}
                ],
                "next_phases": [
                    {"characters": "奇蹟紫羅蘭帕萊特", "start": "2026-12-03（維護後）"},
                    {"characters": "聖誕悠絲緹亞", "start": "2026-12-10 08:00"}
                ]
            },
            "nikke": {
                "for_version": "SKY ON THE ROCK", "next": "A.C.P.U.! HO HO HOLD IT!",
                "date": "2026-12-03", "status": "12/3 10:00～17:00 預計維護，首批招募於維護後開始",
                "next_version_source": nikke_official,
                "special_banners": [
                    {"characters": "紅蓮：弒神", "start": "2026-11-19（維護後）",
                     "end": "2026-11-26T03:59:00+08:00"}
                ],
                "next_phases": [
                    {"characters": "布蕾德：聖誕蛋糕", "start": "2026-12-03（維護後）"},
                    {"characters": "基里", "start": "2026-12-10 05:00"}
                ]
            },
        }},
        {
            "bd2": {"current": "營運中", "source": official, "phases": []},
            "nikke": {"current": "SKY ON THE ROCK", "source": nikke_official,
                      "phases": [{"characters": "思凱", "start": "2026-11-19（維護後）",
                                  "end": "2026-12-03 03:59"}]}
        },
        bunnies,
    )


def view(doc, game):
    return next(g["public_lifecycle"] for g in doc["games"] if g["id"] == game)


class PublicLifecycleTests(unittest.TestCase):
    def test_preliminary_pool_cannot_restore_superseded_schedule(self):
        verified = {"characters": "源千代", "label": "朧月綺影", "start": "2026-12-17（維護後）",
                    "end": "待官方公布", "source": "https://example.com/official", "time_unverified": False}
        preliminary = {"characters": "源千代", "label": "公測第二期", "start_note": "2026-12-17（待核）",
                       "end_note": "2027-01-05（待核）", "source": "https://example.com/placeholder",
                       "time_unverified": True, "banner_image": "https://example.com/portrait.webp"}
        merged = combine_phases([verified], [preliminary])
        self.assertEqual(merged, [{**verified, "banner_image": preliminary["banner_image"]}])
        self.assertEqual(combine_phases(merged, [preliminary]), merged)

    def test_before_gate_archive_at_gate_and_repeat(self):
        doc, snapshot, seed, bunnies = examples()
        self.assertIs(advance_public_schedule(doc, snapshot, seed, moment("11:18:32")), doc)
        result = advance_public_schedule(doc, snapshot, seed, ACTIVE_FROM)
        self.assertEqual(result, advance_public_schedule(result, snapshot, seed, ACTIVE_FROM))
        by_game = {h["game"]: [p["characters"] for p in h["phases"]] for h in result["history"]}
        self.assertEqual(by_game, {"bd2": ["勝利應援貝那卡", "最後希望羅安"], "nikke": ["思凱", "紅蓮：弒神"]})
        self.assertEqual(view(result, "bd2")["special_banners"][0]["characters"], bunnies)
        self.assertEqual(view(result, "bd2")["current"], "3.5 週年")
        self.assertEqual(view(result, "nikke")["current"], "A.C.P.U.! HO HO HOLD IT!")

    def test_scheduled_maintenance_handoffs_and_repeat(self):
        doc, snapshot, seed, bunnies = examples()
        before = advance_public_schedule(doc, snapshot, seed, moment("11:24:59"))
        self.assertEqual(view(before, "bd2")["current"], "3.5 週年")
        self.assertIn("維護中", view(before, "bd2")["version_handoff"]["status"])
        after = advance_public_schedule(before, snapshot, seed, moment("11:25:00"))
        bd2 = view(after, "bd2")
        self.assertEqual(bd2["current"], "3.5 週年")
        self.assertEqual(bd2["next"], "待官方公布")
        self.assertIsNone(bd2["version_start"])
        self.assertEqual(bd2["version_handoff"]["start"], "2026-12-03T05:50:00+08:00")
        self.assertEqual(bd2["phases"][0]["start"], "2026-12-03（維護後）")
        self.assertNotIn("current_version", after["games"][0])
        self.assertEqual(bd2["special_banners"][0]["origin_version"], "Cheer On! 加油！")
        self.assertEqual(bd2["special_banners"][0]["characters"], bunnies)
        self.assertEqual(bd2["special_banners"][0]["weapons"], "裝備")
        self.assertEqual(after, advance_public_schedule(after, snapshot, seed, moment("11:25:00")))
        before_nikke = advance_public_schedule(after, snapshot, seed, moment("16:59:59"))
        self.assertEqual(view(before_nikke, "nikke")["current"], "A.C.P.U.! HO HO HOLD IT!")
        self.assertIn("維護中", view(before_nikke, "nikke")["version_handoff"]["status"])
        after_nikke = advance_public_schedule(before_nikke, snapshot, seed, moment("17:00:00"))
        self.assertEqual(view(after_nikke, "nikke")["current"], "A.C.P.U.! HO HO HOLD IT!")
        self.assertEqual(after_nikke, advance_public_schedule(after_nikke, snapshot, seed, moment("17:00:00")))

    def test_crossover_archives_under_its_original_version(self):
        doc, snapshot, seed, bunnies = examples()
        crossover = snapshot["games"]["bd2"]["special_banners"][1]
        crossover["end"] = "2026-12-03T11:26:00+08:00"
        rollover = advance_public_schedule(doc, snapshot, seed, moment("11:25:00"))
        result = advance_public_schedule(rollover, snapshot, seed, moment("11:26:00"))
        self.assertEqual(view(result, "bd2")["special_banners"], [])
        bd2_history = next(row for row in result["history"] if row["game"] == "bd2")
        self.assertEqual(bd2_history["version"], "Cheer On! 加油！")
        archived = next(p for p in bd2_history["phases"] if p["characters"] == bunnies)
        self.assertEqual(archived["banner_image"], crossover["banner_image"])
        self.assertEqual(archived["weapons"], crossover["weapons"])
        self.assertEqual(result, advance_public_schedule(result, snapshot, seed, moment("11:26:00")))

    def test_undated_silver_second_half_is_preserved_once_after_launch(self):
        release = "https://www.youtube.com/post/launch"
        banner = "https://silverpalace.elementagames.com/zh-tw/newsDetail?id=227"
        version = "1.0「焚盡灰姑娘」"
        start = "2026-12-14T11:00:00+08:00"
        phases = [
            {"label": "上半", "characters": "灰姑娘", "start": start, "source": banner},
            {"label": "下半", "characters": "紅薔薇", "source": banner,
             "weapon_pools": [{"name": "血洗禮之謎", "source": banner}]},
        ]
        doc = {"games": [{"id": "silver", "next_version": {
            "version": version, "start": start, "end": None, "verified": True,
            "source": release, "phases": phases[:1],
        }}]}
        snapshot = {"games": {"silver": {"for_version": "未開服", "next": version,
                                         "date": "2026-12-14", "next_phases": phases}}}
        seed = {"silver": {"current": "未開服", "phases": []}}
        before = advance_public_schedule(doc, snapshot, seed,
                                         datetime.fromisoformat("2026-12-14T10:59:59+08:00"))
        self.assertEqual(view(before, "silver")["current"], "未開服")
        now = datetime.fromisoformat(start)
        opened = advance_public_schedule(before, snapshot, seed, now)
        self.assertEqual(view(opened, "silver")["current"], version)
        self.assertEqual([p["characters"] for p in view(opened, "silver")["phases"]], ["灰姑娘", "紅薔薇"])
        self.assertEqual(view(opened, "silver")["phases"][1]["weapon_pools"], phases[1]["weapon_pools"])
        self.assertEqual(opened, advance_public_schedule(opened, snapshot, seed, now))

    def test_uncertain_first_pool_is_not_replaced_by_second_pool_clock(self):
        self.assertEqual(next_gate({
            "next_phases": [{"start": "2026-12-03（維護後）"}, {"start": "2026-12-10 08:00"}],
            "date": "2026-12-03", "status": "維護時刻待公告",
        }), (None, None))
        self.assertEqual(next_gate({
            "date": "2026-12-03", "next_phases": [{"start": "2026-12-03"}],
        }), (None, None))

    def test_maintenance_start_gate_across_all_games(self):
        for game in ("genshin", "starrail", "zzz", "wuwa", "endfield", "promilia",
                     "silver", "nikke", "nte", "gfl2", "bd2"):
            with self.subTest(game=game):
                row = {"for_version": "old", "next": "new", "date": "2026-12-03",
                       "status": "改版維護",
                       "next_version_maintenance_start": moment("14:00:00").isoformat(),
                       "next_version_maintenance_end": moment("15:00:00").isoformat(),
                       "next_version_start": moment("15:15:00").isoformat(),
                       "next_phases": [{"characters": "新角色", "start": moment("15:15:00").isoformat()}]}
                snapshot = {"games": {game: row}}
                seed = {game: {"current": "old", "phases": [], "special_banners": [
                    {"characters": "跨期", "start": "2026-12-01", "end": "2026-12-03T16:00:00+08:00"}
                ]}}
                feed_id = "hsr" if game == "starrail" else game
                before = advance_public_schedule({"games": [], "history": []}, snapshot, seed, moment("13:59:59"))
                self.assertEqual(view(before, feed_id)["current"], "old")
                start = advance_public_schedule(before, snapshot, seed, moment("14:00:00"))
                self.assertEqual(view(start, feed_id)["current"], "new")
                self.assertIn("維護中", view(start, feed_id)["version_handoff"]["status"])
                self.assertEqual(view(start, feed_id)["phases"][0]["start"], row["next_version_start"])
                self.assertEqual(view(start, feed_id)["special_banners"][0]["origin_version"], "old")
                opening = advance_public_schedule(start, snapshot, seed, moment("15:15:00"))
                self.assertEqual(view(opening, feed_id)["version_start"], row["next_version_start"])
                ended = advance_public_schedule(opening, snapshot, seed, moment("16:00:00"))
                self.assertEqual(view(ended, feed_id)["special_banners"], [])
                self.assertEqual([(h["version"], len(h["phases"])) for h in ended["history"]], [("old", 1)])
                self.assertEqual(ended, advance_public_schedule(ended, snapshot, seed, moment("16:00:00")))

    def test_edited_open_notice_without_publication_timestamp(self):
        doc, snapshot, seed, _ = examples()
        row = snapshot["games"]["nikke"]
        row.update(next_version_confirmed_open_date="2026-12-03",
                   next_version_open_source="https://nikke.hotcool.tw/News_detail-251")
        now = moment("17:30:00")
        result = advance_public_schedule(doc, snapshot, seed, now)
        nikke = view(result, "nikke")
        self.assertEqual(nikke["version_handoff"]["status"], "官方確認已開放")
        self.assertEqual(nikke["version_handoff"]["open_source"], row["next_version_open_source"])
        self.assertEqual(nikke["version_start"], "2026-12-03（官方確認已開放）")
        self.assertEqual(nikke["phases"][0]["start"], "2026-12-03（維護後）")
        self.assertEqual(result, advance_public_schedule(result, snapshot, seed, now))

    def test_latest_maintenance_schedule_and_cancellation(self):
        row = {"date": "2026-12-03", "status": "維護延期，時間另行公告",
               "next_version_start": moment("15:00:00").isoformat()}
        self.assertEqual(next_gate(row), (None, None))
        row.update(status="維護延期至新時段", next_version_maintenance_start=moment("16:00:00").isoformat())
        self.assertEqual(next_gate(row)[0], moment("16:00:00"))
        row["status"] = "維護已取消"
        self.assertEqual(next_gate(row), (moment("15:00:00"), "官方版本時程"))

    def test_public_countdown_boundary(self):
        minute = local_time("2026-12-03 03:59", cutoff=True)
        self.assertEqual(minute, moment("03:59:59"))
        self.assertEqual(local_time("2026-12-03T03:59:00+08:00", cutoff=True), moment("03:59:00"))
        self.assertEqual(local_time("2026-12-03", cutoff=True), moment("23:59:59"))
        self.assertIsNone(local_time("2026-12-03  維護前", cutoff=True))


if __name__ == "__main__":
    unittest.main()
