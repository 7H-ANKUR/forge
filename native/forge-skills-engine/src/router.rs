use crate::error::EngineResult;
use crate::types::{
    RankedSkillCandidate, RouteRequest, RouteResponse, RoutingMode,
    SkillDetailRecord,
};
use crate::vault::SkillVault;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::time::Instant;

const STOP_WORDS: &[&str] = &[
    "a", "ahead", "alright", "an", "and", "are", "as", "at", "be", "build", "by", "can",
    "could", "create", "do", "does", "done", "fine", "for", "from", "get", "give", "go",
    "going", "good", "got", "great", "have", "help", "how", "i", "if", "in", "into", "is",
    "it", "its", "just", "make", "me", "moment", "my", "need", "nevermind", "new", "nice",
    "of", "ok", "okay", "on", "or", "our", "please", "proceed", "ready", "should", "show",
    "skip", "some", "sorry", "sounds", "sure", "thank", "thanks", "that", "the", "their",
    "them", "then", "there", "these", "this", "time", "to", "today", "up", "us", "use",
    "using", "wait", "want", "we", "what", "when", "where", "which", "who", "why", "will",
    "with", "work", "would", "yes", "you", "your",
];

const CHITCHAT_PREFIXES: &[&str] = &[
    "hi", "hello", "hey", "thanks", "thank you", "ok", "okay", "cool", "great", "good morning",
    "good evening", "bye", "yes", "no", "sure", "sounds great", "sounds good", "got it",
    "nevermind", "please proceed", "continue", "what time", "can you summarize",
];

/// Route a task request against the Skill Vault under OFF, SUGGEST, or AUTO mode.
pub fn route_skills(vault: &SkillVault, req: &RouteRequest) -> EngineResult<RouteResponse> {
    let started = Instant::now();
    let cfg = vault.router_config()?;
    let effective_mode = match req.mode_override {
        Some(m) => m,
        None => vault.effective_routing_mode(req.project_root.as_deref())?,
    };

    let mut blocked_set: HashSet<String> = req.excluded_skills.iter().cloned().collect();
    for b in vault.project_blocked_skills(req.project_root.as_deref())? {
        blocked_set.insert(b);
    }

    let manual_set: HashSet<String> = req.manual_skills.iter().cloned().collect();
    let approved_set: HashSet<String> = req.approved_skills.iter().cloned().collect();
    let pinned = vault.project_pinned_skills(req.project_root.as_deref())?;

    let detected_stack = detect_project_stack(req.project_root.as_deref(), &req.active_files);
    let analysis = analyze_query(&req.query, &detected_stack);

    let mut skipped_exclusions = Vec::new();
    let mut skipped_conflicts = Vec::new();

    // 1. Always resolve explicit manual skills first (manual precedence, even if mode == OFF).
    let mut selected: Vec<RankedSkillCandidate> = Vec::new();
    let mut selected_names: HashSet<String> = HashSet::new();
    let mut selected_tag_sets: Vec<HashSet<String>> = Vec::new();
    let mut total_tokens: usize = 0;

    for manual_name in &req.manual_skills {
        if !selected_names.insert(manual_name.clone()) {
            continue;
        }
        if let Some(detail) = vault.get_skill(manual_name)? {
            if !detail.summary.enabled || !detail.summary.trust_level.is_activatable() {
                skipped_conflicts.push(format!(
                    "Manual skill '{}' is disabled or rejected ({:?}).",
                    detail.summary.name, detail.summary.trust_level
                ));
                continue;
            }
            total_tokens += detail.summary.token_estimate;
            selected_tag_sets.push(skill_token_set(&detail));
            selected.push(build_ranked_candidate(
                &detail,
                1.0,
                0.0,
                0.0,
                0.0,
                0.0,
                vec!["manual".to_string()],
                vec![],
                true,
                req.include_bodies,
            ));
        } else {
            skipped_conflicts.push(format!("Requested manual skill '{manual_name}' was not found in Vault."));
        }
    }

    // Also process approved suggestions when in Suggest mode.
    for approved_name in &req.approved_skills {
        if blocked_set.contains(approved_name) || !selected_names.insert(approved_name.clone()) {
            continue;
        }
        if let Some(detail) = vault.get_skill(approved_name)? {
            if detail.summary.enabled && detail.summary.trust_level.is_activatable() {
                total_tokens += detail.summary.token_estimate;
                selected_tag_sets.push(skill_token_set(&detail));
                selected.push(build_ranked_candidate(
                    &detail,
                    0.95,
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    vec!["approved".to_string()],
                    vec![],
                    false,
                    req.include_bodies,
                ));
            }
        }
    }

    // 2. If mode is OFF or query is pure conversational chitchat without technical intent, skip auto-routing.
    let mut suggested: Vec<RankedSkillCandidate> = Vec::new();
    let mut candidates_scored: Vec<(RankedSkillCandidate, HashSet<String>)> = Vec::new();
    let mut auto_selected_count: usize = 0;
    let mut auto_tokens: usize = 0;

    if effective_mode != RoutingMode::Off && !analysis.is_chitchat && !analysis.fts_terms.is_empty() {
        let fts_query = build_fts_query(&analysis.fts_terms);
        let excluded_for_sql: Vec<String> = blocked_set.iter().cloned().collect();
        let hits = vault.fts_search(&fts_query, cfg.fts_candidate_limit, &excluded_for_sql)?;

        // Also check project-pinned skills explicitly in case FTS didn't surface them directly.
        let mut seen_candidate_names: HashSet<String> = hits.iter().map(|h| h.name.clone()).collect();
        let mut all_hits = hits;
        for pin in &pinned {
            if !blocked_set.contains(pin) && seen_candidate_names.insert(pin.clone()) {
                if let Some(detail) = vault.get_skill(pin)? {
                    if detail.summary.enabled && detail.summary.trust_level.is_activatable() {
                        all_hits.push(crate::vault::FtsHit {
                            skill_id: detail.summary.id,
                            name: detail.summary.name,
                            raw_bm25: -1.0,
                        });
                    }
                }
            }
        }

        let max_pos_bm25 = all_hits
            .iter()
            .map(|h| (-h.raw_bm25).max(0.0))
            .fold(0.0_f64, f64::max)
            .max(1e-6);

        for hit in all_hits {
            if manual_set.contains(&hit.name) || approved_set.contains(&hit.name) {
                continue;
            }
            if blocked_set.contains(&hit.name) {
                skipped_exclusions.push(hit.name);
                continue;
            }
            let Some(detail) = vault.get_skill(&hit.skill_id)? else {
                continue;
            };
            if !detail.summary.enabled || !detail.summary.trust_level.is_activatable() {
                continue;
            }
            let scored = score_candidate(
                &detail,
                hit.raw_bm25,
                max_pos_bm25,
                &analysis,
                &detected_stack,
                pinned.contains(&detail.summary.name),
                req.include_bodies,
            );
            if scored.final_score >= cfg.min_relevance_score {
                let tset = skill_token_set(&detail);
                candidates_scored.push((scored, tset));
            }
        }

        candidates_scored.sort_by(|a, b| {
            b.0.final_score
                .partial_cmp(&a.0.final_score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.0.name.cmp(&b.0.name))
        });

        for (cand, cand_tags) in candidates_scored {
            if selected_names.contains(&cand.name) {
                continue;
            }
            // Enforce pairwise Jaccard diversity filter unless query directly mentions the skill name.
            let query_lower = req.query.to_ascii_lowercase();
            let explicitly_named = query_lower.contains(&cand.name)
                || query_lower.contains(&cand.name.replace('-', " "));
            let too_similar = !explicitly_named
                && selected_tag_sets
                    .iter()
                    .any(|prev| jaccard_similarity(prev, &cand_tags) > cfg.jaccard_diversity_threshold);
            if too_similar {
                continue;
            }

            let auto_total = match effective_mode {
                RoutingMode::Auto => auto_selected_count,
                RoutingMode::Suggest => auto_selected_count + suggested.len(),
                RoutingMode::Off => auto_selected_count,
            };
            if auto_total >= cfg.max_selected_skills {
                break;
            }
            // Skip oversized single auto-candidates so automatic skills stay within budget
            if effective_mode == RoutingMode::Auto
                && auto_tokens + cand.token_estimate > cfg.max_injected_tokens
            {
                continue;
            }

            selected_names.insert(cand.name.clone());
            selected_tag_sets.push(cand_tags);
            if effective_mode == RoutingMode::Auto {
                auto_selected_count += 1;
                auto_tokens += cand.token_estimate;
                total_tokens += cand.token_estimate;
                selected.push(cand);
            } else {
                suggested.push(cand);
            }
        }
    }

    // Track excluded explicit manual exclusions passed by session when query touched them.
    for ex in &req.excluded_skills {
        if !skipped_exclusions.contains(ex) {
            skipped_exclusions.push(ex.clone());
        }
    }

    let summary_line = if !selected.is_empty() {
        let names = selected
            .iter()
            .map(|s| humanize_skill_name(&s.name))
            .collect::<Vec<_>>()
            .join(", ");
        format!("Applied skills: {names}")
    } else if !suggested.is_empty() {
        let names = suggested
            .iter()
            .map(|s| s.name.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        format!("Suggested skills: {names} (use /skills add <name> to activate)")
    } else {
        String::new()
    };

    let latency_ms = started.elapsed().as_secs_f64() * 1000.0;

    Ok(RouteResponse {
        effective_mode,
        detected_stack,
        detected_intents: analysis.intents,
        selected,
        suggested,
        skipped_conflicts,
        skipped_exclusions,
        summary_line,
        total_tokens,
        latency_ms,
    })
}

#[derive(Debug)]
struct QueryAnalysis {
    query_terms: Vec<String>,
    fts_terms: Vec<String>,
    intents: Vec<String>,
    ecosystem_hints: Vec<String>,
    is_chitchat: bool,
}

fn analyze_query(raw_query: &str, project_stack: &[String]) -> QueryAnalysis {
    let lower = raw_query.trim().to_ascii_lowercase();
    let tokens = tokenize_alpha(&lower);
    let non_stop: Vec<String> = tokens
        .iter()
        .filter(|t| t.len() >= 2 && !STOP_WORDS.contains(&t.as_str()))
        .cloned()
        .collect();

    let is_short_chitchat = CHITCHAT_PREFIXES
        .iter()
        .any(|p| lower == *p || (lower.len() <= 40 && lower.starts_with(p)));
    let simple_math = lower.len() <= 28
        && (lower.contains("2 + 2") || lower.contains("2+2"))
        && !lower.contains("python")
        && !lower.contains("rust")
        && !lower.contains("sql")
        && !lower.contains("api");
    let no_tech_words = non_stop.is_empty();
    let mut is_chitchat = is_short_chitchat || simple_math || no_tech_words;

    let mut intents = BTreeSet::new();
    let mut expanded = BTreeSet::new();
    let mut ecosystem_hints = BTreeSet::new();

    for t in &non_stop {
        expanded.insert(t.clone());
    }

    // Technical synonym & domain expansion
    let has = |needle: &str| lower.contains(needle);
    if has("next.js") || has("nextjs") || has("app router") {
        expanded.insert("nextjs".into());
        expanded.insert("react".into());
        expanded.insert("router".into());
        ecosystem_hints.insert("nextjs".into());
        ecosystem_hints.insert("react".into());
        intents.insert("frontend".into());
    }
    if has("react") || has("jsx") || has("tsx") || has("component") || has("hooks") {
        expanded.insert("react".into());
        ecosystem_hints.insert("react".into());
        intents.insert("frontend".into());
    }
    if has("tailwind") || has("responsive") || has("css") || has("flexbox") || has("grid") || has("dashboard") || has("ui") || has("ux") {
        expanded.insert("tailwind".into());
        expanded.insert("css".into());
        expanded.insert("responsive".into());
        expanded.insert("design".into());
        ecosystem_hints.insert("tailwind".into());
        intents.insert("ui-design".into());
    }
    if has("security") || has("vulnerab") || has("xss") || has("csrf") || has("sql injection") || has("owasp") || has("threat") || has("auth") || has("jwt") || has("oauth") || has("sast") || has("cors") || has("rate limit") || has("idor") || has("webhook signature") {
        expanded.insert("security".into());
        expanded.insert("hardening".into());
        if has("api") || has("endpoint") || has("cors") || has("rate limit") || has("idor") {
            expanded.insert("api".into());
            expanded.insert("backend".into());
        }
        if has("auth") || has("jwt") || has("oauth") || has("login") || has("session") || has("csrf") {
            expanded.insert("auth".into());
            expanded.insert("authentication".into());
        }
        intents.insert("security".into());
    }
    if has("python") || has("fastapi") || has("django") || has("flask") || has("pandas") || has("pytest") || has(".py") {
        expanded.insert("python".into());
        ecosystem_hints.insert("python".into());
        if has("fastapi") {
            expanded.insert("fastapi".into());
        }
        if has("async") || has("asyncio") {
            expanded.insert("async".into());
        }
    }
    if has("rust") || has("cargo") || has("tokio") || has("lifetime") || has("borrow") || has(".rs") {
        expanded.insert("rust".into());
        ecosystem_hints.insert("rust".into());
    }
    if has("sql") || has("postgres") || has("sqlite") || has("query") || has("database") || has("schema") || has("migration") || has("index") {
        expanded.insert("sql".into());
        expanded.insert("database".into());
        if has("postgres") || has("postgresql") {
            expanded.insert("postgresql".into());
        }
        if has("migrat") {
            expanded.insert("migrations".into());
            intents.insert("migration".into());
        }
        if has("slow") || has("optimiz") || has("query") || has("index") || has("explain") {
            expanded.insert("optimization".into());
            intents.insert("performance".into());
        }
    }
    if has("optimiz") || has("performance") || has("profil") || has("latency") || has("memory leak") || has("bottleneck") || has("throughput") {
        expanded.insert("performance".into());
        expanded.insert("optimization".into());
        intents.insert("performance".into());
    }
    if has("debug") || has("bug") || has("error") || has("stack trace") || has("exception") || has("crash") || has("failing") || has("broken") || has("root cause") {
        expanded.insert("debugging".into());
        expanded.insert("debug".into());
        expanded.insert("error".into());
        intents.insert("debugging".into());
    }
    if has("test") || has("vitest") || has("jest") || has("pytest") || has("unit") || has("e2e") || has("playwright") || has("tdd") || has("coverage") {
        expanded.insert("testing".into());
        expanded.insert("test".into());
        if has("unit") {
            expanded.insert("unit".into());
        }
        if has("e2e") || has("playwright") {
            expanded.insert("e2e".into());
        }
        if has("tdd") {
            expanded.insert("tdd".into());
        }
        intents.insert("testing".into());
    }
    if has("refactor") || has("clean up") || has("cleanup") || has("tech debt") || has("extract") || has("simplify") {
        expanded.insert("refactoring".into());
        expanded.insert("refactor".into());
        expanded.insert("clean".into());
        intents.insert("refactoring".into());
    }
    if has("review") || has("pr ") || has("pull request") || has("code quality") {
        expanded.insert("review".into());
        intents.insert("review".into());
    }
    if has("document") || has("readme") || has("openapi") || has("swagger") || has("docstring") || has("changelog") || has("adr") {
        expanded.insert("documentation".into());
        expanded.insert("docs".into());
        intents.insert("documentation".into());
    }
    if has("docker") || has("dockerfile") || has("container") || has("kubernetes") || has("k8s") || has("ci/cd") || has("github actions") {
        expanded.insert("docker".into());
        expanded.insert("kubernetes".into());
        expanded.insert("cicd".into());
        ecosystem_hints.insert("devops".into());
        intents.insert("devops".into());
    }
    if has("git ") || has("rebase") || has("cherry-pick") || has("merge conflict") || has("reflog") || has("commit") || has("pull request") {
        expanded.insert("git".into());
        expanded.insert("workflow".into());
        intents.insert("git".into());
    }
    if has("explore") || has("architecture") || has("codebase") || has("how does") || has("where is") || has("locate") || has("map call") || has("repository packages") || has("trace command") {
        expanded.insert("architecture".into());
        expanded.insert("exploration".into());
        expanded.insert("codebase".into());
        expanded.insert("forge".into());
        intents.insert("explore".into());
    }
    if has("accessib") || has("wcag") || has("aria") || has("screen reader") {
        expanded.insert("accessibility".into());
        expanded.insert("wcag".into());
        intents.insert("accessibility".into());
    }
    if has("rag") || has("llm") || has("embedding") || has("vector database") || has("ai agent") || has("langchain") || has("prompt engineering") {
        expanded.insert("ai".into());
        expanded.insert("llm".into());
        expanded.insert("rag".into());
        intents.insert("ai".into());
    }
    if has("graphql") {
        expanded.insert("graphql".into());
        expanded.insert("api".into());
        intents.insert("api".into());
    } else if has("rest api") || has("endpoint") || has("openapi") || (has("api") && has("design")) {
        expanded.insert("api".into());
        expanded.insert("design".into());
        intents.insert("api".into());
    }

    if !is_chitchat && intents.is_empty() && ecosystem_hints.is_empty() && non_stop.len() <= 2 {
        is_chitchat = true;
    }

    // Add relevant project stack hints ONLY if we already detected a concrete engineering intent
    // or at least two domain tokens, so stack alone doesn't hijack unrelated prompts.
    if !is_chitchat && (!intents.is_empty() || !ecosystem_hints.is_empty()) {
        for s in project_stack {
            if ecosystem_hints.is_empty() || ecosystem_hints.contains(s) {
                expanded.insert(s.clone());
            }
        }
    }

    QueryAnalysis {
        query_terms: non_stop,
        fts_terms: expanded.into_iter().take(16).collect(),
        intents: intents.into_iter().collect(),
        ecosystem_hints: ecosystem_hints.into_iter().collect(),
        is_chitchat,
    }
}

/// Sanitize and build a safe FTS5 OR expression from tokens (no syntax injection).
fn build_fts_query(terms: &[String]) -> String {
    let mut parts = Vec::new();
    for term in terms {
        let clean: String = term
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect();
        if clean.len() >= 2 {
            parts.push(format!("\"{clean}\""));
        }
    }
    parts.join(" OR ")
}

/// Detect project stack deterministically from manifests and active files.
pub fn detect_project_stack(project_root: Option<&str>, active_files: &[String]) -> Vec<String> {
    let mut stack = BTreeSet::new();

    if let Some(root_str) = project_root {
        let root = Path::new(root_str);
        if root.is_dir() {
            if root.join("Cargo.toml").is_file() {
                stack.insert("rust".to_string());
            }
            if root.join("pyproject.toml").is_file() || root.join("requirements.txt").is_file() {
                stack.insert("python".to_string());
            }
            if root.join("Dockerfile").is_file() || root.join("docker-compose.yml").is_file() {
                stack.insert("docker".to_string());
            }
            if root.join("tsconfig.json").is_file() {
                stack.insert("typescript".to_string());
            }
            if root.join("next.config.js").is_file()
                || root.join("next.config.mjs").is_file()
                || root.join("next.config.ts").is_file()
            {
                stack.insert("nextjs".to_string());
                stack.insert("react".to_string());
            }
            if root.join("tailwind.config.js").is_file()
                || root.join("tailwind.config.ts").is_file()
            {
                stack.insert("tailwind".to_string());
                stack.insert("css".to_string());
            }
            if let Ok(pkg_raw) = fs::read_to_string(root.join("package.json")) {
                let pkg_low = pkg_raw.to_ascii_lowercase();
                if pkg_low.contains("\"next\"") {
                    stack.insert("nextjs".to_string());
                    stack.insert("react".to_string());
                }
                if pkg_low.contains("\"react\"") {
                    stack.insert("react".to_string());
                }
                if pkg_low.contains("\"tailwindcss\"") {
                    stack.insert("tailwind".to_string());
                    stack.insert("css".to_string());
                }
                if pkg_low.contains("\"vitest\"") || pkg_low.contains("\"jest\"") {
                    stack.insert("testing".to_string());
                }
            }
        }
    }

    for file in active_files {
        let lower = file.to_ascii_lowercase();
        if lower.ends_with(".tsx") || lower.ends_with(".jsx") {
            stack.insert("react".to_string());
        } else if lower.ends_with(".ts") || lower.ends_with(".mts") {
            stack.insert("typescript".to_string());
        } else if lower.ends_with(".py") {
            stack.insert("python".to_string());
        } else if lower.ends_with(".rs") {
            stack.insert("rust".to_string());
        } else if lower.ends_with(".sql") {
            stack.insert("sql".to_string());
        } else if lower.ends_with(".css") || lower.ends_with(".scss") {
            stack.insert("css".to_string());
        } else if lower.ends_with("dockerfile") {
            stack.insert("docker".to_string());
        }
    }

    stack.into_iter().collect()
}

fn score_candidate(
    detail: &SkillDetailRecord,
    raw_bm25: f64,
    max_pos_bm25: f64,
    analysis: &QueryAnalysis,
    project_stack: &[String],
    is_pinned: bool,
    include_body: bool,
) -> RankedSkillCandidate {
    let name_lower = detail.summary.name.to_ascii_lowercase();
    let desc_lower = detail.summary.description.to_ascii_lowercase();
    let tags_set: HashSet<&str> = detail.summary.tags.iter().map(|s| s.as_str()).collect();

    // Base BM25 normalized strength (weighted 0.0 .. 0.62)
    let pos_bm25 = (-raw_bm25).max(0.0);
    let bm25_norm = (pos_bm25 / max_pos_bm25).clamp(0.0, 1.0);
    let bm25_component = bm25_norm * 0.58;

    let query_term_set: HashSet<&str> = analysis.query_terms.iter().map(|s| s.as_str()).collect();
    let mut matched_terms = Vec::new();
    let mut primary_name_hits = 0usize;
    let mut primary_desc_hits = 0usize;
    let mut expanded_hits = 0usize;

    for term in &analysis.fts_terms {
        let in_name = name_lower.split('-').any(|seg| seg == term) || name_lower.contains(term);
        let in_tags = tags_set.contains(term.as_str());
        let in_desc = desc_lower.contains(term);
        if !(in_name || in_tags || in_desc) {
            continue;
        }
        let is_primary = query_term_set.contains(term.as_str());
        if is_primary {
            if in_name {
                primary_name_hits += 1;
            } else {
                primary_desc_hits += 1;
            }
        } else {
            expanded_hits += 1;
        }
        matched_terms.push(term.clone());
    }
    matched_terms.sort();
    matched_terms.dedup();
    let term_hits_in_name = primary_name_hits;
    let term_hits_in_tags_or_desc = primary_desc_hits + expanded_hits;
    let _ = (term_hits_in_name, term_hits_in_tags_or_desc);

    // Stack boost (only applied if at least 1 primary or expanded term already matched!)
    let mut stack_signals = Vec::new();
    let mut stack_boost = 0.0_f64;
    if primary_name_hits + primary_desc_hits + expanded_hits > 0 {
        for s in project_stack {
            if name_lower.contains(s) || tags_set.contains(s.as_str()) {
                stack_signals.push(s.clone());
            }
        }
        if !stack_signals.is_empty() {
            stack_boost = (stack_signals.len() as f64 * 0.09).min(0.22);
        }
    }

    // Intent + positive cues alignment
    let mut intent_boost = 0.0_f64;
    for intent in &analysis.intents {
        if name_lower.contains(intent) || tags_set.contains(intent.as_str()) || desc_lower.contains(intent) {
            intent_boost += 0.10;
        }
    }
    for cue in &detail.positive_cues {
        let cue_low = cue.to_ascii_lowercase();
        let hits = analysis
            .query_terms
            .iter()
            .filter(|t| cue_low.contains(t.as_str()))
            .count();
        if hits >= 2 {
            intent_boost += 0.08;
            break;
        }
    }
    intent_boost = intent_boost.min(0.26);

    // Specificity bonus: direct query words in skill name/tags outrank generic synonyms
    let mut specificity_bonus = ((primary_name_hits as f64) * 0.16)
        + ((primary_desc_hits as f64) * 0.06)
        + ((expanded_hits as f64) * 0.02);
    if analysis.query_terms.iter().any(|t| name_lower == *t) {
        specificity_bonus += 0.12;
    }
    if is_pinned {
        specificity_bonus += 0.15;
    }
    specificity_bonus = specificity_bonus.min(0.36);

    // Negative cue & niche-ecosystem gate (runs unconditionally so blockchain/embedded skills never leak)
    let mut negative_penalty = 0.0_f64;
    for neg in &detail.negative_cues {
        let neg_low = neg.to_ascii_lowercase();
        let neg_hits = analysis
            .query_terms
            .iter()
            .filter(|t| t.len() >= 4 && neg_low.contains(t.as_str()))
            .count();
        if neg_hits >= 2 {
            negative_penalty += 0.25;
        }
    }

    let mentions_web3 = analysis
        .query_terms
        .iter()
        .any(|t| matches!(t.as_str(), "solidity" | "web3" | "ethereum" | "blockchain" | "smart" | "contract" | "nft" | "defi" | "foundry" | "hardhat"));
    if !mentions_web3
        && (name_lower.contains("solidity")
            || name_lower.contains("web3")
            || name_lower.contains("defi")
            || name_lower.contains("nft"))
    {
        negative_penalty += 0.60;
    }

    let mentions_deps = analysis
        .query_terms
        .iter()
        .any(|t| matches!(t.as_str(), "dependency" | "dependencies" | "deps" | "sbom" | "supply" | "outdated"));
    if !mentions_deps && name_lower.contains("deps-audit") {
        negative_penalty += 0.35;
    }

    // Niche ecosystem / framework / diagramming / tool gates so unrelated specialists don't leak
    let niche_checks: &[(&[&str], &[&str])] = &[
        (&["bazel"], &["bazel"]),
        (&["c4-"], &["c4", "diagram", "mermaid", "architecture diagram"]),
        (&["seo-"], &["seo", "search engine", "meta tags", "sitemap"]),
        (&["helm", "k8s", "kubernetes"], &["helm", "kubernetes", "k8s", "cluster", "pod", "manifest"]),
        (&["php-"], &["php", "laravel", "symfony", "composer"]),
        (&["ruby-"], &["ruby", "rails", "bundler"]),
        (&["elixir-"], &["elixir", "phoenix", "erlang", "otp"]),
        (&["csharp-"], &["csharp", "c#", "dotnet", ".net"]),
        (&["golang-", "go-concurrency"], &["golang", "goroutine", "go.mod", "channel"]),
        (&["c-pro", "cpp-"], &["clang", "cmake", "malloc", "c++", "cpp"]),
        (&["payment-", "stripe-", "paypal-"], &["payment", "stripe", "paypal", "checkout", "billing"]),
        (&["git-"], &["git", "rebase", "reflog", "cherry-pick", "merge", "commit", "pr", "pull request"]),
    ];
    for (skill_prefixes, trigger_words) in niche_checks {
        if skill_prefixes.iter().any(|p| name_lower.contains(p)) {
            let allowed = trigger_words.iter().any(|w| {
                analysis.query_terms.iter().any(|q| q == w)
                    || analysis.intents.iter().any(|i| i == w)
            });
            if !allowed {
                negative_penalty += 0.50;
            }
        }
    }

    if analysis.ecosystem_hints.contains(&"rust".to_string()) && !name_lower.contains("rust") && !name_lower.contains("forge") {
        if name_lower.ends_with("-pro") {
            negative_penalty += 0.55;
        }
    }

    if !analysis.ecosystem_hints.is_empty() {
        let is_angular_skill = name_lower.contains("angular");
        if is_angular_skill && !analysis.query_terms.iter().any(|t| t == "angular") {
            negative_penalty += 0.40;
        }
        let is_mobile_native = name_lower.contains("react-native")
            && !analysis
                .query_terms
                .iter()
                .any(|t| matches!(t.as_str(), "native" | "mobile" | "ios" | "android" | "expo"));
        if is_mobile_native {
            negative_penalty += 0.35;
        }
    }

    // Require direct user query vocabulary support when non-pinned
    if primary_name_hits + primary_desc_hits == 0 && !is_pinned {
        negative_penalty += 0.35;
    }
    if matched_terms.is_empty() && !is_pinned {
        negative_penalty += 0.50;
    }

    let final_score = (bm25_component + stack_boost + intent_boost + specificity_bonus - negative_penalty).max(0.0);

    build_ranked_candidate(
        detail,
        bm25_component,
        stack_boost,
        intent_boost,
        specificity_bonus,
        negative_penalty,
        matched_terms,
        stack_signals,
        false,
        include_body,
    )
    .with_final_score(final_score)
}

#[allow(clippy::too_many_arguments)]
fn build_ranked_candidate(
    detail: &SkillDetailRecord,
    bm25_score: f64,
    stack_boost: f64,
    intent_boost: f64,
    specificity_bonus: f64,
    negative_penalty: f64,
    matched_terms: Vec<String>,
    stack_signals: Vec<String>,
    manual_override: bool,
    include_body: bool,
) -> RankedSkillCandidate {
    RankedSkillCandidate {
        skill_id: detail.summary.id.clone(),
        name: detail.summary.name.clone(),
        description: detail.summary.description.clone(),
        source_type: detail.summary.source_type,
        source_path: detail.summary.source_path.clone(),
        trust_level: detail.summary.trust_level,
        has_scripts: detail.summary.has_scripts,
        allowed_tools: detail.summary.allowed_tools.clone(),
        token_estimate: detail.summary.token_estimate,
        bm25_score,
        stack_boost,
        intent_boost,
        specificity_bonus,
        negative_penalty,
        final_score: if manual_override {
            1.0
        } else {
            (bm25_score + stack_boost + intent_boost + specificity_bonus - negative_penalty).max(0.0)
        },
        matched_terms,
        stack_signals,
        manual_override,
        requires_approval: detail.summary.trust_level.requires_script_approval() && detail.summary.has_scripts,
        body_markdown: if include_body {
            Some(detail.body_markdown.clone())
        } else {
            None
        },
    }
}

trait FinalScoreExt {
    fn with_final_score(self, score: f64) -> Self;
}

impl FinalScoreExt for RankedSkillCandidate {
    fn with_final_score(mut self, score: f64) -> Self {
        self.final_score = score;
        self
    }
}

fn skill_token_set(detail: &SkillDetailRecord) -> HashSet<String> {
    let mut set = HashSet::new();
    for seg in detail.summary.name.split('-') {
        if seg.len() >= 3 && !STOP_WORDS.contains(&seg) {
            set.insert(seg.to_string());
        }
    }
    for t in &detail.summary.tags {
        if t.len() >= 3 && !STOP_WORDS.contains(&t.as_str()) {
            set.insert(t.clone());
        }
    }
    set
}

fn jaccard_similarity(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
    if a.is_empty() && b.is_empty() {
        return 0.0;
    }
    let inter = a.intersection(b).count() as f64;
    let union = a.union(b).count() as f64;
    if union == 0.0 {
        0.0
    } else {
        inter / union
    }
}

fn tokenize_alpha(input: &str) -> Vec<String> {
    input
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_matches('-').to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn format_skill_token(word: &str) -> String {
    match word.to_ascii_lowercase().as_str() {
        "ai" => "AI".to_string(),
        "api" => "API".to_string(),
        "ui" => "UI".to_string(),
        "ux" => "UX".to_string(),
        "sql" => "SQL".to_string(),
        "dag" => "DAG".to_string(),
        "dags" => "DAGs".to_string(),
        "llm" => "LLM".to_string(),
        "llms" => "LLMs".to_string(),
        "rag" => "RAG".to_string(),
        "ci" => "CI".to_string(),
        "cd" => "CD".to_string(),
        "css" => "CSS".to_string(),
        "html" => "HTML".to_string(),
        "cli" => "CLI".to_string(),
        "mcp" => "MCP".to_string(),
        "sdk" => "SDK".to_string(),
        "jwt" => "JWT".to_string(),
        "xss" => "XSS".to_string(),
        "oauth" => "OAuth".to_string(),
        "graphql" => "GraphQL".to_string(),
        "rest" => "REST".to_string(),
        "aws" => "AWS".to_string(),
        "gcp" => "GCP".to_string(),
        "k8s" => "K8s".to_string(),
        "ts" => "TypeScript".to_string(),
        "js" => "JavaScript".to_string(),
        "db" => "DB".to_string(),
        "orm" => "ORM".to_string(),
        "rpc" => "RPC".to_string(),
        "http" => "HTTP".to_string(),
        "https" => "HTTPS".to_string(),
        "tls" => "TLS".to_string(),
        "ssh" => "SSH".to_string(),
        "tdd" => "TDD".to_string(),
        "e2e" => "E2E".to_string(),
        "fts5" => "FTS5".to_string(),
        "nextjs" => "Next.js".to_string(),
        "nodejs" => "Node.js".to_string(),
        "fastapi" => "FastAPI".to_string(),
        "postgresql" => "PostgreSQL".to_string(),
        "optimize" => "Optimization".to_string(),
        other => {
            let mut chars = other.chars();
            match chars.next() {
                None => String::new(),
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
            }
        }
    }
}

pub fn humanize_skill_name(kebab: &str) -> String {
    let cleaned = kebab.strip_prefix("forge-").unwrap_or(kebab);
    if let Some(rest) = cleaned.strip_prefix("agent-orchestration-multi-agent-") {
        let mut out = vec!["Multi-Agent".to_string()];
        out.extend(rest.split('-').filter(|w| !w.is_empty()).map(format_skill_token));
        return out.join(" ");
    }
    if let Some(rest) = cleaned.strip_prefix("agent-orchestration-") {
        let tail = rest
            .split('-')
            .filter(|w| !w.is_empty())
            .map(format_skill_token)
            .collect::<Vec<_>>()
            .join(" ");
        return format!("Agent Orchestration — {tail}");
    }
    cleaned
        .split('-')
        .filter(|w| !w.is_empty())
        .map(format_skill_token)
        .collect::<Vec<_>>()
        .join(" ")
}

/// Optional helper for diagnostics/search output summaries.
pub fn summarize_router_scores(resp: &RouteResponse) -> HashMap<String, f64> {
    resp.selected
        .iter()
        .chain(resp.suggested.iter())
        .map(|c| (c.name.clone(), c.final_score))
        .collect()
}
