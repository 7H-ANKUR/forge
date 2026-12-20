# FORGE Skills Engine — Gate G1 Evaluation Report

This report records the measured Gate G1 benchmark results for the native Rust Skill Vault and deterministic router (`native/forge-skills-engine`) evaluated against `native/forge-skills-engine/eval/dataset.json`.

## Test Catalog Composition

1. **Antigravity Catalog Ingestion (`https://github.com/rmyndharis/antigravity-skills`, subtree `skills/`)**: 307 directories scanned with zero script execution; 305 valid skills imported with MIT license provenance, 6 non-fatal validation warnings, and 2 unsafe skills rejected (`conductor-new-track` for `../../tracks.md` and `../../product.md` traversal references, and `sast-configuration` for cross-directory `../` references).
2. **FORGE Built-in Gap Skills (`skills/`)**: 4 built-in skills ingested (`forge-codebase-exploration`, `forge-docker-containerization`, `forge-integration-testing`, `forge-typescript-monorepo`).
3. **Total Indexed Vault**: 309 active skills tested on an on-disk SQLite FTS5 Vault.

## Gate G1 Quantitative Results

| Metric | Gate G1 Target | Measured Value | Status |
|---|---|---|---|
| Evaluation cases | >= 150 | 161 (142 task, 19 negative/off/exclusion) | Pass |
| `Hit@3` (task prompts) | >= 0.85 | 0.9366 (93.66%) | Pass |
| `Precision@3` | — | 0.6362 (63.62%) | Recorded |
| `Recall@3` | — | 0.4347 (43.47%) | Recorded |
| False activation rate (negative prompts) | <= 0.10 | 0.0526 (5.26%) | Pass |
| Duplicate activation rate | 0.00 | 0.00 (0.00%) | Pass |
| `p50` routing latency | <= 50.0 ms | 4.54 ms | Pass |
| `p95` routing latency | — | 6.45 ms | Recorded |
| Mean injected token overhead | — | 1518.42 tokens | Recorded |
| Max injected token overhead | <= 2500 tokens | 2499 tokens | Pass |

## Reproduce Locally

Run the benchmark using the compiled Rust binary against `native/forge-skills-engine/eval/dataset.json`:

```powershell
cargo test --manifest-path native/forge-skills-engine/Cargo.toml
cargo build --release --manifest-path native/forge-skills-engine/Cargo.toml
./native/forge-skills-engine/target/release/forge-skills-engine.exe eval --db "$env:TEMP\forge-eval.sqlite" --cache "$env:TEMP\forge-cache" --dataset native/forge-skills-engine/eval/dataset.json
```

Or run `forge skills eval --dataset native/forge-skills-engine/eval/dataset.json` from the CLI.
