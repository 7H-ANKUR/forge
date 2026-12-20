use crate::error::EngineResult;
use crate::router::route_skills;
use crate::types::{RouteRequest, RoutingMode};
use crate::vault::SkillVault;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::time::Instant;

#[derive(Debug, Clone, Deserialize)]
pub struct EvalCase {
    pub id: String,
    pub domain: String,
    pub query: String,
    #[serde(default)]
    pub expected_any_of: Vec<String>,
    #[serde(default)]
    pub expect_none: bool,
    #[serde(default)]
    pub active_files: Vec<String>,
    #[serde(default)]
    pub manual_skills: Vec<String>,
    #[serde(default)]
    pub excluded_skills: Vec<String>,
    #[serde(default)]
    pub approved_skills: Vec<String>,
    #[serde(default)]
    pub mode_override: Option<RoutingMode>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EvalCaseOutcome {
    pub id: String,
    pub domain: String,
    pub query: String,
    pub mode: RoutingMode,
    pub expected_any_of: Vec<String>,
    pub expect_none: bool,
    pub selected: Vec<String>,
    pub suggested: Vec<String>,
    pub hit: bool,
    pub false_activation: bool,
    pub duplicate_count: usize,
    pub latency_ms: f64,
    pub token_overhead: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct EvalSummary {
    pub total_cases: usize,
    pub task_cases: usize,
    pub negative_cases: usize,
    pub hit_at_3: f64,
    pub precision_at_3: f64,
    pub recall_at_3: f64,
    pub false_activation_rate: f64,
    pub duplicate_activation_rate: f64,
    pub p50_latency_ms: f64,
    pub p95_latency_ms: f64,
    pub max_token_overhead: usize,
    pub mean_token_overhead: f64,
    pub gate_g1_passed: bool,
    pub failures: Vec<EvalCaseOutcome>,
    pub outcomes: Vec<EvalCaseOutcome>,
}

pub fn run_eval_file(vault: &SkillVault, dataset_path: &Path) -> EngineResult<EvalSummary> {
    let raw = fs::read_to_string(dataset_path).map_err(|source| crate::error::EngineError::Io {
        path: dataset_path.display().to_string(),
        source,
    })?;
    let cases: Vec<EvalCase> = serde_json::from_str(&raw)?;
    run_eval_cases(vault, &cases)
}

pub fn run_eval_cases(vault: &SkillVault, cases: &[EvalCase]) -> EngineResult<EvalSummary> {
    let mut outcomes = Vec::with_capacity(cases.len());
    let mut latencies = Vec::with_capacity(cases.len());

    let mut task_cases = 0usize;
    let mut task_hits = 0usize;
    let mut total_precision = 0.0_f64;
    let mut total_recall = 0.0_f64;
    let mut negative_cases = 0usize;
    let mut false_activations = 0usize;
    let mut duplicate_cases = 0usize;
    let mut max_tokens = 0usize;
    let mut sum_tokens = 0usize;

    for case in cases {
        let started = Instant::now();
        let resp = route_skills(
            vault,
            &RouteRequest {
                query: case.query.clone(),
                project_root: None,
                active_files: case.active_files.clone(),
                manual_skills: case.manual_skills.clone(),
                excluded_skills: case.excluded_skills.clone(),
                approved_skills: case.approved_skills.clone(),
                mode_override: case.mode_override,
                include_bodies: false,
            },
        )?;
        let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
        latencies.push(elapsed_ms);

        let selected: Vec<String> = resp.selected.iter().map(|s| s.name.clone()).collect();
        let suggested: Vec<String> = resp.suggested.iter().map(|s| s.name.clone()).collect();
        let evaluated_pool: Vec<&String> = if resp.effective_mode == RoutingMode::Suggest {
            selected.iter().chain(suggested.iter()).collect()
        } else {
            selected.iter().collect()
        };

        let unique: HashSet<&str> = selected.iter().map(|s| s.as_str()).collect();
        let duplicate_count = selected.len().saturating_sub(unique.len());
        if duplicate_count > 0 {
            duplicate_cases += 1;
        }

        max_tokens = max_tokens.max(resp.total_tokens);
        sum_tokens += resp.total_tokens;

        let (hit, false_activation) = if case.expect_none {
            negative_cases += 1;
            let triggered = !evaluated_pool.is_empty();
            if triggered {
                false_activations += 1;
            }
            (!triggered, triggered)
        } else {
            task_cases += 1;
            let expected: HashSet<&str> = case.expected_any_of.iter().map(|s| s.as_str()).collect();
            let matched = evaluated_pool
                .iter()
                .filter(|name| expected.contains(name.as_str()))
                .count();
            let ok = matched > 0;
            if ok {
                task_hits += 1;
            }
            let prec = if evaluated_pool.is_empty() {
                0.0
            } else {
                matched as f64 / evaluated_pool.len() as f64
            };
            let rec = if expected.is_empty() {
                1.0
            } else {
                (matched as f64 / expected.len() as f64).min(1.0)
            };
            total_precision += prec;
            total_recall += rec;
            (ok, false)
        };

        outcomes.push(EvalCaseOutcome {
            id: case.id.clone(),
            domain: case.domain.clone(),
            query: case.query.clone(),
            mode: resp.effective_mode,
            expected_any_of: case.expected_any_of.clone(),
            expect_none: case.expect_none,
            selected,
            suggested,
            hit,
            false_activation,
            duplicate_count,
            latency_ms: elapsed_ms,
            token_overhead: resp.total_tokens,
        });
    }

    latencies.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p50_latency_ms = percentile(&latencies, 0.50);
    let p95_latency_ms = percentile(&latencies, 0.95);
    let hit_at_3 = if task_cases == 0 {
        1.0
    } else {
        task_hits as f64 / task_cases as f64
    };
    let precision_at_3 = if task_cases == 0 {
        1.0
    } else {
        total_precision / task_cases as f64
    };
    let recall_at_3 = if task_cases == 0 {
        1.0
    } else {
        total_recall / task_cases as f64
    };
    let false_activation_rate = if negative_cases == 0 {
        0.0
    } else {
        false_activations as f64 / negative_cases as f64
    };
    let duplicate_activation_rate = if cases.is_empty() {
        0.0
    } else {
        duplicate_cases as f64 / cases.len() as f64
    };
    let mean_token_overhead = if cases.is_empty() {
        0.0
    } else {
        sum_tokens as f64 / cases.len() as f64
    };

    let gate_g1_passed = hit_at_3 >= 0.85
        && false_activation_rate <= 0.10
        && duplicate_activation_rate == 0.0
        && p50_latency_ms <= 50.0
        && max_tokens <= 2500;

    let failures = outcomes
        .iter()
        .filter(|o| !o.hit || o.false_activation || o.duplicate_count > 0)
        .cloned()
        .collect();

    Ok(EvalSummary {
        total_cases: cases.len(),
        task_cases,
        negative_cases,
        hit_at_3,
        precision_at_3,
        recall_at_3,
        false_activation_rate,
        duplicate_activation_rate,
        p50_latency_ms,
        p95_latency_ms,
        max_token_overhead: max_tokens,
        mean_token_overhead,
        gate_g1_passed,
        failures,
        outcomes,
    })
}

fn percentile(sorted: &[f64], q: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() - 1) as f64 * q).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}
