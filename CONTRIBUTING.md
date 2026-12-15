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
