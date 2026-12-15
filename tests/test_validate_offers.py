"""Tests for scripts/validate_offers.py — stdlib unittest.

python3 -m unittest discover -s tests -v
"""

import io
import json
import os
import re
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import validate_offers  # noqa: E402

import datetime as dt  # noqa: E402


def offer_text(**overrides):
    data = {
        "title": "Test Offer",
        "provider": "Test Provider",
        "category": "api_provider",
        "amount": "$10 in credits",
        "expiry_date": None,
        "source_url": "https://example.com/offer",
        "verified_date": dt.date.today().isoformat(),
        "verification": "social_proof",
        "review_status": "unverified",
        "signup": "required",
    }
    data.update(overrides)
    lines = []
    for key, value in data.items():
        lines.append(f"{key}: {'null' if value is None else value}")
    return "\n".join(lines) + "\n"


class SchemaConsistencyTests(unittest.TestCase):
    def setUp(self):
        self.schema = validate_offers.load_schema(
            str(REPO / "schemas" / "offer.schema.json")
        )

    def test_schema_required_matches_build(self):
        self.assertEqual(
            set(self.schema["required"]), set(validate_offers.build.REQUIRED_FIELDS)
        )

    def test_schema_is_strict_object_covering_each_required_field(self):
        self.assertEqual(
            self.schema["$schema"], "https://json-schema.org/draft/2020-12/schema"
        )
        self.assertEqual(self.schema["type"], "object")
        self.assertIs(self.schema["additionalProperties"], False)
        # Every required field has a property; the only extra properties are
        # the optional community fields (#748).
        self.assertEqual(
            set(self.schema["properties"]) - set(validate_offers.build.COMMUNITY_FIELDS),
            set(self.schema["required"]),
        )

    def test_non_strict_root_fails_consistency_check(self):
        schema = json.loads(json.dumps(self.schema))
        schema["additionalProperties"] = True
        with self.assertRaisesRegex(
            validate_offers.SchemaMismatch, "additionalProperties"
        ):
            validate_offers.check_schema_matches_build(schema)

    def test_schema_category_enum_matches_build(self):
        self.assertEqual(
            self.schema["properties"]["category"]["enum"],
            list(validate_offers.build.CATEGORIES),
        )

    def test_mismatched_required_fails_consistency_check(self):
        schema = json.loads(json.dumps(self.schema))
        schema["required"].remove("provider")
        with self.assertRaisesRegex(validate_offers.SchemaMismatch, "provider"):
            validate_offers.check_schema_matches_build(schema)

    def test_non_nullable_verified_date_enforced(self):
        schema = json.loads(json.dumps(self.schema))
        schema["properties"]["verified_date"]["type"] = ["string", "null"]
        with self.assertRaisesRegex(
            validate_offers.SchemaMismatch, "verified_date must not be nullable"
        ):
            validate_offers.check_schema_matches_build(schema)

    def test_expiry_date_pattern_requires_iso_format(self):
        pattern = self.schema["properties"]["expiry_date"]["pattern"]
        self.assertIsNotNone(re.match(pattern, "2026-08-21"))
        self.assertIsNone(re.match(pattern, "Aug 21, 2026"))


class OssProgramCategoryTests(unittest.TestCase):
    """`oss_program` ("OSS program") joins Startup programs and Student."""

    CLAIM_HUES = (
        "review_verified",
        "social_proof",
        "unverified",
        "none",
        "required",
        "expired",
    )

    @property
    def build(self):
        return validate_offers.build

    def test_registered_alongside_student_and_startup(self):
        self.assertIn("oss_program", self.build.CATEGORIES)
        self.assertEqual(
            self.build.CATEGORIES[-3:],
            ("startup_program", "student", "oss_program"),
        )
        self.assertEqual(self.build.CATEGORY_LABELS["oss_program"], "OSS program")

    def test_every_category_has_a_label(self):
        for category in self.build.CATEGORIES:
            self.assertIn(category, self.build.CATEGORY_LABELS)

    def test_offer_with_oss_program_category_validates(self):
        parsed = self.build.parse_offer_text(
            offer_text(category="oss_program"), "oss.yaml"
        )
        offer = self.build.validate_offer(parsed, "oss.yaml")
        self.assertEqual(offer["category"], "oss_program")

    def test_hue_clears_aa_and_is_unique_inside_the_category_family(self):
        hues = self.build.TAG_HUES
        self.assertIn("oss_program", hues)
        hex_value, ratio = hues["oss_program"]
        self.assertRegex(hex_value, r"^#[0-9a-f]{6}$")
        self.assertGreaterEqual(ratio, 4.5)
        category_hues = [hues[c][0] for c in self.build.CATEGORIES if c in hues]
        self.assertEqual(len(category_hues), len(set(category_hues)))
        for claim in self.CLAIM_HUES:
            self.assertNotEqual(hex_value, hues[claim][0])
        self.assertNotEqual(hex_value, "#000000")

    def test_glyph_ships_with_the_other_tag_icons(self):
        glyph = self.build.TAG_ICONS.get("oss_program", "")
        self.assertTrue(glyph.startswith("<"))
        self.assertNotIn("stroke=", glyph)
        self.assertNotIn("fill=", glyph)


class AmbassadorCategoryTests(unittest.TestCase):
    """`ambassador` (#918): apply, get selected, create content."""

    CLAIM_HUES = OssProgramCategoryTests.CLAIM_HUES

    @property
    def build(self):
        return validate_offers.build

    @staticmethod
    def _contrast_vs_white(hex_value):
        def channel(c):
            c = int(c, 16) / 255
            return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

        r, g, b = (channel(hex_value[i : i + 2]) for i in (1, 3, 5))
        lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
        return 1.05 / (lum + 0.05)

    def test_registered_with_its_label(self):
        self.assertIn("ambassador", self.build.CATEGORIES)
        self.assertEqual(self.build.CATEGORY_LABELS["ambassador"], "Ambassador")

    def test_both_json_schemas_accept_the_category(self):
        for name, pointer in (
            ("offer.schema.json", ("properties", "category", "enum")),
            ("offers-index.schema.json", None),
        ):
            schema = json.loads((REPO / "schemas" / name).read_text("utf-8"))
            if pointer:
                enum = schema
                for key in pointer:
                    enum = enum[key]
            else:
                text = json.dumps(schema)
                enum = json.loads(
                    re.search(r'"enum": (\[[^\]]*"oss_program"[^\]]*\])', text).group(1)
                )
            self.assertEqual(list(enum), list(self.build.CATEGORIES), name)

    def test_offer_with_ambassador_category_validates(self):
        parsed = self.build.parse_offer_text(
            offer_text(category="ambassador"), "amb.yaml"
        )
        offer = self.build.validate_offer(parsed, "amb.yaml")
        self.assertEqual(offer["category"], "ambassador")

    def test_plural_misspelling_is_rejected_naming_the_field(self):
        parsed = self.build.parse_offer_text(
            offer_text(category="ambassadors"), "amb.yaml"
        )
        with self.assertRaises(self.build.OfferError) as ctx:
            self.build.validate_offer(parsed, "amb.yaml")
        self.assertIn("category", str(ctx.exception))
        self.assertIn("ambassador", str(ctx.exception))

    def test_hue_clears_aa_matches_its_recorded_ratio_and_is_unique(self):
        hues = self.build.TAG_HUES
        hex_value, ratio = hues["ambassador"]
        self.assertRegex(hex_value, r"^#[0-9a-f]{6}$")
        measured = self._contrast_vs_white(hex_value)
        self.assertGreaterEqual(measured, 4.5)
        self.assertAlmostEqual(measured, ratio, places=1)
        category_hues = [hues[c][0] for c in self.build.CATEGORIES]
        self.assertEqual(len(category_hues), len(set(category_hues)))
        for claim in self.CLAIM_HUES:
            self.assertNotEqual(hex_value, hues[claim][0])

    def test_glyph_ships_with_the_other_tag_icons(self):
        glyph = self.build.TAG_ICONS.get("ambassador", "")
        self.assertTrue(glyph.startswith("<path"))
        self.assertNotIn("stroke=", glyph)
        self.assertNotIn("fill=", glyph)


class ValidateDirTests(unittest.TestCase):
    def _write(self, tmp, name, text):
        offers_dir = os.path.join(tmp, "offers")
        os.makedirs(offers_dir, exist_ok=True)
        Path(offers_dir, name).write_text(text, encoding="utf-8")
        return offers_dir

    def test_valid_offer_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(tmp, "valid-offer.yaml", offer_text())
            offers = validate_offers.validate_offers_dir(offers_dir)
            self.assertEqual(len(offers), 1)

    def test_to_be_verified_offer_passes_without_changing_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(
                tmp, "pending-review.yaml", offer_text(review_status="to-be-verified")
            )
            offers = validate_offers.validate_offers_dir(offers_dir)
            self.assertEqual(offers[0]["review_status"], "to-be-verified")
            self.assertEqual(offers[0]["verification"], "social_proof")

    def test_missing_field_names_file_and_field(self):
        text = offer_text().replace("provider: Test Provider\n", "")
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(tmp, "broken.yaml", text)
            with self.assertRaisesRegex(
                validate_offers.build.OfferError, r"broken\.yaml.*provider"
            ):
                validate_offers.validate_offers_dir(offers_dir)

    def test_invalid_review_status_names_file_and_field(self):
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(
                tmp, "review-status.yaml", offer_text(review_status="pending")
            )
            with self.assertRaisesRegex(
                validate_offers.build.OfferError,
                r"review-status\.yaml.*review_status must be one of",
            ):
                validate_offers.validate_offers_dir(offers_dir)

    def test_invalid_date_names_file_field_and_format_hint(self):
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(
                tmp, "dated.yaml", offer_text(expiry_date="Aug 21, 2026")
            )
            with self.assertRaisesRegex(
                validate_offers.build.OfferError,
                r"dated\.yaml.*expiry_date.*YYYY-MM-DD",
            ):
                validate_offers.validate_offers_dir(offers_dir)

    def test_bad_null_handling_gives_hint_not_type_error(self):
        # verified_date is not nullable; a null value must fail with the
        # date-format hint rather than crash.
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(
                tmp, "nullverified.yaml", offer_text(verified_date=None)
            )
            with self.assertRaisesRegex(
                validate_offers.build.OfferError,
                r"nullverified\.yaml.*verified_date.*YYYY-MM-DD",
            ):
                validate_offers.validate_offers_dir(offers_dir)

    def test_tomorrow_verified_date_tolerated(self):
        # A verifier stamping its *local* date can be a day ahead of the
        # validating machine's clock (timezones ahead of UTC; CI runs UTC).
        tomorrow = (dt.date.today() + dt.timedelta(days=1)).isoformat()
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(
                tmp, "tz-ahead.yaml", offer_text(verified_date=tomorrow)
            )
            offers = validate_offers.validate_offers_dir(offers_dir)
            self.assertEqual(len(offers), 1)

    def test_far_future_verified_date_rejected(self):
        later = (dt.date.today() + dt.timedelta(days=2)).isoformat()
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(
                tmp, "typo.yaml", offer_text(verified_date=later)
            )
            with self.assertRaisesRegex(
                validate_offers.build.OfferError,
                r"typo\.yaml.*verified_date is in the future",
            ):
                validate_offers.validate_offers_dir(offers_dir)

    def test_duplicate_slug_names_both_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(tmp, "alpha.yaml", offer_text())
            Path(offers_dir, "alpha.yml").write_text(
                offer_text(title="Alpha Again"), encoding="utf-8"
            )
            with self.assertRaisesRegex(
                validate_offers.build.OfferError, "duplicate slug 'alpha'"
            ) as cm:
                validate_offers.validate_offers_dir(offers_dir)
            message = str(cm.exception)
            self.assertIn("alpha.yaml", message)
            self.assertIn("alpha.yml", message)

    def test_bad_slug_convention_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = self._write(tmp, "Bad_Slug.yaml", offer_text())
            with self.assertRaisesRegex(
                validate_offers.build.OfferError, "naming convention"
            ):
                validate_offers.validate_offers_dir(offers_dir)


class AlwaysFreeListTests(unittest.TestCase):
    """config/always-free.yaml (#612): curated slugs, checked against offers."""

    def _list(self, tmp, text):
        path = os.path.join(tmp, "always-free.yaml")
        Path(path).write_text(text, encoding="utf-8")
        return path

    def test_valid_list_returns_slugs_in_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = self._list(tmp, "# note\n- b-offer\n\n- a-offer  # why\n")
            self.assertEqual(
                validate_offers.validate_always_free(path, {"a-offer", "b-offer"}),
                ["b-offer", "a-offer"],
            )

    def test_unknown_slug_fails_naming_file_and_slug(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = self._list(tmp, "- gone-offer\n")
            with self.assertRaisesRegex(validate_offers.build.OfferError, "gone-offer"):
                validate_offers.validate_always_free(path, {"a-offer"})

    def test_duplicate_and_malformed_lines_fail(self):
        with tempfile.TemporaryDirectory() as tmp:
            dup = self._list(tmp, "- a-offer\n- a-offer\n")
            with self.assertRaisesRegex(validate_offers.build.OfferError, "twice"):
                validate_offers.validate_always_free(dup, {"a-offer"})
            bad = self._list(tmp, "provider: OpenCode\n")
            with self.assertRaisesRegex(validate_offers.build.OfferError, ":1: expected"):
                validate_offers.validate_always_free(bad, {"a-offer"})

    def test_missing_list_is_no_shelf(self):
        self.assertEqual(
            validate_offers.validate_always_free("/nonexistent/af.yaml", set()), []
        )

    def test_main_fails_when_list_names_a_deleted_offer(self):
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = os.path.join(tmp, "offers")
            os.makedirs(offers_dir)
            Path(offers_dir, "kept-offer.yaml").write_text(offer_text(), encoding="utf-8")
            os.makedirs(os.path.join(tmp, "config"))
            Path(tmp, "config", "always-free.yaml").write_text(
                "- kept-offer\n- deleted-offer\n", encoding="utf-8"
            )
            err = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(err):
                code = validate_offers.main(["--offers-dir", offers_dir])
            self.assertEqual(code, 1)
            self.assertIn("deleted-offer", err.getvalue())


class WorkflowTests(unittest.TestCase):
    WORKFLOW = REPO / ".github" / "workflows" / "validate.yml"

    def test_offer_validation_filters_pushes_to_offer_files(self):
        text = self.WORKFLOW.read_text(encoding="utf-8")
        triggers = text.split("permissions:", 1)[0]
        self.assertRegex(
            triggers,
            r'(?m)^  push:\n    paths:\n      - "offers/\*\*"\n  pull_request:\n  workflow_dispatch:',
        )
        pull_request = triggers.split("  pull_request:", 1)[1]
        self.assertNotIn("paths:", pull_request)


class MainTests(unittest.TestCase):
    def _run_main(self, argv):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = validate_offers.main(argv)
        return code, out.getvalue(), err.getvalue()

    def test_repo_offers_pass_exit_zero(self):
        code, out, err = self._run_main([])
        self.assertEqual(code, 0)
        self.assertIn("OK", out)

    def test_malformed_dir_exits_one_naming_file_and_field(self):
        with tempfile.TemporaryDirectory() as tmp:
            offers_dir = os.path.join(tmp, "offers")
            os.makedirs(offers_dir)
            Path(offers_dir, "bad.yaml").write_text("title: Only\n", encoding="utf-8")
            code, _, err = self._run_main(["--offers-dir", offers_dir])
            self.assertEqual(code, 1)
            self.assertIn("bad.yaml", err)
            self.assertIn("missing required fields", err)

    def test_schema_drift_exits_one(self):
        with tempfile.TemporaryDirectory() as tmp:
            schema_path = os.path.join(tmp, "schema.json")
            with open(schema_path, "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "type": "object",
                        "additionalProperties": False,
                        "required": [],
                        "properties": {},
                    },
                    fh,
                )
            code, _, err = self._run_main(["--schema", schema_path])
            self.assertEqual(code, 1)
            self.assertIn("REQUIRED_FIELDS", err)


if __name__ == "__main__":
    unittest.main()
