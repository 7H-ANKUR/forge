<#
.SYNOPSIS
    Official per-user installer for the standalone FORGE CLI on Windows 10/11 (x64).

.DESCRIPTION
    Downloads the verified FORGE CLI archive from GitHub Releases (7H-ANKUR/forge),
    verifies SHA-256 integrity before extraction, installs to a per-user directory
    (%LOCALAPPDATA%\Programs\FORGE-CLI by default), and idempotently adds its bin\
    subdirectory to the current user's PATH without requiring administrator privileges
    or modifying PowerShell execution policy.

    Safer alternative to `irm ... | iex`:
      Invoke-WebRequest https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.ps1 -OutFile install.ps1
      Get-Content install.ps1
      .\install.ps1

.PARAMETER Version
    Explicit release version to install (for example: 0.3.0-rc.4). Defaults to latest for Channel.

.PARAMETER Channel
    Release channel when -Version is omitted: stable (default) or nightly.

.PARAMETER InstallDir
    Custom per-user installation root (bin\ will be placed inside this directory).
    Defaults to %LOCALAPPDATA%\Programs\FORGE-CLI.

.PARAMETER NoPath
    Do not modify the current user's persistent PATH.

.PARAMETER Uninstall
    Remove only the verified FORGE CLI installation and its owned PATH entry.
    Preserves $DSH_HOME, sessions, provider configs, skills, and project memory.

.PARAMETER LocalArchive
    Install from a local archive file instead of downloading (requires -LocalChecksum).

.PARAMETER LocalChecksum
    Expected SHA-256 hex digest for -LocalArchive (mandatory when -LocalArchive is used).
#>
[CmdletBinding()]
param(
    [string]$Version = '',
    [ValidateSet('stable', 'nightly')]
    [string]$Channel = 'stable',
    [string]$InstallDir = '',
    [switch]$NoPath,
    [switch]$Uninstall,
    [string]$LocalArchive = '',
    [string]$LocalChecksum = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Repo = '7H-ANKUR/forge'
$ApiReleases = "https://api.github.com/repos/$Repo/releases"
$ReleasesUrl = "https://github.com/$Repo/releases"

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $localAppData = [Environment]::GetFolderPath('LocalApplicationData')
    if ([string]::IsNullOrWhiteSpace($localAppData)) {
        $localAppData = $env:LOCALAPPDATA
    }
    if ([string]::IsNullOrWhiteSpace($localAppData)) {
        throw 'Unable to determine LOCALAPPDATA. Pass -InstallDir explicitly.'
    }
    $InstallDir = Join-Path $localAppData 'Programs\FORGE-CLI'
}
$InstallDir = [IO.Path]::GetFullPath($InstallDir)
$BinDir = Join-Path $InstallDir 'bin'

function Write-ForgeStep([string]$Label, [string]$Message) {
    Write-Host "[$Label] $Message"
}

function Get-ComparablePath([string]$PathValue) {
    $expanded = [Environment]::ExpandEnvironmentVariables($PathValue.Trim().Trim('"'))
    try {
        if (-not [IO.Path]::IsPathRooted($expanded)) { return $expanded }
        return [IO.Path]::GetFullPath($expanded).TrimEnd('\', '/').ToUpperInvariant()
    } catch {
        return $expanded
    }
}

function Get-WindowsArch {
    $arch = $env:PROCESSOR_ARCHITEW6432
    if ([string]::IsNullOrWhiteSpace($arch)) { $arch = $env:PROCESSOR_ARCHITECTURE }
    switch ($arch.ToUpperInvariant()) {
        'AMD64' { return 'x64' }
        'X86_64' { return 'x64' }
        'ARM64' { return 'arm64' }
        default { return $arch.ToLowerInvariant() }
    }
}

function Test-VerifiedInstallRoot([string]$Dir) {
    $metaPath = Join-Path $Dir 'metadata.json'
    if (-not (Test-Path -LiteralPath $metaPath -PathType Leaf)) { return $false }
    if (-not (Test-Path -LiteralPath (Join-Path $Dir 'bin') -PathType Container)) { return $false }
    try {
        $meta = Get-Content -LiteralPath $metaPath -Raw | ConvertFrom-Json
        return ($meta.product -eq 'forge-cli')
    } catch {
        return $false
    }
}

function Update-UserPath([string]$TargetBinDir, [ValidateSet('add', 'remove')][string]$Mode) {
    $targetCmp = Get-ComparablePath $TargetBinDir
    if ($TargetBinDir.Contains(';') -or $TargetBinDir.Contains([char]0)) {
        throw "Install bin directory cannot be represented safely in PATH: $TargetBinDir"
    }

    $envKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    if ($null -eq $envKey) {
        $envKey = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
    }
    try {
        $raw = $envKey.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        $kind = if ($null -ne $raw) { $envKey.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
        if ($null -ne $raw -and $raw -isnot [string]) {
            throw 'User PATH registry value is not a string; refusing to overwrite it.'
        }
        $parts = if ([string]::IsNullOrEmpty($raw)) { @() } else { @($raw.Split(';') | Where-Object { $_ -ne '' }) }
        $existing = @($parts | Where-Object { (Get-ComparablePath $_) -eq $targetCmp })

        if ($Mode -eq 'add') {
            if ($existing.Count -gt 0) {
                Write-ForgeStep 'PATH' "Already present in user PATH: $TargetBinDir"
            } else {
                $nextParts = @($parts) + @($TargetBinDir)
                $envKey.SetValue('Path', ($nextParts -join ';'), $kind)
                Write-ForgeStep 'PATH' "Added to current-user PATH: $TargetBinDir"
            }
            $sessionParts = @($env:Path.Split(';') | Where-Object { $_ -ne '' })
            if (@($sessionParts | Where-Object { (Get-ComparablePath $_) -eq $targetCmp }).Count -eq 0) {
                $env:Path = ($sessionParts + @($TargetBinDir)) -join ';'
            }
        } else {
            $kept = @($parts | Where-Object { (Get-ComparablePath $_) -ne $targetCmp })
            if ($kept.Count -ne $parts.Count) {
                $envKey.SetValue('Path', ($kept -join ';'), $kind)
                Write-ForgeStep 'PATH' "Removed from current-user PATH: $TargetBinDir"
            } else {
                Write-ForgeStep 'PATH' "Entry not present in user PATH: $TargetBinDir"
            }
        }
    } finally {
        $envKey.Dispose()
    }

    try {
        if (-not ('ForgeEnvBroadcast' -as [type])) {
            Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class ForgeEnvBroadcast { [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, string l, uint f, uint t, out IntPtr r); }'
        }
        $ignored = [IntPtr]::Zero
        [void][ForgeEnvBroadcast]::SendMessageTimeout([IntPtr]0xffff, 0x1a, [IntPtr]::Zero, 'Environment', 2, 2000, [ref]$ignored)
    } catch {
        # Best-effort notification; PATH change is already persisted in HKCU\Environment.
    }
}

function Get-ExpectedSha256([string]$SumsPath, [string]$AssetName) {
    foreach ($line in Get-Content -LiteralPath $SumsPath) {
        $trimmed = $line.Trim()
        if ($trimmed -match '^([a-fA-F0-9]{64})\s+\*?(.+)$') {
            $hash = $Matches[1].ToLowerInvariant()
            $target = $Matches[2].Trim() -replace '^\./', ''
            if ($target -eq $AssetName) { return $hash }
        }
    }
    return $null
}

function Resolve-TargetRelease([string]$RequestedVersion, [string]$SelectedChannel) {
    $headers = @{
        Accept = 'application/vnd.github+json'
        'User-Agent' = 'forge-cli-installer'
    }
    if (-not [string]::IsNullOrWhiteSpace($RequestedVersion)) {
        $tag = if ($RequestedVersion.StartsWith('v')) { $RequestedVersion } else { "v$RequestedVersion" }
        try {
            return Invoke-RestMethod -Uri "$ApiReleases/tags/$([Uri]::EscapeDataString($tag))" -Headers $headers -UseBasicParsing
        } catch {
            throw "Release '$tag' was not found at $ReleasesUrl. Details: $($_.Exception.Message)"
        }
    }
    try {
        $all = @(Invoke-RestMethod -Uri "$ApiReleases`?per_page=20" -Headers $headers -UseBasicParsing | Where-Object { -not $_.draft })
    } catch {
        throw "Could not query GitHub Releases at $ApiReleases (network or rate-limit error): $($_.Exception.Message)"
    }
    if ($all.Count -eq 0) {
        throw "No releases are published yet at $ReleasesUrl."
    }
    if ($SelectedChannel -eq 'nightly') {
        return $all[0]
    }
    $stable = $all | Where-Object { -not $_.prerelease } | Select-Object -First 1
    if ($null -eq $stable) {
        throw "No stable release is published yet at $ReleasesUrl. Use -Channel nightly to install a prerelease."
    }
    return $stable
}

function Assert-SafeArchivePaths([string]$ZipPath) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName
            if ([IO.Path]::IsPathRooted($name) -or $name -match '(^|[\\/])\.\.([\\/]|$)' -or $name.Contains(':')) {
                throw "Refusing archive with unsafe entry path: $name"
            }
        }
    } finally {
        $zip.Dispose()
    }
}

# --- Uninstall flow ---
if ($Uninstall) {
    $dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
    if ((Get-ComparablePath $InstallDir) -eq (Get-ComparablePath $dshHome)) {
        throw "Refusing to remove user data directory: $InstallDir"
    }
    if (-not (Test-Path -LiteralPath $InstallDir)) {
        Write-ForgeStep 'FORGE' "No installation found at $InstallDir"
        if (-not $NoPath) { Update-UserPath -TargetBinDir $BinDir -Mode remove }
        exit 0
    }
    if (-not (Test-VerifiedInstallRoot $InstallDir)) {
        throw "Directory '$InstallDir' does not contain a verified FORGE CLI metadata.json manifest. Refusing to delete."
    }
    if (-not $NoPath) { Update-UserPath -TargetBinDir $BinDir -Mode remove }
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
    Write-ForgeStep 'OK' "Uninstalled FORGE CLI from $InstallDir"
    Write-ForgeStep 'INFO' "User data preserved at: $dshHome (sessions, providers, skills, memory)"
    exit 0
}

# --- Architecture check ---
if (-not $Uninstall -and (Test-Path -LiteralPath (Join-Path $InstallDir 'FORGE.exe') -PathType Leaf)) {
    throw "Refusing to install standalone CLI into '$InstallDir' because FORGE Desktop is installed there. Use -InstallDir `"$env:LOCALAPPDATA\Programs\FORGE-CLI`"."
}
$arch = Get-WindowsArch
if ($arch -ne 'x64') {
    throw "Unsupported Windows architecture '$arch'. Standalone FORGE CLI currently ships win-x64 (ARM64 investigation pending)."
}
$assetName = 'forge-windows-x64.zip'

# --- Acquire & verify archive ---
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ("forge-cli-install-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

try {
    $archivePath = ''
    $expectedHash = ''
    $displayVersion = $Version

    if (-not [string]::IsNullOrWhiteSpace($LocalArchive)) {
        if (-not (Test-Path -LiteralPath $LocalArchive -PathType Leaf)) {
            throw "Local archive not found: $LocalArchive"
        }
        if ([string]::IsNullOrWhiteSpace($LocalChecksum) -or $LocalChecksum -notmatch '^[a-fA-F0-9]{64}$') {
            throw 'Refusing unverified local install: -LocalChecksum must be a 64-character SHA-256 hex digest.'
        }
        $archivePath = [IO.Path]::GetFullPath($LocalArchive)
        $expectedHash = $LocalChecksum.ToLowerInvariant()
        if ([string]::IsNullOrWhiteSpace($displayVersion)) { $displayVersion = 'local' }
        Write-ForgeStep 'LOCAL' "Using archive $archivePath"
    } else {
        Write-ForgeStep 'FORGE' "Resolving $Channel release from $Repo..."
        $release = Resolve-TargetRelease -RequestedVersion $Version -SelectedChannel $Channel
        $displayVersion = [string]$release.tag_name
        $asset = $release.assets | Where-Object { $_.name -eq $assetName } | Select-Object -First 1
        $sumsAsset = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
        if ($null -eq $asset) {
            throw "Release $displayVersion does not contain '$assetName'. Check $ReleasesUrl"
        }
        if ($null -eq $sumsAsset) {
            throw "Release $displayVersion is missing SHA256SUMS.txt. Refusing unverified installation."
        }
        $sumsPath = Join-Path $tempRoot 'SHA256SUMS.txt'
        $archivePath = Join-Path $tempRoot $assetName
        Write-ForgeStep 'DOWNLOAD' "Fetching SHA256SUMS.txt for $displayVersion..."
        Invoke-WebRequest -Uri $sumsAsset.browser_download_url -OutFile $sumsPath -UseBasicParsing -Headers @{ 'User-Agent' = 'forge-cli-installer' }
        $expectedHash = Get-ExpectedSha256 -SumsPath $sumsPath -AssetName $assetName
        if ([string]::IsNullOrWhiteSpace($expectedHash)) {
            throw "SHA256SUMS.txt does not list '$assetName'. Refusing unverified installation."
        }
        Write-ForgeStep 'DOWNLOAD' "Downloading $assetName ($displayVersion)..."
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $archivePath -UseBasicParsing -Headers @{ 'User-Agent' = 'forge-cli-installer' }
    }

    Write-ForgeStep 'VERIFY' 'Checking SHA-256 integrity...'
    $actualHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
        throw "SHA-256 mismatch for $assetName! Expected $expectedHash, got $actualHash. Aborting without extracting."
    }
    Write-ForgeStep 'VERIFY' "SHA-256 OK ($($actualHash.Substring(0, 12))...)"

    Assert-SafeArchivePaths -ZipPath $archivePath

    $extractDir = Join-Path $tempRoot 'extract'
    Write-ForgeStep 'INSTALL' 'Extracting verified archive...'
    Expand-Archive -LiteralPath $archivePath -DestinationPath $extractDir -Force

    $stagedRoot = if (Test-Path -LiteralPath (Join-Path $extractDir 'forge\metadata.json') -PathType Leaf) {
        Join-Path $extractDir 'forge'
    } else {
        $extractDir
    }
    if (-not (Test-VerifiedInstallRoot $stagedRoot)) {
        throw 'Extracted archive does not contain a valid FORGE CLI layout (missing metadata.json or bin\).'
    }
    $stagedExe = Join-Path $stagedRoot 'bin\forge.exe'
    if (-not (Test-Path -LiteralPath $stagedExe -PathType Leaf)) {
        throw 'Extracted archive is missing bin\forge.exe.'
    }

    # Atomic swap with rollback
    $parentDir = Split-Path -Path $InstallDir -Parent
    if (-not (Test-Path -LiteralPath $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }
    $pendingDir = Join-Path $parentDir (".forge-staging-" + [Guid]::NewGuid().ToString('N'))
    $backupDir = Join-Path $parentDir (".forge-backup-" + [Guid]::NewGuid().ToString('N'))
    Move-Item -LiteralPath $stagedRoot -Destination $pendingDir -Force
    $hadExisting = Test-Path -LiteralPath $InstallDir
    try {
        if ($hadExisting) {
            Move-Item -LiteralPath $InstallDir -Destination $backupDir -Force
        }
        Move-Item -LiteralPath $pendingDir -Destination $InstallDir -Force
        if ($hadExisting -and (Test-Path -LiteralPath $backupDir)) {
            Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    } catch {
        if ($hadExisting -and (Test-Path -LiteralPath $backupDir) -and -not (Test-Path -LiteralPath $InstallDir)) {
            Move-Item -LiteralPath $backupDir -Destination $InstallDir -Force
        }
        throw
    } finally {
        if (Test-Path -LiteralPath $pendingDir) {
            Remove-Item -LiteralPath $pendingDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    if (-not $NoPath) {
        Update-UserPath -TargetBinDir $BinDir -Mode add
    } else {
        Write-ForgeStep 'PATH' "Skipped PATH modification (-NoPath). Binary location: $BinDir"
    }

    $installedExe = Join-Path $BinDir 'forge.exe'
    $reportedVersion = (& $installedExe --version 2>&1 | Select-Object -First 1)
    if ($LASTEXITCODE -ne 0) {
        throw "Installed executable failed verification check (exit $LASTEXITCODE): $reportedVersion"
    }

    Write-ForgeStep 'OK' "FORGE CLI $reportedVersion installed to $InstallDir"
    if (-not $NoPath) {
        Write-ForgeStep 'NEXT' 'Open a new terminal if "forge" is not yet recognized, then run: forge'
    } else {
        Write-ForgeStep 'NEXT' "Run: `"$installedExe`""
    }
} finally {
    if (Test-Path -LiteralPath $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
