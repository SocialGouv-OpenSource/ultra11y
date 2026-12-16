# Contributing to ultra11y

Thanks for helping make the web accessible. ultra11y audits against **RGAA 4.1.2**, the
French State's accessibility standard, and that is the only standard it reports against.
Internally the engine is keyed on **WCAG 2.2 Level AA** success criteria — every RGAA
criterion cites the WCAG criteria it maps onto, and the RGAA results are derived from them —
but WCAG never reaches a reader except as that mapping (« RGAA 1.1 (WCAG 1.1.1) »).

## Repo basics

- Node ≥ 22.18, pnpm. `pnpm install`, then:
  - `pnpm test` — Vitest suite
  - `pnpm typecheck` — `tsc --noEmit`
  - `pnpm lint` / `pnpm lint:fix` — Biome
  - `pnpm run build` — bundle the engine (tsup → `scripts/ultra11y.mjs`, mirrored into the skill)
  - `pnpm run check:build` — verify the bundle is reproducible and the skill bundle is intact
- The engine is **zero runtime dependencies** and **install-free** (`npx skills add SocialGouv-OpenSource/ultra11y`).
  Anything you add must keep that true: data is bundled via static `import`, never read from disk at runtime.

## The RGAA data

The RGAA criteria, tests, glossary and their WCAG mapping live in `src/data/standards/rgaa.json`
(+ `rgaa.glossary.json`), built from the official DINUM source by `scripts/build-pack-rgaa.mjs`
(`pnpm build:pack:rgaa`, checked by `pnpm check:pack:rgaa`) — never hand-edit them. The JSON
"pack" format and its loader (`src/standards/`) are internal plumbing: there is no user-facing
command or flag to load another standard.

A criterion WCAG has dropped but RGAA still publishes (8.1, 8.2) carries a dated
`normativeTreatment`, written once in `NORMATIVE_TREATMENTS` in that script. Change it only when
DINUM publishes a change, and update `checkedOn` with the source.

## The frozen RGAA reference

`tests/fixtures/rgaa-golden/` is what the engine is measured against: two golden pages, an offline
mini-site in two variants (`site/`), its journeys, the few pages the trap catalogue adds (`cases/`,
with the journeys that reach their states), the browser captures of each state (`rendered/`) and the expected verdicts (`truth/`, `*.expected.json`). `reference.json` holds the sha256 of every
file, the recording parameters and the numbered revisions; the application of the full-audit run is
frozen with it.

- `node scripts/reference-corpus.mjs` checks that nothing moved; `--serve` serves the mini-site.
- `node scripts/record-rgaa-golden.mjs pages|cases|site|seal --change "…"` records captures again, or
  only seals a change of the truth, as a new revision. Do it in a pull request of its own, never in
  the one that fixes the engine: an expected verdict does not move to make a test pass.
  `cases --only page-4,page-7` records new pages without touching the captures already frozen, nor what
  `journey-runs.json` says of the other journeys.
- **What the truth says of an existing entry does not change in silence.** A verdict, a test, a
  subject, a state or a forbidden outcome that is no longer stated needs its own line in `--change`,
  `<id>: <why>`: `b/logo-link` for a case, `b/6.2` for an inventory, `conforme/6.2` for a golden page,
  the bare id for a trap. CI fails without it. What is added to an entry needs none. A change of the
  truth that comes with one of `src/` is pointed out, and not blocked.
- **The captures are replayed.** CI records the mini-site again and compares its DOM and its probes,
  but for what a text loses when it is enlarged, spaced or narrowed: the fonts of the machine decide.
  A fix of a collector changes what it records: add the fields to `DRIFT` (`scripts/qualify.mjs`),
  with the date and the ticket. The next recording, in its own pull request, empties the entry, and
  the check fails until it does. Every check lists the drift that remains.
- An expected non-conformity says where it is. In `non-conforme.expected.json` each one lists its
  `subjects`: an id, the official test it fails, a selector and the number of elements it matches,
  the reason, and `atLeast` when one defect shows on any of several elements. List every occurrence
  of the criterion on the page: what is charged elsewhere counts as invented. Selectors are checked
  against the page and its capture (`tests/reference-corpus.test.ts`).
- The other verdicts of the golden pages rest on something too. A C names its `subject`, the elements
  it was read on. An NA gives its `absence`: a selector, or a pattern for the source, that finds
  nothing on the page, and finds something on the twin page when the criterion applies there. A
  `manual` says what is `missing` to conclude. A reason that says « For the reviewer » points at what
  nothing in the reference shows.
- A truth rests on the official test it cites, never on what the engine said. When the engine
  disagrees, the truth stays and `KNOWN_GAPS` (`tests/rgaa-golden.test.ts`) names its owner; an
  entry that no longer happens fails until it is removed.
- Entries are `pending-human-review` until a person has checked them (« Reviewing the truth » below).
- Pages carry no comment, id or name that tells the expected verdict, and the truth is never handed
  to a model under evaluation.

### Reviewing the truth

It takes a person who knows the RGAA. No coding agent may answer, nor record the answers.

```sh
node scripts/reference-review.mjs                  # writes the page, outside the repository (--lang en)
node scripts/reference-review.mjs --apply <answers.json> --by "<name>"    # records what was agreed with
node scripts/reference-review.mjs --status [--answers <answers.json>]     # where the review stands
```

- The page shows each expected verdict beside the official test and the recorded state. Answer « I
  agree », « I disagree » or « I cannot tell »; the last two need a comment. Stop and resume at will:
  the answers stay in the browser, and the exported file is what `--apply` reads. Parts can be
  recorded as you go.
- `--apply` writes `{ "reviewedBy", "date", "revision" }` on the entries agreed with and seals a
  revision. The name becomes public. The rest stays pending and is printed with its comment: a
  disputed verdict is corrected by hand, in its own pull request, never by the tool.
- A line of the inventory that cases support is reviewed once those cases are, and a trap that points
  at a case once both are. Nobody is asked twice.
- `reference.json` keeps the revision of the last change of each entry. An entry that changes after
  its review has to be put back to `pending-human-review`: the integrity check refuses it otherwise.
  It does not follow the pages: when one changes, put back by hand the entries it carries.
- A recorded review moves the hash of the truth, so a qualification made before it is stale. Review
  first, then run the campaign.

### The trap catalogue

`truth/traps.json` indexes the mistakes that must not come back: the case (page, state, subject),
the official test, the verdict expected, the verdict or the criterion forbidden, the
counter-example and the owning tickets. `scripts/trap-catalogue.mjs` holds any output to it, the
engine's as well as a first draft or a judged output, and tells a defect found, missed, left open,
charged elsewhere, charged or counted twice, or invented, from evidence that is missing.

- **A confirmed error adds a case.** Point at a case of the mini-site (`ref`) when it has one, add a
  page to `cases/` otherwise, name a counter-example of the opposite verdict, and seal a revision.
  A new page goes to a unit of its own in `CASE_UNITS` (`scripts/trap-catalogue.mjs`), or to the last
  one that has no frozen answer: added to `cases`, it would change the prompts those answers are about.
- **Each entry says what became of the mistake.** `fix` names the pull request that corrected it and a
  test that holds it, by its file and its title: the check refuses a file or a title that is not there.
  Where there is none, `noFix` says why: `control:` a counter-example that never went wrong, `held:` a
  defect the engine never lost, `open:` a gap nothing has closed, which is then in `KNOWN_GAPS`. The
  pull request that fixes a gap turns its `noFix` into a `fix`. Neither is part of the verdict, so they
  need no line in `--change`. They do change the entry: one already reviewed goes back to pending.
- **An error no case can hold is written down too.** A case is a capture, or a property of the engine
  or of the judgement chain (`chain`). What neither can show (a page that changes while it is being
  measured, a name that opens a rate and moves no verdict) goes to `withoutCase` in the same file:
  the pull request, the error, why no case holds it, and the test that does. The check asks for the
  four.
- See it fail on the current engine first. The gap goes to `KNOWN_GAPS` as `trap <case> <outcome>`,
  with its ticket; the pull request that fixes it removes the line.
- A defect that the engine only hands to the judge, with its subject, is listed in `HANDED_OVER`. The
  five stable criteria (6.2, 7.1, 10.1, 11.13, 12.8) may not be: there it is a gap.
- A fix does not pass by turning a non-conformity into « to assess », NA or another criterion. Outside
  the catalogue as well: `GOLDEN_OPEN` (same test file) is the exact list of the failures of the
  golden page that the engine leaves open, and `tests/judgment-benchmark.test.ts` holds the same list
  for the frozen answers, stage by stage.

### Measuring the AI judgement

`scripts/judgment-run.mjs` runs the audit path of the skill over the captures of the reference, and
`scripts/judgment-eval.mjs` holds what it wrote to the truth. Neither is published.

```sh
# the plan, and its estimated cost: calls nothing
node scripts/judgment-run.mjs --command "<harness, prompt on its stdin>" --model <id> \
  --price-input <usd per million> --price-output <usd per million>
# the same with --out <dir> --execute: the PAID run. Never in CI, which the runner refuses
node scripts/judgment-run.mjs … --out <dir> --execute
# the frozen answers, replayed: no model
node scripts/judgment-run.mjs --answers tests/fixtures/judgment-benchmark/answers.json --out <dir>
# the figures, in Markdown or with --json; --reference tells what moved since an earlier run
node scripts/judgment-eval.mjs <dir>/pass-1 <dir>/pass-2 … [--reference <run dir>] [--json]
```

- **Four stages stay apart**: the engine alone, the first draft, the grid after the second reading,
  the final grid after the trial. `judge.json` holds the decisions of the second reading as the
  engine records them. `--first-draft-only` stops before it, and it is then reported absent.
- **A pass is identified**: hashes of the captures, the engine, the standard, the skill and the
  prompts; harness, model asked and model reported; parameters, « not exposed » when nobody declares
  them with `--param`. Two passes that differ by any of these are not comparable, and the evaluator
  says whether the evidence or the configuration changed.
- **Two complete passes to investigate, three to qualify.** The spread is given pass by pass, never
  averaged. Nothing here is a conformance rate, nor a ranking of models.
- **A failure is found where it is, or not found.** On the golden pages as on the mini-site, an NC
  without an occurrence, or on another element, is a mistake. A defect of the whole page (no doctype,
  no landmark) has `html` or `body` for subject: there, any element of the page is accepted.
- **Where the truth says nothing, nothing is counted.** A criterion without an expected verdict on a
  page or state is neither right nor wrong: these cells have their own figure (`silentTruth`), and a
  failure found on one is listed « to review ». It stays invented when the inventory of the variant
  says the criterion is met or not applicable.
- **A row can be argued from.** With `--json`, each criterion carries the findings, what the judge
  cited, the reasons it gave up to that stage, and the tickets of the catalogue that own its known
  errors. The pages of the catalogue have no inventory: their rows are one page and one criterion, with
  what the judge decided and cited there. What it said of the whole unit comes after, marked
  `of: "unit"`.
- **The judge must not reach the truth.** Each unit is judged in its own temporary directory, which
  holds its captures and the engine, under neutral names; the runner stops if that directory, the
  prompts, the command or the environment holds an expected answer or names a checkout. It does not
  jail the harness: use one that reads nothing outside its working directory (flags such as
  `-p --output-format json --restricted --strict-mcp-config --setting-sources project
  --no-session-persistence`).
- **The harness** is killed at `--timeout`, with what it started. Three calls in a row that fail end
  the pass, and a pass where nothing was answered ends the run. `--max-cost` counts what the harness
  reports, else its tokens at the prices given, else the estimate. Nothing is resumed: an unfinished
  pass stays as it is, and another one takes another `--name`. The exit code is 1 when a pass is
  incomplete. `tests/fixtures/judgment-harness/` is a harness that calls no model, to try all this.
- `--provider` records who serves the model. The format of the answers and the model are read off
  them. What nobody says is « not exposed ».
- Outputs stay out of the repository. They are scrubbed of secrets, session ids and local paths;
  read them before you share them all the same. The command is recorded without its credentials
  (`--auth <v>`, `--auth=<v>`, `API_KEY=<v>`, the whole value of a header, a URL with a user), and
  with everything else. The release check looks for what is left, with a rule of its own.
  Prefer an environment variable: a secret nobody names as one cannot be told from a setting.
- `tests/fixtures/judgment-benchmark/answers.json` holds the answers an open-weights model gave
  once, as it gave them, with the model, the date and the hash of each prompt. They are test data,
  not a measure of that model. Never write or correct one by hand: the wrong answers of the tests
  are derived from them by code (`tests/judgment-benchmark.test.ts`).

### Qualifying a release

`scripts/qualify.mjs` answers for one commit: may it be released? It calls no model. The Release
workflow runs it on the very SHA it publishes, before anything else, and stops when it says no. CI
runs it with `--advisory`: a pull request never fails for lack of a campaign, it is told that the
next release needs one. Nothing starts a release, or a campaign, by itself.

**As of its first entry, the repository is not qualified**: no real campaign has run. The next
release is blocked until a campaign passes, or a named person records a waiver.

`qualification.json` is the record: what was qualified, when, by whom, why. Entries are added, never
edited nor removed, failed campaigns included; CI and the release compare it with the main line. It
keeps the hashes of eight groups, and one that moved makes the qualification stale:

| Group | What is hashed |
|---|---|
| engine | the published bundle and `dist/` (the version number apart); the prompts it writes are in it |
| pack | `src/data/` |
| skill | `skills/`, the prompt templates |
| harness | the hooks and plugins, the runner, the evaluator, the frozen answers |
| collectors | what `scan` and `journey run` reach in `src/` by their imports, the versions of the browser and of axe, the recording script |
| model | `configuration` in the record: the harness and the model ultra11y is qualified with |
| corpus | the pages and captures of the frozen reference |
| truth | its grids and traps |

The answer is one of five:

- `required-missing`: something moved, and nobody ran the campaign nor explained why none is needed.
- `not-required`: the change is **shown** to reach nothing the judge reads. `--no-campaign` checks it:
  what each of the three phases hands over, prompts, briefs and contracts, and the replay of the
  frozen answers, down to the figures, must be what they were when the last state was qualified.
  Otherwise it is refused, and it always is for the model, the corpus and the truth. The rule is
  short: one word the judge reads has changed, in any phase, so a campaign is required. What it
  never reads, such as the prose of the skill, requires none: say in the reason why it is without
  effect. The phases are read on the whole reference before any answer, and on the frozen answers
  after it. What the judge would ask of the engine by itself is not covered.
  That trace reads the frozen captures. So when the collectors changed, `--no-campaign` also records
  the whole reference again, in a browser, and is refused unless every capture is the same. Run it on
  the kind of machine that recorded the reference: sizes depend on its fonts. A drift already known
  refuses it too: record the reference again first. The corpus then moves, and a campaign is required.
  Left out of the comparison, because they change from one run to the next: the date of a capture, the
  time the page was watched and its frame rate, the delay before a message, the sizes in pixels a
  probe quotes, and the colours of the blinking text of a golden page.
- `required-passed`, `failed`: the thresholds below.
- `not-comparable`: the campaign holds, but another model, harness, parameter, evidence or truth than
  the reference forbids to conclude on a regression. So does a model that answered under another name
  than the one asked, the first campaign included, and a reference whose second reading is not whole.
  And so does a unit of the campaign that the reference only keeps as an earlier one knew it, because
  nobody ran it under these conditions or read it against this truth: the units are named.
  It is no failure, and it does not ship either.

The thresholds apply pass by pass, never to a mean:

- At least 3 complete passes of one configuration.
- The second reading answers for every status and every finding of the first draft: one left out,
  read in another state or not judged is a failure.
- No unjustified conformity, in any pass.
- No unjustified « not applicable » the reference did not have, in any pass. A pass cut short counts
  here, for the units it finished: it does not make the three, and what it got wrong stays wrong.
- No mistake repeated over two passes or more that no pass of the reference made. A defect that goes
  back to « to assess » is such a mistake, and so is one lost where the reference had charged it twice.
  Each one is said to come from the judgement, or from the
  evidence or instructions it was handed.
- No wrong answer the second reading or the trial brought, repeated over two passes or more, whatever
  else they corrected.
- A unit left out of the campaign receives what it received in the reference, read against the same
  truth. It is held to these thresholds too, as the reference knows it.

False positives, missed, misclassified and open defects are counted apart, against the reference, and
what remains is listed as a known limit. Each needs a reason of its own: the check names those that
have none, and does not block for it. What a single pass lost, and a known mistake seen in more
passes than before, are named, to be looked into: say in the reason what you made of them. A
failure stays: running the campaign again on the same state does not erase an unjustified verdict
or a regression, even when the new campaign fails on something else. The first campaign has no reference: it is held to the truth alone.

```sh
# 1. the paid runs, by hand, never in CI: see above for the price and the precautions.
node scripts/judgment-run.mjs … --out <dir> --execute
# 2. declare "configuration": { "harness": …, "model": … } in qualification.json, as the runs name them;
#    "reportedAs": […] if the harness reports that model under other names, "provider" if it matters
# 3. read the report, then record the runs: they must be of this very checkout
node scripts/judgment-eval.mjs <dir>/pass-1 <dir>/pass-2 <dir>/pass-3
node scripts/qualify.mjs --campaign <dir>/pass-1 <dir>/pass-2 <dir>/pass-3 \
  --by "<who>" --reason "<what the report shows>" --raw "<where the outputs are kept>"
# or, when nothing the judge reads moved
node scripts/qualify.mjs --no-campaign --by "<who>" --reason "<why>"
# or the decision of a person
node scripts/qualify.mjs --waive --by "<who>" --reason "<why>"
# then say why each known limit is accepted: [{ "ids": ["missed b/accueil 6.2 logo", …], "reason": "…" }]
node scripts/qualify.mjs --limits <file> --by "<who>" --reason "<what was looked at>"
# 4. commit qualification.json, alone or with the change, then ask again
node scripts/qualify.mjs
```

- **The raw outputs stay out of the repository.** Keep the run directories whole, `raw/` included,
  where the maintainers can read them later; the entry says where, with the sha256 of each.
- **A change of the truth costs no model.** Commit it as a new revision, then record the same runs
  again: with `--reference <run dir>`, once per run, the passes of the last qualified campaign are
  read against the new truth too. It only works if nothing else moved. The reference is held to what a
  campaign is: three distinct complete passes of one configuration, all of the qualified engine.
- **A reason for a limit** covers the mistakes it names, as `--json` lists them under `limits`: one
  reason may name fifty, none covers « the rest ». It holds in the next campaigns as long as the
  mistake does.
- **Another model, harness or corpus** has no comparable reference. Either run the last qualified
  engine again under the new conditions and give those runs with `--reference`, or let a person
  accept the campaign as the new reference with `--waive`.
- **A waiver** names a person and a reason, covers the state it was given for and what was known
  then. It never covers an unjustified conformity or a confirmed regression, and one given without a
  campaign is no base for the next release.
- **Part of the reference** (`--units`) can be enough for a change that reaches nothing else: the
  other units must receive the same prompts. The first campaign covers it all. When the truth changed,
  give the runs of the reference with `--reference`: a unit nobody read against the new truth cannot
  be left out. Nor can a unit nobody ran under the harness, the model, the parameters and the evidence
  of the campaign: after any of them changed, run it again.
- **A session counts once.** A run given twice, as a pass or as its own reference, is refused before
  any figure, by `judgment-eval.mjs` as by `qualify.mjs`.
- The figures qualify ultra11y with one configuration. They rank no model and no provider.

### When a verdict is wrong

1. **Reproduce** it on the current engine, on a synthetic page.
2. **Add the case**: the fixture, its capture, the expected verdict and its counter-example in the
   trap catalogue, under the ticket, in a new revision. It is permanent: a case that leaves the truth
   turns CI red unless a revision names it and says why.
3. **See the test red**, and list the gap in `KNOWN_GAPS` with its owner if the fix comes later.
4. **Fix.** The line of `KNOWN_GAPS` goes; the finding must be charged, not gone. The entry names the
   fix and its test.
5. **Run the deterministic tests.**
6. **Analyse the impact**: `node scripts/qualify.mjs` says what moved. Does it reach the judgement, or
   the evidence it receives?
7. **Run a campaign** if it does, over the scope it reaches, and write down why if it does not.
8. **Compare** with the reference, pass by pass, each stage apart.
9. **Check the release**: the Release workflow asks again, on its own commit.

A ticket on a wrong verdict closes with the case and the test that failed without the fix.

## PR checklist

- [ ] Tests added; `pnpm test`, `pnpm typecheck`, `pnpm lint` green.
- [ ] `pnpm run check:build` green (bundle reproducible).
- [ ] Every user-visible output speaks RGAA first; WCAG only as the mapping.
- [ ] A confirmed verdict error fixed here has its case in the trap catalogue, and a test seen red.
- [ ] A change of the engine, the pack, the prompts, the skill, the harness or the model says what it
      does to the judgement (« Qualifying a release »).
- [ ] One conventional commit; no unrelated changes.


## Engine rules & WCAG core

Changes to the static rules, the WCAG dataset, or automatability classes are bigger and standard-wide.
Open an issue first. The WCAG 2.2 dataset is derived from the W3C source (https://github.com/w3c/wcag)
by `scripts/build-standards.mjs` — never hand-edit `src/data/wcag.json`.
