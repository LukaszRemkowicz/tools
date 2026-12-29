# Runs the current sources without building an installer. Files to open may follow. Keep this file ASCII.
$ErrorActionPreference = 'Stop'
function Invoke-Step([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Failed ($LASTEXITCODE): $Command" }
}
$files = @($args | ForEach-Object { (Resolve-Path $_).Path })
Push-Location $PSScriptRoot
try {
    Set-Location web
    if (-not (Test-Path node_modules)) { Invoke-Step { npm.cmd ci --ignore-scripts --legacy-peer-deps } }
    Invoke-Step { node build.mjs }
    Set-Location ..\desktop
    if (-not (Test-Path node_modules)) { Invoke-Step { npm.cmd ci } }
    & node node_modules\electron\cli.js . @files
} finally {
    Pop-Location
}
