#!/bin/sh
# Official per-user POSIX installer for the standalone FORGE CLI on Linux (x86_64).
# Repository: https://github.com/7H-ANKUR/forge
#
# Safer alternative to `curl -fsSL ... | sh`:
#   curl -fsSL https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh -o install.sh
#   less install.sh
#   sh install.sh

set -eu

REPO="7H-ANKUR/forge"
API_RELEASES="https://api.github.com/repos/${REPO}/releases"
RELEASES_URL="https://github.com/${REPO}/releases"

VERSION=""
CHANNEL="stable"
INSTALL_DIR="${HOME}/.local/share/forge-cli"
BIN_LINK_DIR="${HOME}/.local/bin"
NO_PATH=0
UNINSTALL=0
LOCAL_ARCHIVE=""
LOCAL_CHECKSUM=""

usage() {
  cat <<'EOF'
Usage: install.sh [options]

Options:
  --version <ver>         Install an explicit release version (e.g. 0.3.0-rc.4)
  --channel <name>        Release channel: stable (default) or nightly
  --install-dir <dir>     Root directory for FORGE CLI files (default: ~/.local/share/forge-cli)
  --no-path               Do not update shell PATH profiles
  --uninstall             Remove FORGE CLI files and symlinks while preserving $DSH_HOME
  --local-archive <file>  Install from a local .tar.gz archive (requires --local-checksum)
  --local-checksum <hex>  Expected 64-char SHA-256 hex digest for --local-archive
  -h, --help              Show this help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version)
      [ $# -ge 2 ] || { echo "forge-install: --version requires a value" >&2; exit 1; }
      VERSION="$2"; shift 2 ;;
    --channel)
      [ $# -ge 2 ] || { echo "forge-install: --channel requires a value" >&2; exit 1; }
      CHANNEL="$2"; shift 2 ;;
    --install-dir)
      [ $# -ge 2 ] || { echo "forge-install: --install-dir requires a value" >&2; exit 1; }
      INSTALL_DIR="$2"; shift 2 ;;
    --no-path)
      NO_PATH=1; shift ;;
    --uninstall)
      UNINSTALL=1; shift ;;
    --local-archive)
      [ $# -ge 2 ] || { echo "forge-install: --local-archive requires a value" >&2; exit 1; }
      LOCAL_ARCHIVE="$2"; shift 2 ;;
    --local-checksum)
      [ $# -ge 2 ] || { echo "forge-install: --local-checksum requires a value" >&2; exit 1; }
      LOCAL_CHECKSUM="$2"; shift 2 ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "forge-install: unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

case "${CHANNEL}" in
  stable|nightly) ;;
  *) echo "forge-install: invalid --channel '${CHANNEL}' (expected stable or nightly)" >&2; exit 1 ;;
esac

step() {
  printf '[%s] %s\n' "$1" "$2"
}

fail() {
  printf 'forge-install: error: %s\n' "$1" >&2
  exit 1
}

download_file() {
  url="$1"
  out="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 2 -H "User-Agent: forge-cli-installer" "$url" -o "$out"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$out" --header="User-Agent: forge-cli-installer" "$url"
  else
    fail "Neither curl nor wget is available. Install one of them and retry."
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print tolower($1)}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print tolower($1)}'
  else
    fail "Neither sha256sum nor shasum is available to verify archive integrity."
  fi
}

is_verified_root() {
  dir="$1"
  [ -f "${dir}/metadata.json" ] && [ -d "${dir}/bin" ] && grep -q '"product"[[:space:]]*:[[:space:]]*"forge-cli"' "${dir}/metadata.json"
}

check_tar_safety() {
  archive="$1"
  unsafe="$(tar -tzf "$archive" | awk '/^\// || /(^|\/)\.\.(\/|$)/ { print; exit }')"
  [ -z "$unsafe" ] || fail "Refusing archive with unsafe entry path: ${unsafe}"
}

add_path_profile() {
  target_dir="$1"
  case ":${PATH}:" in
    *":${target_dir}:"*)
      step "PATH" "Already present in PATH: ${target_dir}"
      return 0 ;;
  esac

  shell_name="$(basename "${SHELL:-sh}")"
  export_line="export PATH=\"${target_dir}:\$PATH\""
  case "$shell_name" in
    zsh)
      rc="${HOME}/.zshrc"
      if [ -f "$rc" ] && grep -Fq "$target_dir" "$rc"; then
        step "PATH" "Already configured in ${rc}"
      else
        printf '\n# FORGE CLI\n%s\n' "$export_line" >> "$rc"
        step "PATH" "Added ${target_dir} to ${rc}"
      fi ;;
    bash)
      rc="${HOME}/.bashrc"
      if [ -f "$rc" ] && grep -Fq "$target_dir" "$rc"; then
        step "PATH" "Already configured in ${rc}"
      else
        printf '\n# FORGE CLI\n%s\n' "$export_line" >> "$rc"
        step "PATH" "Added ${target_dir} to ${rc}"
      fi ;;
    fish)
      fish_conf="${HOME}/.config/fish/config.fish"
      mkdir -p "$(dirname "$fish_conf")"
      fish_line="fish_add_path -g \"${target_dir}\""
      if [ -f "$fish_conf" ] && grep -Fq "$target_dir" "$fish_conf"; then
        step "PATH" "Already configured in ${fish_conf}"
      else
        printf '\n# FORGE CLI\n%s\n' "$fish_line" >> "$fish_conf"
        step "PATH" "Added ${target_dir} to ${fish_conf}"
      fi ;;
    *)
      step "PATH" "Add this line to your shell profile:"
      printf '  %s\n' "$export_line" ;;
  esac
}

# --- Uninstall flow ---
if [ "$UNINSTALL" -eq 1 ]; then
  dsh_home="${DSH_HOME:-${HOME}/.dsh}"
  [ "$INSTALL_DIR" != "$dsh_home" ] || fail "Refusing to remove user data directory: ${INSTALL_DIR}"
  for link_name in forge dsh; do
    link_path="${BIN_LINK_DIR}/${link_name}"
    if [ -L "$link_path" ]; then
      link_target="$(readlink "$link_path" 2>/dev/null || true)"
      case "$link_target" in
        "${INSTALL_DIR}"/*)
          rm -f "$link_path"
          step "REMOVE" "Removed symlink ${link_path}" ;;
        *)
          step "KEEP" "Kept ${link_path} (does not point into ${INSTALL_DIR})" ;;
      esac
    fi
  done
  if [ -e "$INSTALL_DIR" ]; then
    is_verified_root "$INSTALL_DIR" || fail "Directory '${INSTALL_DIR}' does not have a verified FORGE CLI metadata.json. Refusing to delete."
    rm -rf "$INSTALL_DIR"
    step "OK" "Uninstalled FORGE CLI from ${INSTALL_DIR}"
  else
    step "FORGE" "No installation found at ${INSTALL_DIR}"
  fi
  step "INFO" "User data preserved at: ${dsh_home} (sessions, providers, skills, memory)"
  exit 0
fi

# --- OS and architecture check ---
OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"
[ "$OS_NAME" = "Linux" ] || fail "Unsupported OS '${OS_NAME}'. Use install.ps1 on Windows."
case "$ARCH_NAME" in
  x86_64|amd64) ASSET_NAME="forge-linux-x64.tar.gz" ;;
  aarch64|arm64) fail "Linux ARM64 builds are not yet published. Currently supported: linux-x64." ;;
  *) fail "Unsupported architecture '${ARCH_NAME}'. Currently supported: linux-x64." ;;
esac

TMPDIR_WORK="$(mktemp -d "${TMPDIR:-/tmp}/forge-cli-install.XXXXXX")"
trap 'rm -rf "$TMPDIR_WORK"' EXIT INT TERM

if [ -n "$LOCAL_ARCHIVE" ]; then
  [ -f "$LOCAL_ARCHIVE" ] || fail "Local archive not found: ${LOCAL_ARCHIVE}"
  printf '%s' "$LOCAL_CHECKSUM" | grep -Eq '^[a-fA-F0-9]{64}$' || fail "Refusing unverified local install: --local-checksum must be a 64-char SHA-256 hex digest."
  ARCHIVE_PATH="$LOCAL_ARCHIVE"
  EXPECTED_HASH="$(printf '%s' "$LOCAL_CHECKSUM" | tr '[:upper:]' '[:lower:]')"
  step "LOCAL" "Using archive ${ARCHIVE_PATH}"
else
  step "FORGE" "Resolving ${CHANNEL} release from ${REPO}..."
  RELEASE_JSON="${TMPDIR_WORK}/release.json"
  if [ -n "$VERSION" ]; then
    case "$VERSION" in v*) TAG="$VERSION" ;; *) TAG="v${VERSION}" ;; esac
    download_file "${API_RELEASES}/tags/${TAG}" "$RELEASE_JSON" || fail "Release '${TAG}' not found at ${RELEASES_URL}."
  else
    download_file "${API_RELEASES}?per_page=20" "$RELEASE_JSON" || fail "Could not query GitHub Releases (network or rate limit)."
  fi

  # Parse asset URLs using python3 or node if available without external dependencies.
  if command -v python3 >/dev/null 2>&1; then
    PARSED="$(python3 - "$RELEASE_JSON" "$CHANNEL" "$ASSET_NAME" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
channel, asset_name = sys.argv[2], sys.argv[3]
releases = [data] if isinstance(data, dict) else [r for r in data if not r.get("draft")]
if not releases:
    sys.exit("NO_RELEASES")
if isinstance(data, dict):
    rel = data
elif channel == "nightly":
    rel = releases[0]
else:
    stables = [r for r in releases if not r.get("prerelease")]
    if not stables:
        sys.exit("NO_STABLE")
    rel = stables[0]
assets = {a["name"]: a["browser_download_url"] for a in rel.get("assets", [])}
if asset_name not in assets:
    sys.exit("MISSING_ASSET:" + rel.get("tag_name", ""))
if "SHA256SUMS.txt" not in assets:
    sys.exit("MISSING_SUMS:" + rel.get("tag_name", ""))
print(rel.get("tag_name", ""))
print(assets[asset_name])
print(assets["SHA256SUMS.txt"])
PY
)" || fail "Release lookup failed (${PARSED:-check ${RELEASES_URL}})."
  else
    fail "python3 is required to parse GitHub Releases metadata cleanly. Install python3 or use --local-archive."
  fi

  TAG_NAME="$(printf '%s\n' "$PARSED" | sed -n '1p')"
  ASSET_URL="$(printf '%s\n' "$PARSED" | sed -n '2p')"
  SUMS_URL="$(printf '%s\n' "$PARSED" | sed -n '3p')"
  SUMS_PATH="${TMPDIR_WORK}/SHA256SUMS.txt"
  ARCHIVE_PATH="${TMPDIR_WORK}/${ASSET_NAME}"

  step "DOWNLOAD" "Fetching SHA256SUMS.txt for ${TAG_NAME}..."
  download_file "$SUMS_URL" "$SUMS_PATH" || fail "Failed to download SHA256SUMS.txt."
  EXPECTED_HASH="$(awk -v name="$ASSET_NAME" '
    {
      file = $2
      sub(/^\*/, "", file)
      sub(/^\.\//, "", file)
      if (file == name && $1 ~ /^[a-fA-F0-9]{64}$/) { print tolower($1); exit }
    }
  ' "$SUMS_PATH")"
  [ -n "$EXPECTED_HASH" ] || fail "SHA256SUMS.txt does not list ${ASSET_NAME}."
  step "DOWNLOAD" "Downloading ${ASSET_NAME} (${TAG_NAME})..."
  download_file "$ASSET_URL" "$ARCHIVE_PATH" || fail "Failed to download ${ASSET_NAME}."
fi

step "VERIFY" "Checking SHA-256 integrity..."
ACTUAL_HASH="$(sha256_of "$ARCHIVE_PATH")"
[ "$ACTUAL_HASH" = "$EXPECTED_HASH" ] || fail "SHA-256 mismatch! Expected ${EXPECTED_HASH}, got ${ACTUAL_HASH}."
step "VERIFY" "SHA-256 OK ($(printf '%s' "$ACTUAL_HASH" | cut -c1-12)...)"

check_tar_safety "$ARCHIVE_PATH"

EXTRACT_DIR="${TMPDIR_WORK}/extract"
mkdir -p "$EXTRACT_DIR"
step "INSTALL" "Extracting verified archive..."
tar -xzf "$ARCHIVE_PATH" -C "$EXTRACT_DIR"

if [ -f "${EXTRACT_DIR}/forge/metadata.json" ]; then
  STAGED_ROOT="${EXTRACT_DIR}/forge"
else
  STAGED_ROOT="${EXTRACT_DIR}"
fi
is_verified_root "$STAGED_ROOT" || fail "Archive does not contain a valid FORGE CLI layout."
[ -f "${STAGED_ROOT}/bin/forge" ] || fail "Archive is missing bin/forge."
chmod 755 "${STAGED_ROOT}/bin/forge"
[ -f "${STAGED_ROOT}/bin/dsh" ] && chmod 755 "${STAGED_ROOT}/bin/dsh"
[ -f "${STAGED_ROOT}/bin/forge-skills-engine" ] && chmod 755 "${STAGED_ROOT}/bin/forge-skills-engine"
[ -f "${STAGED_ROOT}/runtime/node" ] && chmod 755 "${STAGED_ROOT}/runtime/node"

PARENT_DIR="$(dirname "$INSTALL_DIR")"
mkdir -p "$PARENT_DIR"
PENDING_DIR="${PARENT_DIR}/.forge-staging-$$"
BACKUP_DIR="${PARENT_DIR}/.forge-backup-$$"
rm -rf "$PENDING_DIR" "$BACKUP_DIR"
mv "$STAGED_ROOT" "$PENDING_DIR"

HAD_EXISTING=0
if [ -e "$INSTALL_DIR" ]; then
  HAD_EXISTING=1
  mv "$INSTALL_DIR" "$BACKUP_DIR"
fi
if ! mv "$PENDING_DIR" "$INSTALL_DIR"; then
  if [ "$HAD_EXISTING" -eq 1 ] && [ -e "$BACKUP_DIR" ] && [ ! -e "$INSTALL_DIR" ]; then
    mv "$BACKUP_DIR" "$INSTALL_DIR"
  fi
  rm -rf "$PENDING_DIR"
  fail "Failed to activate new FORGE CLI installation."
fi
rm -rf "$BACKUP_DIR"

mkdir -p "$BIN_LINK_DIR"
ln -sf "${INSTALL_DIR}/bin/forge" "${BIN_LINK_DIR}/forge"
if [ -f "${INSTALL_DIR}/bin/dsh" ]; then
  ln -sf "${INSTALL_DIR}/bin/dsh" "${BIN_LINK_DIR}/dsh"
fi

if [ "$NO_PATH" -eq 0 ]; then
  add_path_profile "$BIN_LINK_DIR"
else
  step "PATH" "Skipped shell profile update (--no-path). Binary location: ${BIN_LINK_DIR}/forge"
fi

REPORTED_VER="$("${BIN_LINK_DIR}/forge" --version 2>&1 | head -n 1)" || fail "Installed forge failed verification check."
step "OK" "FORGE CLI ${REPORTED_VER} installed to ${INSTALL_DIR} (linked in ${BIN_LINK_DIR}/forge)"
step "NEXT" "Open a new terminal if 'forge' is not yet recognized, then run: forge"
