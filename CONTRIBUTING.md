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
mini-site in two variants (`site/`), its journeys, the few pages the trap catalogue adds (`cases/`),
the browser captures of each state (`rendered/`) and the expected verdicts (`truth/`, `*.expected.json`). `reference.json` holds the sha256 of every
file, the recording parameters and the numbered revisions; the application of the full-audit run is
frozen with it.

- `node scripts/reference-corpus.mjs` checks that nothing moved; `--serve` serves the mini-site.
- `node scripts/record-rgaa-golden.mjs pages|cases|site|seal --change "…"` records captures again, or
  only seals a change of the truth, as a new revision. Do it in a pull request of its own, never in
  the one that fixes the engine: an expected verdict does not move to make a test pass.
- A truth rests on the official test it cites, never on what the engine said. When the engine
  disagrees, the truth stays and `KNOWN_GAPS` (`tests/rgaa-golden.test.ts`) names the ticket; an
  entry that no longer happens fails until it is removed.
- Entries are `pending-human-review` until a person has checked them. A review is recorded as
  `{ "reviewedBy", "date", "revision" }` on the entry or on the whole truth file.
- Pages carry no comment, id or name that tells the expected verdict, and the truth is never handed
  to a model under evaluation.

### The trap catalogue

`truth/traps.json` indexes the mistakes that must not come back: the case (page, state, subject),
the official test, the verdict expected, the verdict or the criterion forbidden, the
counter-example and the owning tickets. `scripts/trap-catalogue.mjs` holds any output to it, the
engine's as well as a first draft or a judged output, and tells a defect found, missed, left open,
charged elsewhere, charged or counted twice, or invented, from evidence that is missing.

- **A confirmed error adds a case.** Point at a case of the mini-site (`ref`) when it has one, add a
  page to `cases/` otherwise, name a counter-example of the opposite verdict, and seal a revision.
- See it fail on the current engine first. The gap goes to `KNOWN_GAPS` as `trap <case> <outcome>`,
  with its ticket; the pull request that fixes it removes the line.
- A defect that the engine only hands to the judge, with its subject, is listed in `HANDED_OVER`. The
  five stable criteria (6.2, 7.1, 10.1, 11.13, 12.8) may not be: there it is a gap.
- A fix does not pass by turning a non-conformity into « to assess », NA or another criterion.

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
- **The judge must not reach the truth.** Each unit is judged in its own temporary directory, which
  holds its captures and the engine, under neutral names; the runner stops if that directory, the
  prompts, the command or the environment holds an expected answer or names a checkout. It does not
  jail the harness: use one that reads nothing outside its working directory (flags such as
  `-p --output-format json --restricted --strict-mcp-config --setting-sources project
  --no-session-persistence`).
- Outputs stay out of the repository. They are scrubbed of secrets, session ids and local paths;
  read them before you share them all the same.
- `tests/fixtures/judgment-benchmark/answers.json` holds the answers an open-weights model gave
  once, as it gave them, with the model, the date and the hash of each prompt. They are test data,
  not a measure of that model. Never write or correct one by hand: the wrong answers of the tests
  are derived from them by code (`tests/judgment-benchmark.test.ts`).

## PR checklist

- [ ] Tests added; `pnpm test`, `pnpm typecheck`, `pnpm lint` green.
- [ ] `pnpm run check:build` green (bundle reproducible).
- [ ] Every user-visible output speaks RGAA first; WCAG only as the mapping.
- [ ] A confirmed verdict error fixed here has its case in the trap catalogue.
- [ ] One conventional commit; no unrelated changes.


## Engine rules & WCAG core

Changes to the static rules, the WCAG dataset, or automatability classes are bigger and standard-wide.
Open an issue first. The WCAG 2.2 dataset is derived from the W3C source (https://github.com/w3c/wcag)
by `scripts/build-standards.mjs` — never hand-edit `src/data/wcag.json`.
