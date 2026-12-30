"""Weekly digest selection rules (#1015). Every date is injected."""

import contextlib
import datetime as dt
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import weekly_digest as wd  # noqa: E402

TODAY = dt.date(2026, 8, 21)


def day(offset):
    return (TODAY + dt.timedelta(days=offset)).isoformat()


def offer(slug, added=-1, expiry=None, verified=-1, **extra):
    data = {
        "slug": slug,
        "title": slug,
        "provider": "Acme",
        "category": "coding",
        "amount": "Free access",
        "expiry_date": None if expiry is None else day(expiry),
        "verified_date": day(verified),
        "added_date": day(added),
        "verification": "social_proof",
        "status": "active",
    }
    return {**data, **extra}


def slugs(offers):
    return [o["slug"] for o in offers]


class CreditValueTests(unittest.TestCase):
    def value(self, title, amount=""):
        return wd.credit_value({"title": title, "amount": amount})

    def test_title_value_wins_and_ranges_use_the_top(self):
        self.assertEqual(self.value("Up to $50K in Credits", "$5 credit"), 50_000)
        self.assertEqual(self.value("$1,000–$25,000 in Credits"), 25_000)

    def test_amount_counts_only_money_called_credit(self):
        self.assertEqual(self.value("Acme", "Pro free (listed at $50/month); less than $15M raised"), 0)
        self.assertEqual(self.value("Acme", "Up to $2,500 in Acme credits for startups under $5M raised"), 2_500)
        self.assertEqual(self.value("Acme", "$5K–$100K in product credits"), 100_000)
        self.assertEqual(self.value("Acme", "12 months free ($948 value)"), 948)
        self.assertEqual(self.value("Acme", "Up to $50,000 in Acme.ai usage credits"), 50_000)

    def test_money_the_user_must_spend_is_not_value(self):
        self.assertEqual(self.value("Acme", "Free model, needs $1 of credits to start"), 0)
        self.assertEqual(self.value("Acme", "Free model (requires >=$1 credit balance)"), 0)
        self.assertEqual(self.value("Acme", "More requests after $9 in purchased credits"), 0)


class SelectionTests(unittest.TestCase):
    def startups(self, count):
        return [offer(f"s{n}", category="startup_program", title=f"${9 - n}K credits") for n in range(count)]

    def test_startup_programs_are_capped_at_two_after_the_open_picks(self):
        offers = self.startups(6) + [offer(f"o{n}", title=f"${n} credit") for n in range(1, 5)]
        self.assertEqual(slugs(wd.top_new(offers, TODAY)), ["o4", "o2", "o1", "s0", "s1"])

    def test_backfill_when_open_offers_are_few_keeps_the_cap(self):
        offers = self.startups(4) + [offer("open"), offer("amb", category="ambassador"), offer("stu", category="student")]
        self.assertEqual(slugs(wd.top_new(offers, TODAY)), ["open", "s0", "s1", "amb", "stu"])
        # Nothing else to list: shorter than five, never a third startup.
        self.assertEqual(slugs(wd.top_new(self.startups(6), TODAY)), ["s0", "s1"])

    def test_without_startups_other_categories_fill_the_slots_after_the_open_picks(self):
        offers = [
            offer("stu", category="student", title="$100 credit"),
            offer("oss", category="oss_program", title="$50 credit"),
            offer("amb", category="ambassador", added=0),
            offer("api", category="api_provider", title="$5 credit"),
            offer("img", category="image", added=-2),
            offer("voi", category="voice", added=-3),
            offer("vid", category="video", added=-4),
        ]
        self.assertEqual(slugs(wd.top_new(offers, TODAY)), ["api", "img", "voi", "stu", "oss"])

    def test_open_minimum_holds_when_nothing_states_a_value(self):
        offers = [offer(f"s{n}", category="startup_program", added=0) for n in range(4)]
        offers += [offer(f"o{n}", added=-3) for n in range(4)]
        self.assertEqual(slugs(wd.top_new(offers, TODAY)), ["o0", "o1", "o2", "s0", "s1"])

    def test_two_slots_go_to_the_newest_offers_without_a_dollar_value(self):
        offers = [offer(f"usd{n}", added=0, title=f"${n}0 credit") for n in range(1, 7)]
        offers += [offer("tok-old", added=-5), offer("tok-mid", added=-2), offer("tok-new", added=-1)]
        self.assertEqual(slugs(wd.top_new(offers, TODAY)), ["usd6", "usd5", "usd4", "tok-new", "tok-mid"])

    def test_enterprise_and_paid_customer_offers_are_not_open(self):
        for amount in (
            "$50K for Claude Enterprise organizations",
            "$500 for paid Pro, Max and Team subscribers",
            "$500 for paid subscribers",
            "Credits for existing customers",
            "$5 credit; paid plan required",
            "Credits; requires a paid AI Pro subscription",
            # openai-chatgpt-pro-business-api-credits
            "Up to $500 per month in free OpenAI API credits for eligible ChatGPT Pro and Business subscribers",
            # claude-max-team-monthly-api-credits (its title)
            "Monthly Claude API credits for Max, Ultra and Team plans",
            "$10 credit every month (PRO plan)",
            "Credits for Plus customers",
            "$200 credit; needs a paid Acme plan (Go, Plus, Pro or Business)",
            "$5 credit, not the Free plan; Pro plan customers only",
        ):
            self.assertFalse(wd.is_open(offer("x", amount=amount)), amount)
        for amount in (
            "$5 credit, no paid plan required",
            "For new and existing customers",
            "$5 credit if you are not an existing customer",
            "Free; choose a paid plan when credits run out",
            "$5 in one-time credits, plus the v0 Free plan",
            "Acme Team plan for scientists",
            "$5 credit, no Pro plan needed",
            "Free access to Acme Pro; plans start at $20",
            "$50 credit; pays for usage only (vCPU), not the Starter or Pro plans",
        ):
            self.assertTrue(wd.is_open(offer("x", amount=amount)), amount)
        self.assertFalse(wd.is_open(offer("x", category="student")))

    def test_top_ranks_by_value_then_recency_and_stops_at_five(self):
        offers = [
            offer("none-new", added=0),
            offer("none-old", added=-5),
            offer("small", added=0, title="$5 credit"),
            offer("big", added=-6, title="$100 credit"),
            offer("tie-old", added=-3, title="$50 credit"),
            offer("tie-new", added=-2, title="$50 credit"),
        ]
        self.assertEqual(slugs(wd.top_new(offers, TODAY)), ["big", "tie-new", "tie-old", "none-new", "none-old"])

    def test_top_window_is_seven_days(self):
        offers = [offer("in", added=-6), offer("out", added=-7), offer("future", added=1)]
        self.assertEqual(slugs(wd.top_new(offers, TODAY)), ["in"])

    def test_top_needs_a_live_officially_checked_offer(self):
        offers = [
            offer("past", expiry=-1, verified=-3),
            offer("closed-today", expiry=0, verified=0),
            offer("flagged", status="expired"),
            offer("community", listing_type="community"),
            offer("early", verification="unverified"),
            offer("ends-today", expiry=0),
        ]
        self.assertEqual(slugs(wd.top_new(offers, TODAY)), ["ends-today"])

    def test_ending_soon_covers_today_to_seven_days_soonest_first(self):
        offers = [
            offer("day7", expiry=7),
            offer("day8", expiry=8),
            offer("today", expiry=0),
            offer("yesterday", expiry=-1, verified=-4),
            offer("ongoing"),
        ]
        self.assertEqual(slugs(wd.ending_soon(offers, TODAY)), ["today", "day7"])

    def test_ending_soon_ignores_expiry_equal_to_verified(self):
        self.assertEqual(wd.ending_soon([offer("marked", expiry=0, verified=0)], TODAY), [])

    def test_consecutive_weeks_pull_each_offer_exactly_once(self):
        offers = [offer(f"p{n}", expiry=n, verified=-30) for n in range(-7, 7)]
        offers += [offer(f"m{n}", expiry=n, verified=n) for n in range(-6, 8)]
        this_week = slugs(wd.pulled(offers, TODAY))
        next_week = slugs(wd.pulled(offers, TODAY + dt.timedelta(days=7)))
        self.assertEqual(sorted(this_week + next_week), sorted(slugs(offers)))
        self.assertIn("p-1", this_week)
        self.assertIn("p0", next_week)  # still live on its last day
        self.assertIn("m0", this_week)

    def test_only_running_deals_count(self):
        deals = [
            {"expiry_date": day(0)},
            {"expiry_date": day(-1)},
            {"expiry_date": day(5), "start_date": day(1)},
        ]
        self.assertEqual(wd.running_deals(deals, TODAY), 1)


class RenderTests(unittest.TestCase):
    def test_sections_and_wording(self):
        index = {
            "offers": [
                offer("new_one", title="New_one [beta]", amount="$5 credit", expiry=3),
                offer("amb", category="ambassador"),
                offer("gone", added=-40, expiry=-2, verified=-2),
            ],
            "deals": [{"expiry_date": day(2)}],
        }
        text = wd.render(index, TODAY)
        self.assertIn("## Top 2 new offers", text)
        self.assertIn(
            "1. [New\\_one \\[beta\\]](https://freetokens.custats.info/offers/new_one.html): $5 credit. Ends Aug 24, 2026.",
            text,
        )
        self.assertIn("Requires an application, selection and content work.", text)
        self.assertIn("## Ending soon", text)
        self.assertIn("1 offer ended: gone. Ended offers move to the [archive]", text)
        deals = text.split("## Deals")[1]
        self.assertIn("1 paid discount ", deals)
        self.assertNotRegex(deals.lower().replace("freetokens", ""), r"\bfree\b")

    def test_quiet_week_says_so(self):
        text = wd.render({"offers": []}, TODAY)
        self.assertIn("No new offers", text)
        self.assertIn("No offers ended this week.", text)
        self.assertNotIn("Ending soon", text)
        self.assertNotIn("Deals", text)

    def test_busy_week_stays_under_600_words(self):
        title = "A long offer title " * 4
        amount = "words and more words, " * 40
        offers = [offer(f"n{i}", title=title, amount=amount, expiry=2) for i in range(40)]
        offers += [offer(f"g{i}", title=title, expiry=-1, verified=-9) for i in range(60)]
        text = wd.render({"offers": offers, "deals": []}, TODAY)
        self.assertLessEqual(len(text.split()), wd.MAX_WORDS)
        self.assertIn("60 offers ended", text)

    def test_one_line_never_leaves_an_open_parenthesis(self):
        line = wd.one_line("Up to $5 (" + "a, " * 100 + ") credits, " + "b " * 50)
        head = line.removesuffix(" (more terms on the offer page)")
        self.assertNotEqual(line, head)
        self.assertEqual(head.count("("), head.count(")"))


class CliTests(unittest.TestCase):
    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = wd.main(list(args))
        return code, err.getvalue()

    def test_writes_the_dated_file_and_warns_on_a_stale_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            index = Path(tmp, "index.json")
            index.write_text(json.dumps({"generated_at": f"{day(-2)}T06:00:00Z", "offers": [offer("a")]}))
            code, err = self.run_cli("--index", str(index), "--date", day(0), "--out-dir", f"{tmp}/digests")
            self.assertEqual(code, 0)
            self.assertIn("warning: index was built on", err)
            self.assertTrue(Path(tmp, "digests", f"{day(0)}.md").read_text().startswith("# Free AI Credits"))

    def test_bad_input_exits_2(self):
        self.assertEqual(self.run_cli("--date", "friday")[0], 2)
        self.assertEqual(self.run_cli("--index", "/nonexistent.json", "--date", day(0))[0], 2)


if __name__ == "__main__":
    unittest.main()
