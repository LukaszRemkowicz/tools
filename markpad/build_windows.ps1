# Builds desktop\dist\Markpad-VERSION-windows-x64.exe, unsigned. Run on Windows. `.\build_windows.ps1 0.2.0` sets that version first.
# Windows PowerShell 5.1; keep this file ASCII.
param([string]$Version)
$ErrorActionPreference = 'Stop'

# a failing program does not stop a script by itself
function Invoke-Step([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Failed ($LASTEXITCODE): $Command" }
}

Push-Location $PSScriptRoot
try {
    if ($Version) {
        Set-Location web
        Invoke-Step { npm.cmd version $Version --no-git-tag-version --allow-same-version }
        Set-Location ..
    }
    $Version = (Get-Content -Raw web\package.json | ConvertFrom-Json).version   # single source: package.json

    Set-Location web
    if (-not (Test-Path node_modules)) { Invoke-Step { npm.cmd ci --ignore-scripts --legacy-peer-deps } }
    Invoke-Step { node build.mjs }

    Set-Location ..\desktop
    if (-not (Test-Path node_modules)) { Invoke-Step { npm.cmd ci } }
    Invoke-Step { node --test }
    if (Test-Path dist) { Remove-Item -Recurse -Force dist }
    # quoted: PowerShell would split the argument at the dot
    Invoke-Step { npx.cmd --no-install electron-builder --win --x64 --publish never "-c.extraMetadata.version=$Version" }

    $installer = Join-Path (Get-Location) "dist\Markpad-$Version-windows-x64.exe"
    if (-not (Test-Path $installer)) { throw "Missing: $installer" }
    Write-Host "Gotowe: $installer"
} finally {
    Pop-Location
}
