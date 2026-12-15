"""Offline regression tests for the offer-hunter bundled scripts."""
import copy
import datetime as dt
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

REPO = Path(__file__).resolve().parents[1]
SKILL = REPO / 'skills/offer-hunter'
TODAY = dt.date.today().isoformat()

EXISTING = ('# keep me\ntitle: Acme Free Tier\nprovider: Acme\ncategory: api_provider\n'
            'amount: $5 in credits\nexpiry_date: null\nsource_url: https://acme.example/pricing\n'
            'verified_date: 2020-01-01\nverification: social_proof\nreview_status: verified\n'
            'signup: required\n')

LIVE_NEW = {
    'id': 'x-01', 'label': 'Nova — launch credit', 'verdict': 'live', 'reason': 'official page',
    'action': 'new', 'slug': 'nova-launch-credit', 'distinct_from': None,
    'offer': {'title': 'Nova Launch Credit', 'provider': 'Nova', 'category': 'coding',
              'amount': '$20 in credits', 'expiry_date': None,
              'source_url': 'https://nova.example/pricing', 'signup': 'required'},
    'value': {'usd': 20, 'tokens': None, 'period': 'one_time', 'unlimited': False,
              'basis': 'Pricing page: $20 in credits'},
    'evidence_url': 'https://nova.example/pricing', 'quote': 'New accounts get $20 in credits.',
    'references': [{'url': 'https://nova.example/pricing', 'title': 'Pricing',
                    'text': 'New accounts get $20 in credits.'}],
    'lead': {'type': 'x', 'url': 'https://x.com/nova/status/1', 'author': 'Nova', 'handle': '@nova',
             'date': '2026-10-01', 'text': '$20 free credits', 'matches_official': True},
    'summary': 'Nova grants $20 in credits.', 'claim_steps': ['Sign up.'],
}


class OfferHunterTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.offers = self.root / 'offers'
        (self.offers / 'details').mkdir(parents=True)
        (self.offers / 'acme-free-tier.yaml').write_text(EXISTING)

    def run_script(self, script, *args, ok=True):
        result = subprocess.run([sys.executable, str(SKILL / 'scripts' / script), *map(str, args)],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0 if ok else 1, result.stderr)
        return result

    def write(self, name, doc):
        path = self.root / name
        path.write_text(json.dumps(doc))
        return path

    def shortlist(self, verdicts, ok=True, max_n=10):
        snap = self.run_script('catalog_snapshot.py', '--today', TODAY, '--offers-dir', self.offers)
        snapshot = json.loads(snap.stdout)
        snapshot['today'] = TODAY
        cands = [{'id': v['id']} for v in verdicts]
        result = self.run_script('shortlist.py', '--snapshot', self.write('snap.json', snapshot),
                                 '--candidates', self.write('cands.json', cands),
                                 '--verdicts', self.write('verdicts.json', verdicts),
                                 '--max', max_n, ok=ok)
        return json.loads(result.stdout) if ok else result

    def test_bundled_files_exist(self):
        for name in ('SKILL.md', 'agents/scout.md', 'agents/verifier.md', 'references/sources.md',
                     'references/web-tools.md', 'references/trust-and-value.md',
                     'references/publish.md', 'scripts/common.py', 'scripts/catalog_snapshot.py',
                     'scripts/shortlist.py', 'scripts/write_offers.py', 'scripts/check_scope.py',
                     'scripts/render_pr.py', 'scripts/start_run.sh'):
            with self.subTest(name=name):
                self.assertTrue((SKILL / name).is_file(), name)

    def test_new_offer_selected_and_written(self):
        doc = self.shortlist([LIVE_NEW])
        self.assertEqual([e['slug'] for e in doc['selected']], ['nova-launch-credit'])
        entry = doc['selected'][0]
        self.assertEqual(entry['offer']['verification'], 'social_proof')
        self.assertEqual(entry['offer']['review_status'], 'under-review')
        out = self.run_script('write_offers.py', '--shortlist', self.write('short.json', doc),
                              '--offers-dir', self.offers)
        applied = json.loads(out.stdout)
        self.assertEqual(applied['writes'], 2)
        yaml_text = (self.offers / 'nova-launch-credit.yaml').read_text()
        self.assertIn('amount: $20 in credits', yaml_text)
        self.assertIn(f'verified_date: {TODAY}', yaml_text)
        detail = json.loads((self.offers / 'details/nova-launch-credit.json').read_text())
        self.assertEqual([p['type'] for p in detail['social_proof']], ['link', 'x'])
        sys.path.insert(0, str(REPO / 'scripts'))
        from offer_model import load_offers
        self.assertEqual(len(load_offers(str(self.offers))), 2)

    def test_below_floor_rejected(self):
        small = copy.deepcopy(LIVE_NEW)
        small['value'] = {'usd': 1, 'tokens': 50_000, 'period': 'one_time', 'unlimited': False,
                          'basis': '$1 credit'}
        doc = self.shortlist([small])
        self.assertEqual(doc['selected'], [])
        self.assertIn('value floor', doc['rejected'][0]['reason'])

    def ambassador(self, benefit, page_text='Selected ambassadors get a free Pro plan and API credits.'):
        lead = copy.deepcopy(LIVE_NEW)
        lead['offer'].update(title='Nova Ambassador Program', category='ambassador',
                             amount='Free Pro plan and API credits for selected ambassadors',
                             source_url='https://nova.example/ambassadors')
        lead.update(slug='nova-ambassador-program', evidence_url='https://nova.example/ambassadors',
                    quote=page_text,
                    references=[{'url': 'https://nova.example/ambassadors', 'title': 'Ambassadors',
                                 'text': page_text}])
        lead['value'] = {'usd': None, 'tokens': None, 'period': 'one_time', 'unlimited': False,
                         'basis': 'Program page names no figure', 'benefit': benefit}
        return lead

    def test_ambassador_with_quoted_benefit_skips_floor(self):
        doc = self.shortlist([self.ambassador('a free Pro plan and API credits')])
        self.assertEqual([e['slug'] for e in doc['selected']], ['nova-ambassador-program'])

    def test_ambassador_without_quoted_benefit_rejected(self):
        cases = {
            'missing': (None, 'needs value.benefit'),
            'vague': ('exclusive perks', 'no concrete benefit'),
            'paraphrased': ('free Pro subscription', 'not quoted verbatim'),
        }
        for name, (benefit, reason) in cases.items():
            with self.subTest(name=name):
                page = 'Selected ambassadors get exclusive perks.' if name == 'vague' else None
                lead = self.ambassador(benefit, page) if page else self.ambassador(benefit)
                doc = self.shortlist([lead])
                self.assertEqual(doc['selected'], [])
                self.assertIn('value floor', doc['rejected'][0]['reason'])
                self.assertIn(reason, doc['rejected'][0]['reason'])

    def test_ambassador_vague_phrases_rejected(self):
        for benefit in ('tokens of appreciation', 'membership in our private community',
                        'pro tips', 'we plan meetups', 'free to plan meetups',
                        'no credit card required', 'credit to creators', 'credit-based rewards',
                        'no subscription needed', 'paid subscription required'):
            with self.subTest(benefit=benefit):
                doc = self.shortlist([self.ambassador(benefit, f'Ambassadors get {benefit}.')])
                self.assertEqual(doc['selected'], [])
                self.assertIn('no concrete benefit', doc['rejected'][0]['reason'])

    def test_ambassador_concrete_plan_and_subscription_pass(self):
        for benefit in ('Full Higgsfield plan, renewed every month', 'a free ChatGPT Plus subscription',
                        'a 12-month subscription', 'Pro subscription for 3 months'):
            with self.subTest(benefit=benefit):
                doc = self.shortlist([self.ambassador(benefit, f'Ambassadors get {benefit}.')])
                self.assertEqual([e['slug'] for e in doc['selected']], ['nova-ambassador-program'])

    def test_ambassador_one_word_benefit_rejected(self):
        for benefit in ('credits', 'Stipend'):
            with self.subTest(benefit=benefit):
                doc = self.shortlist([self.ambassador(benefit, f'Ambassadors get {benefit}.')])
                self.assertEqual(doc['selected'], [])
                self.assertIn('single word', doc['rejected'][0]['reason'])

    def test_ambassador_benefit_matches_whole_words_only(self):
        doc = self.shortlist([self.ambassador('API credits and Pro',
                                              'Ambassadors get API credits and Program access.')])
        self.assertEqual(doc['selected'], [])
        self.assertIn('not quoted verbatim', doc['rejected'][0]['reason'])
        doc = self.shortlist([self.ambassador('api credits and PRO plan',
                                              'Ambassadors get API credits and\n Pro plan access.')])
        self.assertEqual([e['slug'] for e in doc['selected']], ['nova-ambassador-program'])

    def test_catalog_ambassador_benefits_pass(self):
        # Benefit sentences quoted in offers/*ambassador*.yaml headers.
        quotes = {
            'capy': ('A free Capy Max plan', 'A free Capy Max plan on one Capy organization.'),
            'firecrawl': ('250,000 credits / month', 'Ambassador 250,000 credits / month'),
            'heygen': ('complimentary HeyGen generative credits',
                       'Be award complimentary HeyGen generative credits to create more videos.'),
            'kimi': ('Receive Kimi API credits',
                     'Receive Kimi API credits, ambassador resources, and community support.'),
            'mistral': ('free API credits on Studio',
                        'Free credits: Mistral Ambassadors will receive free API credits on Studio.'),
        }
        for name, (benefit, page) in quotes.items():
            with self.subTest(offer=name):
                doc = self.shortlist([self.ambassador(benefit, page)])
                self.assertEqual([e['slug'] for e in doc['selected']], ['nova-ambassador-program'])

    def test_ambassador_benefit_must_come_from_the_official_site(self):
        lead = self.ambassador('a free Pro plan and API credits', 'Apply to become an ambassador.')
        lead['references'].append({'url': 'https://blog.other.example/nova', 'title': 'Blog',
                                   'text': 'Selected ambassadors get a free Pro plan and API credits.'})
        doc = self.shortlist([lead])
        self.assertIn('not quoted verbatim', doc['rejected'][0]['reason'])

    def test_non_ambassador_keeps_floor_even_with_benefit(self):
        small = copy.deepcopy(LIVE_NEW)
        small['quote'] = small['references'][0]['text'] = 'New accounts get a free Pro plan.'
        small['value'] = {'usd': None, 'tokens': None, 'period': 'one_time', 'unlimited': False,
                          'basis': 'No figure', 'benefit': 'a free Pro plan'}
        doc = self.shortlist([small])
        self.assertEqual(doc['selected'], [])
        self.assertEqual(doc['rejected'][0]['reason'],
                         'below the value floor ($5 or 100,000 tokens per month-equivalent)')

    def test_daily_allowance_counts_as_month(self):
        daily = copy.deepcopy(LIVE_NEW)
        daily['value'] = {'usd': None, 'tokens': 10_000, 'period': 'day', 'unlimited': False,
                          'basis': '10k tokens per day'}
        self.assertEqual(len(self.shortlist([daily])['selected']), 1)

    def test_update_changes_only_safe_fields(self):
        upd = copy.deepcopy(LIVE_NEW)
        upd.update(id='r-01', action='update', slug='acme-free-tier',
                   offer={'title': 'Acme Free Tier', 'provider': 'Acme', 'category': 'api_provider',
                          'amount': '$25 in credits', 'expiry_date': None,
                          'source_url': 'https://acme.example/pricing', 'signup': 'required'},
                   evidence_url='https://acme.example/pricing',
                   references=[{'url': 'https://acme.example/pricing', 'title': 'Acme',
                                'text': 'Now $25 in credits.'}])
        doc = self.shortlist([upd])
        self.assertEqual(doc['selected'][0]['changes'],
                         [{'field': 'amount', 'from': '$5 in credits', 'to': '$25 in credits'}])
        self.assertEqual(doc['selected'][0]['offer']['review_status'], 'verified')
        self.run_script('write_offers.py', '--shortlist', self.write('short.json', doc),
                        '--offers-dir', self.offers)
        text = (self.offers / 'acme-free-tier.yaml').read_text()
        self.assertIn('amount: $25 in credits', text)
        self.assertIn('# keep me', text)
        self.assertIn('review_status: verified', text)

    def test_unchanged_update_and_duplicate_source_rejected(self):
        same = copy.deepcopy(LIVE_NEW)
        same['offer']['source_url'] = 'https://acme.example/pricing/'
        same['offer']['provider'] = 'Other'
        same['evidence_url'] = same['references'][0]['url'] = 'https://acme.example/pricing'
        result = self.shortlist([same], ok=False)
        self.assertIn('already listed as', result.stderr)
        same['distinct_from'] = 'acme-free-tier is a different program on the same models page'
        self.assertEqual(len(self.shortlist([same])['selected']), 1)

    def test_same_provider_needs_distinct_from(self):
        twin = copy.deepcopy(LIVE_NEW)
        twin['offer']['provider'] = 'Acme'
        twin['slug'] = 'acme-startup-credit'
        self.assertIn('distinct_from', self.shortlist([twin], ok=False).stderr)
        twin['distinct_from'] = 'acme-free-tier is the free tier; this is the startup grant'
        self.assertEqual(len(self.shortlist([twin])['selected']), 1)

    def test_offsite_evidence_and_social_source_rejected(self):
        bad = copy.deepcopy(LIVE_NEW)
        bad['offer']['source_url'] = 'https://x.com/nova/status/1'
        self.assertIn('source_url', self.shortlist([bad], ok=False).stderr)

    def test_missing_verdict_fails_coverage(self):
        snap = self.write('snap.json', {'today': TODAY, 'offers': [], 'pending': []})
        result = self.run_script('shortlist.py', '--snapshot', snap,
                                 '--candidates', self.write('c.json', [{'id': 'a'}, {'id': 'b'}]),
                                 '--verdicts', self.write('v.json', [dict(LIVE_NEW, id='a')]), ok=False)
        self.assertIn('no verdict for: b', result.stderr)

    def test_cap_and_rank(self):
        records = []
        for i, usd in enumerate((10, 50, 30)):
            rec = copy.deepcopy(LIVE_NEW)
            rec.update(id=f'w-0{i}', slug=f'nova-offer-{i}')
            rec['offer'] = dict(rec['offer'], provider=f'Nova{i}', source_url=f'https://nova{i}.example/p')
            rec['evidence_url'] = f'https://nova{i}.example/p'
            rec['references'] = [{'url': rec['evidence_url'], 'title': 't', 'text': 'x'}]
            rec['value'] = dict(rec['value'], usd=usd)
            records.append(rec)
        doc = self.shortlist(records, max_n=2)
        self.assertEqual([e['slug'] for e in doc['selected']], ['nova-offer-1', 'nova-offer-2'])
        self.assertIn('top 2', doc['rejected'][0]['reason'])

    def test_lookalike_multilabel_domain_rejected(self):
        bad = copy.deepcopy(LIVE_NEW)
        bad['offer']['source_url'] = 'https://brand.co.uk/offer'
        bad['evidence_url'] = bad['references'][0]['url'] = 'https://attacker.co.uk/offer'
        self.assertIn('differs from source_url site', self.shortlist([bad], ok=False).stderr)
        bad['evidence_url'] = bad['references'][0]['url'] = 'https://docs.brand.co.uk/credits'
        self.assertEqual(len(self.shortlist([bad])['selected']), 1)

    def test_same_provider_twice_in_one_run(self):
        first, second = copy.deepcopy(LIVE_NEW), copy.deepcopy(LIVE_NEW)
        second.update(id='x-02', slug='nova-student-credit')
        second['offer'] = dict(second['offer'], source_url='https://nova.example/students')
        second['evidence_url'] = second['references'][0]['url'] = 'https://nova.example/students'
        doc = self.shortlist([first, second])
        self.assertEqual(len(doc['selected']), 1)
        self.assertIn('same provider', doc['rejected'][0]['reason'])

    def test_bad_types_name_the_id(self):
        bad = copy.deepcopy(LIVE_NEW)
        bad['offer']['provider'] = 42
        bad['claim_steps'] = 'Signup'
        self.assertIn('x-01: offer.provider', self.shortlist([bad], ok=False).stderr)

    def test_start_run_rejects_bad_category(self):
        result = subprocess.run(['bash', str(SKILL / 'scripts/start_run.sh'), '--mode', 'report',
                                 '--categories', 'llm'], capture_output=True, text=True, cwd=REPO)
        self.assertEqual(result.returncode, 1)
        self.assertIn("unknown category 'llm'", result.stderr)

    def test_start_run_keeps_state_out_of_git_dir(self):
        repo = self.root / 'repo'
        shutil.copytree(SKILL, repo / 'skills/offer-hunter')
        (repo / 'scripts').mkdir()
        shutil.copy(REPO / 'scripts/offer_model.py', repo / 'scripts/offer_model.py')
        for cmd in (['init', '-q'], ['add', '-A'],
                    ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']):
            subprocess.run(['git', *cmd], cwd=repo, check=True, capture_output=True)

        def start():
            result = subprocess.run(['bash', 'skills/offer-hunter/scripts/start_run.sh', '--mode', 'report'],
                                    cwd=repo, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            return result.stdout

        legacy = repo / '.git/offer-hunter/state.env'
        legacy.parent.mkdir()
        legacy.write_text('today=2020-01-01\n')
        out = start()
        self.assertIn('run=new', out)
        work = Path(out.split(' work=', 1)[1].split()[0])  # the script's own date, not the test's
        self.assertEqual(work.parent, (repo / '.offer-hunter').resolve())
        self.assertTrue((repo / '.offer-hunter/state.env').is_file())
        self.assertFalse(legacy.exists())  # pre-1.2.1 state is retired, never read
        self.assertEqual(len(list(legacy.parent.glob('state.env.retired-*'))), 1)
        self.assertIn('run=new', start())  # an empty work folder is not a resumed run
        (work / 'leads-web.json').write_text('[]')
        status = subprocess.run(['git', 'status', '--porcelain', '--untracked-files=all'], cwd=repo,
                                capture_output=True, text=True, check=True).stdout
        self.assertEqual(status, '')
        self.assertIn('run=resumed', start())
        self.assertEqual((work / 'leads-web.json').read_text(), '[]')
        state_line = '. "$(git rev-parse --show-toplevel)/.offer-hunter/state.env" && cd "$REPO" || exit 1'
        self.assertIn(state_line, (SKILL / 'SKILL.md').read_text())
        bound = subprocess.run(['bash', '-c', state_line + '; printf "%s|%s" "$W" "$mode"'], cwd=repo / 'skills',
                               capture_output=True, text=True)
        self.assertEqual(bound.stdout, f'{work.resolve()}|report', bound.stderr)

    def test_render_escapes_untrusted_text(self):
        evil = copy.deepcopy(LIVE_NEW)
        evil['quote'] = 'Free <script>x</script> | @everyone `rm` fixes #12'
        evil['references'][0]['text'] = evil['quote']
        doc = self.shortlist([evil])
        body = self.run_script('render_pr.py', '--shortlist', self.write('s.json', doc),
                               '--mode', 'pr', '--issue', 7).stdout
        self.assertTrue(body.startswith('Closes #7\n'))
        self.assertNotIn('<script>', body)
        self.assertNotIn('@everyone', body)
        self.assertNotIn('#12', body)
        self.assertIn('## Decision', body)


if __name__ == '__main__':
    unittest.main()
