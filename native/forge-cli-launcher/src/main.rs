use std::env;
use std::path::PathBuf;
use std::process::{exit, Command};

fn node_exe_name() -> &'static str {
    if cfg!(windows) {
        "node.exe"
    } else {
        "node"
    }
}

fn skills_engine_name() -> &'static str {
    if cfg!(windows) {
        "forge-skills-engine.exe"
    } else {
        "forge-skills-engine"
    }
}

fn fail(message: &str) -> ! {
    eprintln!("forge: {message}");
    exit(1);
}

fn resolve_install_root() -> PathBuf {
    let exe = env::current_exe().unwrap_or_else(|err| fail(&format!("cannot resolve executable path: {err}")));
    let canonical = exe.canonicalize().unwrap_or(exe);
    #[cfg(windows)]
    let canonical = {
        let s = canonical.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            PathBuf::from(stripped)
        } else {
            canonical
        }
    };
    let bin_dir = canonical
        .parent()
        .unwrap_or_else(|| fail("executable has no parent directory"));
    bin_dir
        .parent()
        .map(PathBuf::from)
        .unwrap_or_else(|| fail("cannot determine FORGE CLI installation root"))
}

fn main() {
    let install_root = resolve_install_root();
    let node_path = install_root.join("runtime").join(node_exe_name());
    let entry_path = install_root.join("app").join("apps").join("cli").join("lib").join("bin.js");
    let skills_bin = install_root.join("bin").join(skills_engine_name());
    let builtin_skills = install_root.join("app").join("skills");

    if !node_path.is_file() {
        fail(&format!(
            "bundled Node runtime not found at {}. Reinstall FORGE CLI.",
            node_path.display()
        ));
    }
    if !entry_path.is_file() {
        fail(&format!(
            "FORGE CLI entrypoint not found at {}. Reinstall FORGE CLI.",
            entry_path.display()
        ));
    }

    let mut cmd = Command::new(&node_path);
    cmd.arg(&entry_path);
    cmd.args(env::args_os().skip(1));
    cmd.env("FORGE_CLI_INSTALL_ROOT", &install_root);

    if env::var_os("FORGE_SKILLS_ENGINE_BIN").is_none() && skills_bin.is_file() {
        cmd.env("FORGE_SKILLS_ENGINE_BIN", &skills_bin);
    }
    if env::var_os("FORGE_BUILTIN_SKILLS_DIR").is_none() && builtin_skills.is_dir() {
        cmd.env("FORGE_BUILTIN_SKILLS_DIR", &builtin_skills);
    }

    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let err = cmd.exec();
        fail(&format!("failed to exec {}: {err}", node_path.display()));
    }

    #[cfg(windows)]
    {
        let status = cmd
            .status()
            .unwrap_or_else(|err| fail(&format!("failed to launch {}: {err}", node_path.display())));
        exit(status.code().unwrap_or(1));
    }
}
