# @marinoscar/kvox-eval

## 0.1.0-next.25

### Minor Changes

- 82eadd9: The graph's embedding thresholds are per model, so `graph.embed` can run on an on-device model (#681). `@marinoscar/kvox-ai`: `KvoxEmbeddingModel` gains an optional `graphCalibration` (`KvoxGraphCalibration`: `vectorFloor`, `itemCosine`, `itemSameConfidentCosine`); `KVOX_LOCAL_EMBEDDING` records 0.83 / 0.87 / 0.95 (derived from the OpenAI numbers by headroom above each model's unrelated-pair ceiling, not yet measured on recorded vectors); `createKvoxAi` reports the entry's `provider` and `graphCalibration` on `capabilities().embeddings`. An entry that records none keeps the OpenAI baseline, so text-embedding-3-small behaves exactly as before. `@marinoscar/kvox-api`: `KvoxEmbeddingsInfo` gains optional `provider` and `graphCalibration`; `GraphEmbedder` reports the catalog entry's provider instead of a hard-coded `openai` and the resolved calibration (`DEFAULT_GRAPH_CALIBRATION`, `resolveGraphCalibration`, `GraphCalibration`, exported from `graph-extraction`); entity scoring takes the model's vector floor, item dedup (`selectCandidates`, `mapItemVerdicts`) its candidate and confident cosines; `kg.resolve` and `kg.topics_promote` read it too. Vectors of different models are still never compared. `@marinoscar/kvox-eval`: a `calibration` slice and `kvox-eval calibrate` (`--self-test`, `--dump-texts`, `--vectors`, `--json`): a labelled calibration set (entity-name and statement pairs derived from the golden meetings plus `fixtures/embedding-calibration/pairs.json`, all invented), precision and recall per threshold, the product's own decisions replayed per calibration, and the recommendation rules.

### Patch Changes

- 8853e22: Dependency and peer ranges on the platform packages move from 0.1.0-next.20 to 0.1.0-next.41, the releases that add STATE and COUNTED inbox notifications, per-row storage provider routing and copy-only storage migration, the OAuth server (not mounted unless an app opts in) and platform migrations 0041 to 0043. No code in these packages changes.
- be176a5: Example person names in fixtures, tests, prompts, docs and sample data are now clearly invented placeholders instead of names that read like real people. The golden evaluation meetings, the Ask question set, the ontology examples, the exported transcript schema and the demo scenario use the new names consistently (labels, aliases, nicknames, ids and file names), and the recorded parity requests and prompt snapshots were regenerated. Behaviour is unchanged.

## 0.1.0-next.24

## 0.1.0-next.23

### Minor Changes

- dc85b1e: Graph extraction reads a document or record that describes several meetings (#780). When a note was made from an uploaded document and has no transcript behind it, extraction may propose Meetings: each with its own `occurredOn` and `meetingKind`, its organizer (ORGANIZED) and its attendees (ATTENDED with `attendance`), all cited. Two or more proposed meetings replace the system Meeting, and each fact is attached to the meeting it was cited under; fewer than two keep the system Meeting, so a single-meeting note and every transcript extract exactly as before, with an unchanged prompt. Chunked extraction merges a meeting restated in two parts by its normalised title and date.

  A document-origin note also gets one system Document row (the note's title, `preparedOn` when the date is stated), cited like the system Meeting, with RECORDED_IN from each meeting. `ExtractionInput` and `LoadExtractionInput` accept an optional `selfEntityId` (default null): when set, the owner is offered as a known entity and the Document gets PREPARED_FOR to them. `ExtractionInput.sourceType` carries the note's source type; the loader fills it. The evaluation harness gains a long-record fixture and the pass criteria for it.

- fe86689: Ontology 1.4.0 (#776). Contract package, ontology entry point: the `Opportunity` entity type (work) with `stage`, `valueText`, `confidence` and `timing`; the `Document` entity type (core, system-created, never extracted) with `title`, `preparedOn` and `classification`; new relations `ORGANIZED`, `WITH_CLIENT`, `PURSUED_BY`, `COMPETING_FOR` (work) and `RECORDED_IN`, `PREPARED_FOR` (core, system-written); `Meeting` gains `occurredOn` and `meetingKind`; `Claim` gains `claimKind`, `value` and `unit`; `ATTENDED` gains `attendance`; `USES` gains `scale`; `INVOLVED_IN` also reaches an Opportunity and its role gains `decision_maker`, `influencer`, `evaluator` and `account_lead`; `CONCERNS` gains Opportunity to Project, Product and Topic; `PART_OF` allows Organization to Organization. All additive, recorded in `shipped-keys.ts`, no migration. API package: the extraction prompt, output schema and RDF exports pick the additions up from the registry; `buildOfferedSchema` takes an optional `proposeTypes` so a host can opt in to proposing a `Meeting` (off by default, unchanged behaviour); the graph write service refuses an organization that is part of itself. Web package: the explorer palette and pictograms cover Opportunity and Document. Eval package: the parity request snapshots carry the longer extraction prompt. `STATED_BY` (Claim to Person) is deferred because a claim is a graph item row, which cannot be a relation endpoint without a new column and migration.

### Patch Changes

- 61a1c83: Test data, evaluation fixtures and code examples no longer borrow well-known fictional brands; they use invented placeholders (Org Kappa, Org Lambda, Org Sigma, Org Omega, Org Theta). No keys, schemas or behaviour change.

## 0.1.0-next.22

### Patch Changes

- 085243e: Dependency and peer ranges on the platform packages move from 0.1.0-next.17 to 0.1.0-next.20, the release that adds the webhooks and alerts slices, node host and power telemetry, and platform migrations 0038 to 0040. No code in these packages changes.

## 0.1.0-next.21

### Patch Changes

- 41c6751: Dependency and peer ranges on the platform packages move from 0.1.0-next.17 to 0.1.0-next.18, the release that adds the user's time zone (`profile.timezone`, the world-map picker on the profile page) and renders every packaged date in it. kvox-web formats its own dates through the same display-zone store.
- d41c7c7: Ontology descriptions, the graph extraction prompt, evaluation fixtures and code examples now use invented placeholders (Org Alpha, Product X, Avery Example) instead of real people, companies and products. No keys, schemas or behaviour change; the extraction prompt text and its recorded requests differ only in the example names.
- 06665e8: Dependency and peer ranges on the platform packages move from 0.1.0-next.18 to 0.1.0-next.19, the release whose date operations and emails follow the user's time zone (`@marinoscar/platform-contract/timezone`, `X-Time-Zone`, `SettingsResolver.resolveUserTimeZone`).

## 0.1.0-next.20

### Patch Changes

- dc715fe: Dependency and peer ranges on the platform packages move from 0.1.0-next.16 to 0.1.0-next.17, the release whose CLI engine prints a once-a-day start-up update notice (`createCli({ updateNotice })`, `githubRawManifest`). No code in these packages changes.

## 0.1.0-next.19

### Patch Changes

- 5bc8ee9: Dependency and peer ranges on the platform packages move from 0.1.0-next.12 to 0.1.0-next.13, the release whose CLI engine decides the compose project by the bind-port holder and refuses a mismatching deploy run (`bind-port-owner`). No code in these packages changes.
- a0672cb: Dependency and peer ranges on the platform packages move from 0.1.0-next.13 to 0.1.0-next.14, the release whose CLI engine preflights every host port the stack publishes (`stack-ports-free`). No code in these packages changes.
- 253c539: Dependency and peer ranges on the platform packages move from 0.1.0-next.14 to 0.1.0-next.16, the releases whose CLI engine picks free host ports for each app on a shared server and lets an app choose the manifests the deploy version step writes (`deploy.versionedManifests`). No code in these packages changes.

## 0.1.0-next.18

### Patch Changes

- 00e94ec: Dependency and peer ranges on the platform packages move from 0.1.0-next.11 to 0.1.0-next.12, the release whose CLI engine records the deployment's compose project itself. No code in these packages changes.

## 0.1.0-next.17

## 0.1.0-next.16

## 0.1.0-next.15

## 0.1.0-next.14

### Patch Changes

- 5a36b44: Dependency and peer ranges on the platform packages move from 0.1.0-next.10 to 0.1.0-next.11, the release that hands deploy checks the deployment's recorded compose project. No code in these packages changes.

## 0.1.0-next.13

### Patch Changes

- b2d260a: Dependency and peer ranges on the platform packages move from 0.1.0-next.9 to 0.1.0-next.10, the release that fixes the deploy update retry after a failed run. No code in these packages changes.

## 0.1.0-next.12

### Minor Changes

- 3a48293: Extraction, resolution and evaluation for ontology 1.3.0 (#665, epic #661). `@marinoscar/kvox-api`: the `kg.extract` system prompt gains two rules derived from the offered schema, a Project / Topic / Product boundary rule and a worked example of the Joe / Company A / Product X rollout (entities, `INVOLVED_IN {role, stance}`, `USES {stage}`, `OFFERED_BY`, `CONCERNS`, a Risk), each printed only for the types, relations and property choices the run offers; entity resolution counts a Product's vendor as its organization (`OFFERED_BY`, and a mention's `vendorName`) so "Product X", "PX Suite" and "Product X" resolve to one Product (the same affiliation list serves `kg.resolve`, `kg.embed` and the proposal stage); the item adjudication prompt adds a Risk rule (a risk raised again is the same risk with more evidence). `@marinoscar/kvox-eval`: the Joe / Company A / Product X rollout scenario (m56, m57: note-only fixtures with a no-stance negative), Ask questions q43 and q44, and `citeFromMin` on an Ask question (at least N distinct `citeFrom` sources must be cited, default 1) with `scoreCiteFromHit`'s optional `min` argument.
- 0965f84: Ontology 1.3.0, step 3 (#664, epic #661). `@marinoscar/kvox-contract/ontology`: the `Risk` item type (work, `itemKind: 'risk'`, statuses `open | mitigated | closed | superseded`, subjects Person, Organization, Project, Product or Topic, attributes `severity`, `riskKind`, `mitigation`), `ABOUT` starts at a Risk and `SUPERSEDES` allows Risk to Risk; the wire schemas learn the `risk` item kind, the `Risk` proposal group and the brief's optional `openRisks` section. `@marinoscar/kvox-db`: migration `add_kg_item_kind_risk` adds `risk` to the `kg_item_kind` enum (additive; no row changes). `@marinoscar/kvox-api`: the extraction prompt, output schema and RDF exports offer Risk, `GraphWriteService` writes it with evidence, the Ask toolset gains the read-only `list_risks` tool (subject, status, severity; highest severity first), and the entity brief of a Project, Product or Organization gains an "Open risks" section (cited, never a model call, omitted when empty or when the work domain is off). `@marinoscar/kvox-eval`: 18 gold Risk items (m50-m55). `@marinoscar/kvox-web`: the brief card shows "Open risks" when the API sends it, and the review, timeline and add-to-graph surfaces handle the Risk kind.

## 0.1.0-next.11

## 0.1.0-next.10

## 0.1.0-next.9

## 0.1.0-next.8

## 0.1.0-next.7

## 0.1.0-next.6

## 0.1.0-next.5

## 0.1.0-next.4

## 0.1.0-next.3

## 0.1.0-next.2

## 0.1.0-next.1

### Minor Changes

- 38bf270: `@marinoscar/kvox-ai` and `@marinoscar/kvox-eval` no longer require `@marinoscar/platform-api`: they depend on the lean `@marinoscar/platform-ai-providers` (provider adapters and the provider-agnostic AI core, no Nest runtime) as an exact-version peer, and `kvox-eval` gains an `openai` peer for its live runs (#578). `kvox-ai` exports `isAiError()`, which recognises the lean `AiError` and the web host's distinct `AiError` class, so error classification is unchanged in both editions.

## 0.1.0-next.0

### Minor Changes

- 7310f9d: Add the headless Ask evaluation (#608). The new `@marinoscar/kvox-eval/ask-run` subpath (`runAskEval`, `runAskReplay`, `startAskEvalHost`, `seedGoldenGraph`, `runAskCommand`) runs the golden question set through the real `ask.respond` handler on an in-memory PGlite migrated with the platform and domain history, seeding the golden graph through `GraphWriteService`. It never touches a real database. `kvox-eval ask` (`--provider`, `--model`, `--base-url`, `--only`, `--category`, `--out`, `--min-match`, `--replay`) replaces the stub that exited 2; `--replay` needs no key. Exit codes are 0, 1 and 2, and the key is read only from `KVOX_EVAL_OPENAI_API_KEY`.

  The root entry does not export `ask-run`; import the subpath. The package now ships `host/prisma` and `host/generated`, built by `scripts/prepare-host.mjs`.

  New required peers: `@electric-sql/pglite` (0.5.10), `@electric-sql/pglite-pgvector` (0.0.11), `@electric-sql/pglite-socket` (0.2.13), `@prisma/client`, `@prisma/adapter-pg`, `pg`, `@nestjs/common`, `@nestjs/core`, `reflect-metadata`, `rxjs`.

- c060a77: New package `@marinoscar/kvox-eval`: the KVox knowledge-graph and Ask evaluation (#580), written only against the model port (`KvoxAiPort`, bound with `createKvoxAi` of `@marinoscar/kvox-ai`). It moves in from the web app unchanged in behaviour: the synthetic golden set (`./fixtures`: 36 meetings and the Ask question file, with their schema and loaders), the prediction schema, the scorer, the report and the gold, `extract` and `extract+resolve` runners, `runKgEval`, the pure half of the Ask evaluation (question schema, scorer, report), the real-data path guard, and the `kvox-eval` CLI (`kvox-eval kg`; `kvox-eval ask` is not headless yet). Live runs go through `createDirectRuntime` over the platform's OpenAI and OpenAI-compatible adapters with the key from `KVOX_EVAL_OPENAI_API_KEY` (`KG_EVAL_OPENAI_API_KEY` and `ASK_EVAL_OPENAI_API_KEY` are read for one more release); the web app's private OpenAI client is gone.
- 8dfebb9: Harness parity (#580). `@marinoscar/kvox-ai/testing` gains request recorders: `createRecordingRuntime` (every runtime round trip, without user, org, job or signal), `createRecordingAdapter` (a scripted provider adapter for `createDirectRuntime` that records what it receives) and `normalizeRecordedValue` (ids, timestamps and request ids numbered by first appearance, nothing dropped). `@marinoscar/kvox-eval/parity` drives notes generation, `kg.extract`, adjudication and three Ask questions through the real package code over any `KvoxAiPort` and ships the request snapshots (`parity/requests.*.json`) every host binding must reproduce; `kg` also exports `runExtraction` and `fixtureToInput`. `@marinoscar/kvox-api/notes` exports `budgetFromTarget` and the `AiTokenCaps` type.
