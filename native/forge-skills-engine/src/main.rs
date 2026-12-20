use clap::{Parser, Subcommand};
use forge_skills_engine::eval::run_eval_file;
use forge_skills_engine::ingestor::{ingest_directory, ingest_git_repository};
use forge_skills_engine::router::route_skills;
use forge_skills_engine::rpc::run_stdio_worker;
use forge_skills_engine::types::{RouteRequest, RoutingMode, SourceType};
use forge_skills_engine::validator::{validate_skill_dir, ValidatorLimits};
use forge_skills_engine::vault::SkillVault;
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "forge-skills-engine", version, about = "FORGE Intelligent Agent Skills Engine")]
struct Cli {
    #[arg(long, global = true, help = "Path to Vault SQLite database")]
    db: Option<PathBuf>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Run persistent NDJSON RPC worker over stdin/stdout
    ServeStdio {
        #[arg(long)]
        cache_root: Option<PathBuf>,
    },
    /// Validate a SKILL.md directory
    Validate { path: PathBuf },
    /// Ingest a local skill directory or repository checkout
    IngestDir {
        path: PathBuf,
        #[arg(long, default_value = "local")]
        source_type: String,
        #[arg(long)]
        repo: Option<String>,
    },
    /// Clone or sync a Git skill repository and ingest it into the Vault
    IngestGit {
        url: String,
        #[arg(long)]
        cache_dir: PathBuf,
        #[arg(long, default_value = "official_catalog")]
        source_type: String,
    },
    /// List skills in the Vault
    List {
        #[arg(long)]
        filter: Option<String>,
        #[arg(long)]
        include_disabled: bool,
    },
    /// Route skills for a prompt
    Route {
        query: String,
        #[arg(long)]
        project: Option<String>,
        #[arg(long)]
        mode: Option<String>,
    },
    /// Run Gate G1 benchmark evaluation on a labeled JSON dataset
    Eval { dataset: PathBuf },
}

fn default_db_path() -> PathBuf {
    if let Ok(home) = std::env::var("DSH_HOME") {
        if !home.trim().is_empty() {
            return PathBuf::from(home).join("skill-vault").join("index.sqlite");
        }
    }
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".dsh")
        .join("skill-vault")
        .join("index.sqlite")
}

fn main() {
    let cli = Cli::parse();
    let db_path = cli.db.unwrap_or_else(default_db_path);
    let cache_root = db_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));

    let res: Result<(), Box<dyn std::error::Error>> = (|| match cli.command {
        Commands::ServeStdio { cache_root: cr } => {
            run_stdio_worker(&db_path, cr.as_deref().unwrap_or(&cache_root))?;
            Ok(())
        }
        Commands::Validate { path } => {
            let parsed = validate_skill_dir(&path, &ValidatorLimits::default())?;
            println!("{}", serde_json::to_string_pretty(&parsed)?);
            Ok(())
        }
        Commands::IngestDir {
            path,
            source_type,
            repo,
        } => {
            let mut vault = SkillVault::open(&db_path)?;
            let st = SourceType::from_str_lossy(&source_type);
            let report = ingest_directory(
                &mut vault,
                &path,
                st,
                repo.as_deref(),
                None,
                &ValidatorLimits::default(),
            )?;
            println!("{}", serde_json::to_string_pretty(&report)?);
            Ok(())
        }
        Commands::IngestGit {
            url,
            cache_dir,
            source_type,
        } => {
            let mut vault = SkillVault::open(&db_path)?;
            let st = SourceType::from_str_lossy(&source_type);
            let report = ingest_git_repository(
                &mut vault,
                &url,
                &cache_dir,
                st,
                &ValidatorLimits::default(),
            )?;
            println!("{}", serde_json::to_string_pretty(&report)?);
            Ok(())
        }
        Commands::List {
            filter,
            include_disabled,
        } => {
            let vault = SkillVault::open(&db_path)?;
            let items = vault.list_skills(filter.as_deref(), include_disabled)?;
            println!("{}", serde_json::to_string_pretty(&items)?);
            Ok(())
        }
        Commands::Route {
            query,
            project,
            mode,
        } => {
            let vault = SkillVault::open(&db_path)?;
            let mode_override = mode.as_deref().and_then(RoutingMode::from_str);
            let resp = route_skills(
                &vault,
                &RouteRequest {
                    query,
                    project_root: project,
                    active_files: Vec::new(),
                    manual_skills: Vec::new(),
                    excluded_skills: Vec::new(),
                    approved_skills: Vec::new(),
                    mode_override,
                    include_bodies: false,
                },
            )?;
            println!("{}", serde_json::to_string_pretty(&resp)?);
            Ok(())
        }
        Commands::Eval { dataset } => {
            let vault = SkillVault::open(&db_path)?;
            let summary = run_eval_file(&vault, &dataset)?;
            println!("{}", serde_json::to_string_pretty(&summary)?);
            if !summary.gate_g1_passed {
                std::process::exit(2);
            }
            Ok(())
        }
    })();

    if let Err(err) = res {
        eprintln!("forge-skills-engine: {err}");
        std::process::exit(1);
    }
}
