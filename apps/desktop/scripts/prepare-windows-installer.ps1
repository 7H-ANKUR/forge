<# Compile the x86 DWM helper and raster assets embedded in the NSIS installer. #>
[CmdletBinding()]
param([string]$OutputDirectory, [switch]$TestProgress, [switch]$CompileProgressOnly)
$ErrorActionPreference = 'Stop'
$installerRoot = Join-Path $PSScriptRoot '../installer'
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $PSScriptRoot '../.desktop-build/targets/win-x64/installer-ui' }
$output = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force $output | Out-Null
$source = Join-Path $installerRoot 'window-frame.cpp'
$library = Join-Path $output 'window-frame.dll'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
if (-not (Test-Path -LiteralPath $vswhere)) { throw 'Windows installer preparation requires Visual Studio C++ Build Tools and a Windows SDK.' }
$visualStudio = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $visualStudio) { throw 'Visual Studio C++ Build Tools are missing.' }
$vcvars = Join-Path $visualStudio 'VC/Auxiliary/Build/vcvars32.bat'
$compileScript = Join-Path $output 'compile-frame.cmd'
$compileLines = @('@echo off', ('call "{0}" >nul' -f $vcvars), 'if errorlevel 1 exit /b %errorlevel%', ('cl /nologo /LD /MT /O1 /W4 /WX /EHsc "{0}" /Fo"{1}" /link /OUT:"{2}" /IMPLIB:"{3}" user32.lib gdi32.lib comdlg32.lib comctl32.lib dwmapi.lib gdiplus.lib ole32.lib shell32.lib uuid.lib advapi32.lib' -f $source, (Join-Path $output 'window-frame.obj'), $library, (Join-Path $output 'window-frame.lib')))
[IO.File]::WriteAllLines($compileScript, $compileLines, [Text.Encoding]::Default)
& $env:ComSpec /d /c $compileScript
if ($LASTEXITCODE -ne 0) { throw 'Native installer helper compilation failed.' }
if ($TestProgress -or $CompileProgressOnly) {
    $cleanupSource = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../tests/windows-uninstall-data.cpp'))
    # UAC installer detection demands elevation from unmanifested executables named after installation.
    $cleanupExecutable = Join-Path $output 'data-cleanup-test.exe'
    $cleanupScript = Join-Path $output 'compile-data-cleanup-test.cmd'
    [IO.File]::WriteAllLines($cleanupScript, @('@echo off', ('call "{0}" >nul' -f $vcvars), 'if errorlevel 1 exit /b %errorlevel%', ('cl /nologo /MT /W4 /WX /EHsc "{0}" /Fo"{1}" /Fe"{2}" /link "{3}" shell32.lib ole32.lib uuid.lib advapi32.lib' -f $cleanupSource, (Join-Path $output 'data-cleanup-test.obj'), $cleanupExecutable, (Join-Path $output 'window-frame.lib'))), [Text.Encoding]::Default)
    & $env:ComSpec /d /c $cleanupScript
    if ($LASTEXITCODE -ne 0) { throw 'Uninstall data test compilation failed.' }
    if ($TestProgress) {
        & $cleanupExecutable (Join-Path $output ('cleanup-' + [Guid]::NewGuid().ToString('N')))
        if ($LASTEXITCODE -ne 0) { throw 'Uninstall data regression failed.' }
    }
    $testSource = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../tests/windows-installer-progress.cpp'))
    $testExecutable = Join-Path $output 'progress-test.exe'
    $testScript = Join-Path $output 'compile-progress-test.cmd'
    [IO.File]::WriteAllLines($testScript, @('@echo off', ('call "{0}" >nul' -f $vcvars), 'if errorlevel 1 exit /b %errorlevel%', ('cl /nologo /MT /W4 /WX /EHsc "{0}" /Fo"{1}" /Fe"{2}"' -f $testSource, (Join-Path $output 'progress-test.obj'), $testExecutable)), [Text.Encoding]::Default)
    & $env:ComSpec /d /c $testScript
    if ($LASTEXITCODE -ne 0) { throw 'Progress test compilation failed.' }
    if ($TestProgress) {
        & $testExecutable
        if ($LASTEXITCODE -ne 0) { throw 'Progress timeline regression failed.' }
    }
    $presentationSource = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../tests/windows-installer-presentation.cpp'))
    $presentationExecutable = Join-Path $output 'presentation-test.exe'
    $presentationScript = Join-Path $output 'compile-presentation-test.cmd'
    [IO.File]::WriteAllLines($presentationScript, @('@echo off', ('call "{0}" >nul' -f $vcvars), 'if errorlevel 1 exit /b %errorlevel%', ('cl /nologo /MT /W4 /WX /EHsc "{0}" /Fo"{1}" /Fe"{2}" /link "{3}" user32.lib' -f $presentationSource, (Join-Path $output 'presentation-test.obj'), $presentationExecutable, (Join-Path $output 'window-frame.lib'))), [Text.Encoding]::Default)
    & $env:ComSpec /d /c $presentationScript
    if ($LASTEXITCODE -ne 0) { throw 'Installer presentation test compilation failed.' }
    if ($TestProgress) {
        & $presentationExecutable
        if ($LASTEXITCODE -ne 0) { throw 'Installer presentation regression failed.' }
    }
    $renderSource = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../tests/windows-installer-render.cpp'))
    $renderExecutable = Join-Path $output 'render-test.exe'
    $renderScript = Join-Path $output 'compile-render-test.cmd'
    [IO.File]::WriteAllLines($renderScript, @('@echo off', ('call "{0}" >nul' -f $vcvars), 'if errorlevel 1 exit /b %errorlevel%', ('cl /nologo /MT /W4 /WX /EHsc "{0}" /Fo"{1}" /Fe"{2}" /link "{3}" user32.lib gdi32.lib' -f $renderSource, (Join-Path $output 'render-test.obj'), $renderExecutable, (Join-Path $output 'window-frame.lib'))), [Text.Encoding]::Default)
    & $env:ComSpec /d /c $renderScript
    if ($LASTEXITCODE -ne 0) { throw 'Installer render test compilation failed.' }
    $reportSource = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../tests/windows-installer-extract-report.cpp'))
    $reportExecutable = Join-Path $output 'extract-report-test.exe'
    $reportScript = Join-Path $output 'compile-extract-report-test.cmd'
    [IO.File]::WriteAllLines($reportScript, @('@echo off', ('call "{0}" >nul' -f $vcvars), 'if errorlevel 1 exit /b %errorlevel%', ('cl /nologo /MT /W4 /WX /EHsc "{0}" /Fo"{1}" /Fe"{2}" /link "{3}" user32.lib shell32.lib' -f $reportSource, (Join-Path $output 'extract-report-test.obj'), $reportExecutable, (Join-Path $output 'window-frame.lib'))), [Text.Encoding]::Default)
    & $env:ComSpec /d /c $reportScript
    if ($LASTEXITCODE -ne 0) { throw 'Extraction report test compilation failed.' }
    if ($TestProgress) {
        & $reportExecutable
        if ($LASTEXITCODE -ne 0) { throw 'Extraction report regression failed.' }
    }
}
Add-Type -AssemblyName System.Drawing
function Add-RadialGlow {
    param(
        [Drawing.Graphics]$Graphics,
        [float]$Cx, [float]$Cy, [float]$Rx, [float]$Ry,
        [int]$Alpha, [int]$R, [int]$G, [int]$B
    )
    $path = [Drawing.Drawing2D.GraphicsPath]::new()
    try {
        $path.AddEllipse($Cx - $Rx, $Cy - $Ry, $Rx * 2, $Ry * 2)
        $brush = [Drawing.Drawing2D.PathGradientBrush]::new($path)
        try {
            $brush.CenterPoint = [Drawing.PointF]::new($Cx, $Cy)
            $brush.CenterColor = [Drawing.Color]::FromArgb($Alpha, $R, $G, $B)
            $brush.SurroundColors = @([Drawing.Color]::FromArgb(0, $R, $G, $B))
            $Graphics.FillPath($brush, $path)
        } finally { $brush.Dispose() }
    } finally { $path.Dispose() }
}
function New-RoundedRectPath {
    param([float]$X, [float]$Y, [float]$W, [float]$H, [float]$Radius)
    $d = $Radius * 2
    $path = [Drawing.Drawing2D.GraphicsPath]::new()
    $path.AddArc($X, $Y, $d, $d, 180, 90)
    $path.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
    $path.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
    $path.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}
$forgeIconPath = Join-Path $PSScriptRoot '../resources/icon-windows.png'
$forgeIcon = [Drawing.Image]::FromFile($forgeIconPath)
try {
    foreach ($asset in @('brand', 'brand-2x', 'brand-dark', 'brand-dark-2x', 'uninstaller-sidebar')) {
        $image = [Drawing.Image]::FromFile((Join-Path $installerRoot "assets/$asset.png"))
        try {
            $w = $image.Width
            $h = $image.Height
            $bitmap = [Drawing.Bitmap]::new($w, $h, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
            try {
                $g = [Drawing.Graphics]::FromImage($bitmap)
                try {
                    $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
                    $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                    $g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::ClearTypeGridFit
                    if ($asset -eq 'brand-dark' -or $asset -eq 'brand-dark-2x') {
                        $scale = [float]$w / 600.0
                        $g.Clear([Drawing.Color]::FromArgb(11, 10, 9))
                        # Keep glow softly bounded inside the strip so edges match #0B0A09 seamlessly on the Welcome page.
                        Add-RadialGlow $g ($w * 0.50) ($h * 0.44) ($w * 0.34) ($h * 0.42) 56 217 119 54
                        $tileSize = 72 * $scale
                        $tileX = ($w - $tileSize) / 2
                        $tileY = 12 * $scale
                        $g.DrawImage($forgeIcon, $tileX, $tileY, $tileSize, $tileSize)
                        $tilePath = New-RoundedRectPath $tileX $tileY $tileSize $tileSize (16 * $scale)
                        try {
                            $tilePen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(64, 244, 242, 238), [Math]::Max(1, $scale))
                            try {
                                $g.DrawPath($tilePen, $tilePath)
                            } finally { $tilePen.Dispose() }
                        } finally { $tilePath.Dispose() }
                        $titleFont = [Drawing.Font]::new('Segoe UI', (26 * $scale), [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
                        $subFont = [Drawing.Font]::new('Segoe UI', (13 * $scale), [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
                        $titleBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(244, 242, 238))
                        $subBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(140, 140, 148))
                        $fmt = [Drawing.StringFormat]::new()
                        $fmt.Alignment = [Drawing.StringAlignment]::Center
                        try {
                            $g.DrawString('FORGE', $titleFont, $titleBrush, [Drawing.PointF]::new($w / 2, 98 * $scale), $fmt)
                            $g.DrawString('Your AI. Your Models. Your Workspace.', $subFont, $subBrush, [Drawing.PointF]::new($w / 2, 138 * $scale), $fmt)
                        } finally { $titleFont.Dispose(); $subFont.Dispose(); $titleBrush.Dispose(); $subBrush.Dispose(); $fmt.Dispose() }
                    } elseif ($asset -eq 'uninstaller-sidebar') {
                        $g.Clear([Drawing.Color]::FromArgb(11, 10, 9))
                        Add-RadialGlow $g ($w * 0.15) ($h * 0.28) ($w * 1.1) ($h * 0.42) 110 217 119 54
                        Add-RadialGlow $g ($w * 0.90) ($h * 0.84) ($w * 1.0) ($h * 0.40) 90 196 94 34
                        $iconSize = 56
                        $g.DrawImage($forgeIcon, ($w - $iconSize) / 2, ($h - $iconSize) / 2 - 20, $iconSize, $iconSize)
                    } else {
                        $g.Clear([Drawing.Color]::FromArgb(255, 255, 255))
                        $g.DrawImage($image, 0, 0, $w, $h)
                    }
                } finally { $g.Dispose() }
                $bitmap.Save((Join-Path $output "$asset.bmp"), [Drawing.Imaging.ImageFormat]::Bmp)
            } finally { $bitmap.Dispose() }
        } finally { $image.Dispose() }
    }
    # Generate seamless full-frame 600x600 and 1200x1200 Stitch progress backdrops (zero horizontal seam).
    foreach ($entry in @(@{ Name = 'brand-dark-full'; Size = 600 }, @{ Name = 'brand-dark-full-2x'; Size = 1200 })) {
        $s = $entry.Size
        $scale = [float]$s / 600.0
        $bitmap = [Drawing.Bitmap]::new($s, $s, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try {
            $g = [Drawing.Graphics]::FromImage($bitmap)
            try {
                $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
                $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::ClearTypeGridFit
                $g.Clear([Drawing.Color]::FromArgb(11, 10, 9))
                Add-RadialGlow $g (12 * $scale) (200 * $scale) (250 * $scale) (260 * $scale) 92 217 119 54
                Add-RadialGlow $g (588 * $scale) (240 * $scale) (240 * $scale) (250 * $scale) 82 204 102 38
                Add-RadialGlow $g (520 * $scale) (540 * $scale) (260 * $scale) (200 * $scale) 64 186 84 28
                Add-RadialGlow $g (48 * $scale) (550 * $scale) (200 * $scale) (180 * $scale) 48 168 76 24
                Add-RadialGlow $g (300 * $scale) (270 * $scale) (180 * $scale) (140 * $scale) 38 217 119 54
                $tileSize = 72 * $scale
                $tileX = ($s - $tileSize) / 2
                $tileY = (174 + 12) * $scale
                $g.DrawImage($forgeIcon, $tileX, $tileY, $tileSize, $tileSize)
                $tilePath = New-RoundedRectPath $tileX $tileY $tileSize $tileSize (16 * $scale)
                try {
                    $tilePen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(64, 244, 242, 238), [Math]::Max(1, $scale))
                    try {
                        $g.DrawPath($tilePen, $tilePath)
                    } finally { $tilePen.Dispose() }
                } finally { $tilePath.Dispose() }
                $titleFont = [Drawing.Font]::new('Segoe UI', (26 * $scale), [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
                $subFont = [Drawing.Font]::new('Segoe UI', (13 * $scale), [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
                $titleBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(244, 242, 238))
                $subBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(140, 140, 148))
                $fmt = [Drawing.StringFormat]::new()
                $fmt.Alignment = [Drawing.StringAlignment]::Center
                try {
                    $g.DrawString('FORGE', $titleFont, $titleBrush, [Drawing.PointF]::new($s / 2, (174 + 98) * $scale), $fmt)
                    $g.DrawString('Your AI. Your Models. Your Workspace.', $subFont, $subBrush, [Drawing.PointF]::new($s / 2, (174 + 138) * $scale), $fmt)
                } finally { $titleFont.Dispose(); $subFont.Dispose(); $titleBrush.Dispose(); $subBrush.Dispose(); $fmt.Dispose() }
            } finally { $g.Dispose() }
            $bitmap.Save((Join-Path $output "$($entry.Name).bmp"), [Drawing.Imaging.ImageFormat]::Bmp)
        } finally { $bitmap.Dispose() }
    }
    # Generate full-frame opaque Stitch Welcome backdrops matching forge_windows_installer/screen.png 1:1.
    foreach ($entry in @(@{ Name = 'welcome-dark'; Size = 600 }, @{ Name = 'welcome-dark-2x'; Size = 1200 })) {
        $s = $entry.Size
        $scale = [float]$s / 600.0
        $bitmap = [Drawing.Bitmap]::new($s, $s, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try {
            $g = [Drawing.Graphics]::FromImage($bitmap)
            try {
                $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
                $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::ClearTypeGridFit
                $g.Clear([Drawing.Color]::FromArgb(11, 10, 9))
                Add-RadialGlow $g (12 * $scale) (175 * $scale) (260 * $scale) (270 * $scale) 96 217 119 54
                Add-RadialGlow $g (588 * $scale) (250 * $scale) (250 * $scale) (260 * $scale) 86 204 102 38
                Add-RadialGlow $g (528 * $scale) (548 * $scale) (270 * $scale) (210 * $scale) 68 186 84 28
                Add-RadialGlow $g (42 * $scale) (555 * $scale) (200 * $scale) (180 * $scale) 46 168 76 24
                Add-RadialGlow $g (300 * $scale) (235 * $scale) (180 * $scale) (140 * $scale) 34 217 119 54

                # Top-left step strip is rendered dynamically by window-frame.cpp so active pill moves cleanly.
                # Centered hero icon tile
                $tileSize = 76 * $scale
                $tileX = ($s - $tileSize) / 2
                $tileY = 148 * $scale
                $g.DrawImage($forgeIcon, $tileX, $tileY, $tileSize, $tileSize)
                $tilePath = New-RoundedRectPath $tileX $tileY $tileSize $tileSize (16 * $scale)
                $tilePen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(52, 244, 242, 238), [Math]::Max(1, $scale))
                try {
                    $g.DrawPath($tilePen, $tilePath)
                } finally { $tilePen.Dispose(); $tilePath.Dispose() }

                # FORGE + v0.3.0-rc.4 pill + tagline
                $titleFont = [Drawing.Font]::new('Segoe UI', (28 * $scale), [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
                $verFont = [Drawing.Font]::new('Consolas', (11 * $scale), [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
                $subFont = [Drawing.Font]::new('Segoe UI', (13 * $scale), [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
                $titleBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(244, 242, 238))
                $subBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(140, 140, 148))
                $verBg = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(30, 30, 33))
                $verBorder = [Drawing.Pen]::new([Drawing.Color]::FromArgb(46, 46, 52), [Math]::Max(1, $scale))
                $cFmt = [Drawing.StringFormat]::new()
                $cFmt.Alignment = [Drawing.StringAlignment]::Center
                $cFmt.LineAlignment = [Drawing.StringAlignment]::Center
                try {
                    $forgeW = $g.MeasureString('FORGE', $titleFont).Width
                    $verW = 84 * $scale
                    $gap = 8 * $scale
                    $totalW = $forgeW + $gap + $verW
                    $startX = ($s - $totalW) / 2
                    $rowY = 240 * $scale
                    $g.DrawString('FORGE', $titleFont, $titleBrush, [Drawing.PointF]::new($startX + $forgeW / 2, $rowY + 18 * $scale), $cFmt)
                    $verRect = [Drawing.RectangleF]::new($startX + $forgeW + $gap, $rowY + 6 * $scale, $verW, 22 * $scale)
                    $verPath = New-RoundedRectPath $verRect.X $verRect.Y $verRect.Width $verRect.Height (5 * $scale)
                    try {
                        $g.FillPath($verBg, $verPath)
                        $g.DrawPath($verBorder, $verPath)
                    } finally { $verPath.Dispose() }
                    $g.DrawString('v0.3.0-rc.4', $verFont, $subBrush, $verRect, $cFmt)
                    $g.DrawString('Your AI. Your Models. Your Workspace.', $subFont, $subBrush, [Drawing.PointF]::new($s / 2, 294 * $scale), $cFmt)
                } finally { $titleFont.Dispose(); $verFont.Dispose(); $subFont.Dispose(); $titleBrush.Dispose(); $subBrush.Dispose(); $verBg.Dispose(); $verBorder.Dispose(); $cFmt.Dispose() }

                # Info card: Per-user Windows installation
                $cardX = 96 * $scale
                $cardY = 332 * $scale
                $cardW = 408 * $scale
                $cardH = 66 * $scale
                $cardPath = New-RoundedRectPath $cardX $cardY $cardW $cardH (12 * $scale)
                $cardBg = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(23, 23, 25))
                $cardBorder = [Drawing.Pen]::new([Drawing.Color]::FromArgb(46, 46, 52), [Math]::Max(1, $scale))
                try {
                    $g.FillPath($cardBg, $cardPath)
                    $g.DrawPath($cardBorder, $cardPath)
                } finally { $cardPath.Dispose(); $cardBg.Dispose(); $cardBorder.Dispose() }
                $cardTitleFont = [Drawing.Font]::new('Segoe UI', (13 * $scale), [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
                $cardSubFont = [Drawing.Font]::new('Consolas', (11.5 * $scale), [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
                $cardTitleBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(244, 242, 238))
                $cardSubBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(140, 140, 148))
                $iconPen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(140, 140, 148), [Math]::Max(1, 1.4 * $scale))
                try {
                    $g.DrawString('Per-user Windows installation', $cardTitleFont, $cardTitleBrush, [Drawing.PointF]::new($cardX + 18 * $scale, $cardY + 14 * $scale))
                    $g.DrawString(('~325 MB ' + [char]0x00B7 + ' Includes shared CLI & Code Graph'), $cardSubFont, $cardSubBrush, [Drawing.PointF]::new($cardX + 18 * $scale, $cardY + 36 * $scale))
                    # Minimal monitor glyph on right of card
                    $mx = $cardX + $cardW - 38 * $scale
                    $my = $cardY + 24 * $scale
                    $g.DrawRectangle($iconPen, $mx, $my, 18 * $scale, 13 * $scale)
                    $g.DrawLine($iconPen, $mx + 9 * $scale, $my + 13 * $scale, $mx + 9 * $scale, $my + 17 * $scale)
                    $g.DrawLine($iconPen, $mx + 4 * $scale, $my + 17 * $scale, $mx + 14 * $scale, $my + 17 * $scale)
                } finally { $cardTitleFont.Dispose(); $cardSubFont.Dispose(); $cardTitleBrush.Dispose(); $cardSubBrush.Dispose(); $iconPen.Dispose() }

                # Footer hairline + metadata
                $footY = 560 * $scale
                $footPen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(38, 38, 43), [Math]::Max(1, $scale))
                $footFont = [Drawing.Font]::new('Consolas', (11 * $scale), [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
                $footBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(140, 140, 148))
                $rFmt = [Drawing.StringFormat]::new()
                $rFmt.Alignment = [Drawing.StringAlignment]::Far
                $rFmt.LineAlignment = [Drawing.StringAlignment]::Center
                $lFmt = [Drawing.StringFormat]::new()
                $lFmt.LineAlignment = [Drawing.StringAlignment]::Center
                try {
                    $g.DrawLine($footPen, 0, $footY, $s, $footY)
                    $g.DrawString(('Windows 10/11 (x64) ' + [char]0x00B7 + ' NSIS Per-User Setup'), $footFont, $footBrush, [Drawing.RectangleF]::new(20 * $scale, $footY, 340 * $scale, 40 * $scale), $lFmt)
                    $g.DrawString(('Open-Source ' + [char]0x00B7 + ' MIT'), $footFont, $footBrush, [Drawing.RectangleF]::new(360 * $scale, $footY, 220 * $scale, 40 * $scale), $rFmt)
                } finally { $footPen.Dispose(); $footFont.Dispose(); $footBrush.Dispose(); $rFmt.Dispose(); $lFmt.Dispose() }
            } finally { $g.Dispose() }
            $bitmap.Save((Join-Path $output "$($entry.Name).bmp"), [Drawing.Imaging.ImageFormat]::Bmp)
        } finally { $bitmap.Dispose() }
    }
} finally { $forgeIcon.Dispose() }
Write-Output "Prepared native installer resources: $output"
