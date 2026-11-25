import unittest
import sys
import types

# Unit tests exercise pure lookup logic; production-only libraries are not
# installed in the lightweight repository test environment.
sys.modules.setdefault("gspread", types.ModuleType("gspread"))
google = sys.modules.setdefault("google", types.ModuleType("google"))
oauth2 = sys.modules.setdefault("google.oauth2", types.ModuleType("google.oauth2"))
service_account = types.ModuleType("google.oauth2.service_account")
service_account.Credentials = object
sys.modules.setdefault("google.oauth2.service_account", service_account)
google.oauth2 = oauth2
oauth2.service_account = service_account
pdfrw = types.ModuleType("pdfrw")
pdfrw.PdfDict = dict
pdfrw.PdfReader = object
pdfrw.PdfWriter = object
sys.modules.setdefault("pdfrw", pdfrw)

from lib.roster_core import (
    get_team_meta,
    get_team_players,
    season_start_year,
    season_team_column,
)


class FakeWorksheet:
    def __init__(self, records):
        self.records = records

    def get_all_records(self):
        return self.records


class RosterSeasonTests(unittest.TestCase):
    def test_season_column_uses_start_year(self):
        self.assertEqual(season_start_year("2026-2027 CHRVA"), "2026")
        self.assertEqual(season_team_column("2026-2027"), "2026-Team")

    def test_team_meta_is_scoped_to_season(self):
        sheet = FakeWorksheet([
            {"Team Name": "WUVC", "Season": "2025-2026 CHRVA", "Division": "A"},
            {"Team Name": "WUVC", "Season": "2026-2027 CHRVA", "Division": "AA"},
        ])
        result = get_team_meta(sheet, "WUVC", "2026-2027")
        self.assertEqual(result["division"], "AA")

    def test_players_use_requested_season_column(self):
        sheet = FakeWorksheet([
            {
                "Full Name": "Player, One",
                "Id": "123",
                "Jersey": "7",
                "2025-Team": "Old Team",
                "2026-Team": "New Team",
            },
            {
                "Full Name": "Player, Two",
                "Id": "456",
                "Jersey": "8",
                "2025-Team": "New Team",
                "2026-Team": "Other Team",
            },
        ])
        result = get_team_players(sheet, "New Team", "2026-2027")
        self.assertEqual([player["id"] for player in result], ["123"])


if __name__ == "__main__":
    unittest.main()
