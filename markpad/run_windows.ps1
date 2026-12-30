# Runs the current sources without building an installer. Files to open may follow. Keep this file ASCII.
$ErrorActionPreference = 'Stop'
function Invoke-Step([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Failed ($LASTEXITCODE): $Command" }
}
# also after an update that brought other packages
function Test-Packages {
    $done = Get-Item node_modules\.package-lock.json -Force -ErrorAction SilentlyContinue
    $done -and $done.LastWriteTime -gt (Get-Item package-lock.json).LastWriteTime
}
$files = @($args | ForEach-Object { (Resolve-Path -LiteralPath $_).Path })
Push-Location $PSScriptRoot
try {
    Set-Location web
    if (-not (Test-Packages)) { Invoke-Step { npm.cmd ci --ignore-scripts --legacy-peer-deps } }
    Invoke-Step { node build.mjs }
    Set-Location ..\desktop
    if (-not (Test-Packages)) { Invoke-Step { npm.cmd ci } }
    & node node_modules\electron\cli.js . @files
} finally {
    Pop-Location
}
