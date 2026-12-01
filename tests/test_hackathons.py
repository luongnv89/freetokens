"""Hackathon content model (#848).

Every date here is injected (``today=`` / ``--today``): no test reads the
real clock, so the suite passes under CI's +400-day clock shift. The only
hackathon files used are the fictional fixtures in tests/fixtures/hackathons/
(example.com / example.org), never the published seed data in hackathons/.
"""

import contextlib
import datetime as dt
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import hackathon_model as hm  # noqa: E402
import validate_offers  # noqa: E402

FIXTURES = REPO / "tests" / "fixtures" / "hackathons"
ONLINE = FIXTURES / "example-agents-online-hackathon.yaml"
LOAD_HACKATHONS = REPO / "app" / "scripts" / "load-hackathons.mjs"
SCHEMA = json.loads((REPO / "schemas" / "hackathon.schema.json").read_text(encoding="utf-8"))
TODAY = dt.date(2026, 11, 28)


def fixture_data(path=ONLINE, **overrides):
    data = hm.parse_hackathon_text(path.read_text(encoding="utf-8"), str(path))
    for key, value in overrides.items():
        if value is ...:
            data.pop(key, None)
        else:
            data[key] = value
    return data


def validate(path=ONLINE, today=TODAY, name=None, **overrides):
    return hm.validate_hackathon(fixture_data(path, **overrides), name or path.name, today)


class ParseTests(unittest.TestCase):
    def test_json_values_and_nulls(self):
        data = fixture_data()
        self.assertEqual(data["themes"], ["AI agents", "LLMs"])
        self.assertEqual(data["prizes"]["total"], "$8,500 in prizes")
        self.assertIsNone(data["location"])
        self.assertEqual(data["registration_deadline"], "2026-12-10")

    def test_indented_lines_rejected(self):
        with self.assertRaisesRegex(hm.HackathonError, "nested/indented"):
            hm.parse_hackathon_text("title: x\n  city: Berlin\n", "x.yaml")

    def test_duplicate_field_rejected(self):
        with self.assertRaisesRegex(hm.HackathonError, "duplicate field 'title'"):
            hm.parse_hackathon_text("title: a\ntitle: b\n", "x.yaml")

    def test_splits_lines_like_the_node_loader(self):
        # U+2028 inside a quoted value is not a line break (JS splits on \r?\n only).
        data = hm.parse_hackathon_text('title: "A\u2028B"\r\norganizer: X\r\n', "x.yaml")
        self.assertEqual(data, {"title": "A\u2028B", "organizer": "X"})

    def test_invalid_json_rejected(self):
        with self.assertRaisesRegex(hm.HackathonError, "invalid JSON"):
            hm.parse_hackathon_text('themes: ["a",\n', "x.yaml")


class ValidateTests(unittest.TestCase):
    def test_fixtures_are_valid(self):
        for path in sorted(FIXTURES.glob("*.yaml")):
            with self.subTest(path=path.name):
                entry = validate(path)
                self.assertEqual(entry["kind"], "hackathon")
                self.assertEqual(entry["slug"], path.stem)

    def test_entry_shape(self):
        entry = validate()
        self.assertEqual(entry["location"], None)
        self.assertEqual(entry["credits"], "Every registered team receives $100 in Example API credits")
        self.assertEqual(entry["prizes"]["lines"][0], "First Place: $5,000 USD")
        self.assertEqual(set(entry) - {"kind", "slug"}, set(hm.FIELDS))

    def test_missing_required_field(self):
        for field in hm.REQUIRED_FIELDS:
            with self.subTest(field=field):
                with self.assertRaisesRegex(hm.HackathonError, f"missing required field.*{field}"):
                    validate(**{field: ...})

    def test_unknown_field(self):
        with self.assertRaisesRegex(hm.HackathonError, "unknown field.*amount"):
            validate(amount="$5")

    def test_bad_format(self):
        with self.assertRaisesRegex(hm.HackathonError, "format 'remote'"):
            validate(format="remote")

    def test_in_person_requires_location(self):
        for fmt in ("in-person", "hybrid"):
            with self.subTest(fmt=fmt):
                with self.assertRaisesRegex(hm.HackathonError, "location .* is required"):
                    validate(format=fmt, location=None)

    def test_online_rejects_location(self):
        loc = {"city": "Berlin", "country": "Germany", "region": "europe"}
        with self.assertRaisesRegex(hm.HackathonError, "location must be null for an online event"):
            validate(location=loc)

    def test_location_shape_and_region(self):
        base = {"format": "in-person"}
        with self.assertRaisesRegex(hm.HackathonError, "exactly the keys city, country, region"):
            validate(location={"city": "Berlin", "country": "Germany"}, **base)
        with self.assertRaisesRegex(hm.HackathonError, "location.region 'emea'"):
            validate(location={"city": "Berlin", "country": "Germany", "region": "emea"}, **base)
        with self.assertRaisesRegex(hm.HackathonError, "location must be a JSON object"):
            validate(location="Berlin", **base)

    def test_dates(self):
        with self.assertRaisesRegex(hm.HackathonError, "end_date must be a YYYY-MM-DD"):
            validate(end_date="12/12/2026")
        with self.assertRaisesRegex(hm.HackathonError, "start_date 2026-12-20 is after end_date"):
            validate(start_date="2026-12-20")
        with self.assertRaisesRegex(hm.HackathonError, "registration_deadline 2026-12-13 is after end_date"):
            validate(registration_deadline="2026-12-13")
        with self.assertRaisesRegex(hm.HackathonError, "both null"):
            validate(registration_deadline=None, end_date=None)
        # Unknown start / end dates are fine as long as the event can close.
        entry = validate(start_date=None, end_date=None)
        self.assertIsNone(entry["start_date"])

    def test_verified_at_never_in_future(self):
        with self.assertRaisesRegex(hm.HackathonError, "verified_at 2026-11-29 is in the future"):
            validate(verified_at="2026-11-29")
        self.assertEqual(validate(verified_at="2026-11-28")["verified_at"], "2026-11-28")

    def test_urls_must_be_https(self):
        for field in ("url", "source_url"):
            with self.subTest(field=field):
                with self.assertRaisesRegex(hm.HackathonError, f"{field} must be a plain https"):
                    validate(**{field: "http://example.com/"})

    def test_text_limits(self):
        with self.assertRaisesRegex(hm.HackathonError, "existing_work_rule is longer than 400"):
            validate(existing_work_rule="x" * 401)
        with self.assertRaisesRegex(hm.HackathonError, r"themes\[\] is longer than 40"):
            validate(themes=["x" * 41])
        with self.assertRaisesRegex(hm.HackathonError, "themes has more than 6"):
            validate(themes=["a"] * 7)
        with self.assertRaisesRegex(hm.HackathonError, "themes must be a non-empty list"):
            validate(themes=[])
        with self.assertRaisesRegex(hm.HackathonError, "eligibility must be a non-empty string"):
            validate(eligibility="  ")

    def test_prizes_shape(self):
        with self.assertRaisesRegex(hm.HackathonError, "prizes must be a JSON object"):
            validate(prizes={"lines": []})
        with self.assertRaisesRegex(hm.HackathonError, "prizes.lines must be a list"):
            validate(prizes={"lines": "First: $1", "total": "$1"})
        with self.assertRaisesRegex(hm.HackathonError, "more than 8 lines"):
            validate(prizes={"lines": ["x"] * 9, "total": "$1"})

    def test_event_must_offer_prizes_or_credits(self):
        nothing = {"lines": [], "total": "unknown"}
        with self.assertRaisesRegex(hm.HackathonError, "no prize lines, prize total or credits"):
            validate(prizes=nothing, credits=...)
        # Credits alone are enough (the hybrid fixture has no prize lines).
        self.assertEqual(validate(prizes=nothing)["prizes"], nothing)

    def test_bad_slug(self):
        with self.assertRaisesRegex(hm.HackathonError, "lowercase hyphenated slug"):
            validate(name="Bad_Name.yaml")


class ListingTests(unittest.TestCase):
    def test_closing_date_falls_back_to_end_date(self):
        hybrid = validate(FIXTURES / "example-llm-hybrid-sf.yaml")
        self.assertIsNone(hybrid["registration_deadline"])
        self.assertEqual(hm.closing_date(hybrid), dt.date(2026, 11, 29))
        self.assertEqual(hm.closing_date(validate()), dt.date(2026, 12, 10))

    def test_listed_through_closing_day(self):
        entry = validate()
        self.assertTrue(hm.is_listed(entry, dt.date(2026, 12, 10)))
        self.assertFalse(hm.is_listed(entry, dt.date(2026, 12, 11)))

    def test_load_and_sort(self):
        loaded = hm.load_hackathons(str(FIXTURES), TODAY)
        self.assertEqual(len(loaded), 4)
        listed = hm.sort_hackathons([h for h in loaded if hm.is_listed(h, TODAY)])
        self.assertEqual(
            [h["slug"] for h in listed],
            ["example-devtools-berlin", "example-llm-hybrid-sf", "example-agents-online-hackathon"],
        )

    def test_stray_entry_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "notes.txt").write_text("x", encoding="utf-8")
            with self.assertRaisesRegex(hm.HackathonError, "unexpected entry"):
                hm.hackathon_paths(tmp)

    def test_missing_folder_is_empty(self):
        self.assertEqual(hm.load_hackathons(str(REPO / "does-not-exist"), TODAY), [])


class CliTests(unittest.TestCase):
    def run_cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = hm.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def test_validate_fixtures(self):
        code, out, _ = self.run_cli("validate", "--today", "2026-11-28", *map(str, sorted(FIXTURES.glob("*.yaml"))))
        self.assertEqual(code, 0)
        self.assertIn("OK example-closed-hackathon: closed (hidden at build)", out)
        self.assertIn("OK example-devtools-berlin: open", out)
        self.assertIn("validated 4 hackathons: OK", out)

    def test_validate_names_file_and_field(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp, "bad-event.yaml")
            bad.write_text(ONLINE.read_text(encoding="utf-8").replace("format: online", "format: remote"), encoding="utf-8")
            code, _, err = self.run_cli("validate", "--today", "2026-11-28", str(bad))
        self.assertEqual(code, 1)
        self.assertIn("bad-event.yaml: format 'remote'", err)


class ValidateOffersWiringTests(unittest.TestCase):
    def test_schema_matches_model(self):
        validate_offers.check_hackathon_schema_matches_model(SCHEMA)

    def test_schema_drift_detected(self):
        drifted = json.loads(json.dumps(SCHEMA))
        drifted["properties"]["format"]["enum"].append("metaverse")
        with self.assertRaises(validate_offers.SchemaMismatch):
            validate_offers.check_hackathon_schema_matches_model(drifted)
        drifted = json.loads(json.dumps(SCHEMA))
        drifted["properties"]["title"]["maxLength"] = 200
        with self.assertRaises(validate_offers.SchemaMismatch):
            validate_offers.check_hackathon_schema_matches_model(drifted)

    def test_schema_max_items_drift_detected(self):
        for path, field in (
            (("themes",), "themes"),
            (("prizes", "properties", "lines"), "prizes.lines"),
        ):
            for bad in (None, 99):
                drifted = json.loads(json.dumps(SCHEMA))
                prop = drifted["properties"]
                for key in path:
                    prop = prop[key]
                if bad is None:
                    del prop["maxItems"]
                else:
                    prop["maxItems"] = bad
                with self.subTest(field=field, max_items=bad):
                    with self.assertRaisesRegex(
                        validate_offers.SchemaMismatch, f"{field} maxItems"
                    ):
                        validate_offers.check_hackathon_schema_matches_model(drifted)

    def test_validate_offers_gates_hackathons(self):
        with tempfile.TemporaryDirectory() as tmp:
            hdir = Path(tmp, "hackathons")
            shutil.copytree(FIXTURES, hdir)
            # An empty deals folder: real deals may be verified after the
            # injected day, which is not what this test is about.
            Path(tmp, "deals").mkdir()
            args = ["--hackathons-dir", str(hdir), "--deals-dir", str(Path(tmp, "deals")),
                    "--today", "2026-11-28"]
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = validate_offers.main(args)
            self.assertEqual(code, 0)
            self.assertIn("validated 4 hackathons: OK (1 closed, hidden at build)", out.getvalue())
            (hdir / "example-devtools-berlin.yaml").write_text(
                (FIXTURES / "example-devtools-berlin.yaml").read_text(encoding="utf-8").replace(
                    'location: {"city": "Berlin", "country": "Germany", "region": "europe"}', "location: null"
                ),
                encoding="utf-8",
            )
            err = io.StringIO()
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
                code = validate_offers.main(args)
            self.assertEqual(code, 1)
            self.assertIn("example-devtools-berlin.yaml: location", err.getvalue())


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class NodeParityTests(unittest.TestCase):
    """The build loader (load-hackathons.mjs) lists exactly what this model lists."""

    def test_same_open_events_in_same_order(self):
        script = (
            f"import {{ loadHackathons }} from {json.dumps(LOAD_HACKATHONS.as_uri())};"
            f"const list = await loadHackathons({json.dumps(str(FIXTURES))}, '2026-11-28');"
            "console.log(JSON.stringify(list));"
        )
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            capture_output=True, text=True, cwd=str(REPO), env=dict(os.environ),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        node = json.loads(result.stdout)
        python = hm.sort_hackathons([h for h in hm.load_hackathons(str(FIXTURES), TODAY) if hm.is_listed(h, TODAY)])
        self.assertEqual(node, python)

    def test_node_rejects_what_python_rejects(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp, "no-location.yaml")
            bad.write_text(
                (FIXTURES / "example-devtools-berlin.yaml").read_text(encoding="utf-8").replace(
                    'location: {"city": "Berlin", "country": "Germany", "region": "europe"}', "location: null"
                ),
                encoding="utf-8",
            )
            with self.assertRaises(hm.HackathonError):
                hm.load_hackathon(str(bad), TODAY)
            script = (
                f"import {{ loadHackathons }} from {json.dumps(LOAD_HACKATHONS.as_uri())};"
                f"await loadHackathons({json.dumps(tmp)}, '2026-11-28');"
            )
            result = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("location {city, country, region} is required", result.stderr)


if __name__ == "__main__":
    unittest.main()
