# scripts/dev.ps1
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$PythonExe = Join-Path $BackendDir ".venv\Scripts\python.exe"

if (-not (Test-Path $PythonExe)) {
    Write-Host "Creating Python virtual environment..." -ForegroundColor Cyan
    Push-Location $BackendDir
    try {
        uv venv .venv
        if ($LASTEXITCODE -ne 0) { throw "uv venv .venv failed with exit code $LASTEXITCODE" }
        uv pip install --python $PythonExe -e ".[dev]"
        if ($LASTEXITCODE -ne 0) { throw "uv pip install failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
}

if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
    Write-Host "Installing frontend packages..." -ForegroundColor Cyan
    Push-Location $FrontendDir
    try {
        npm install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
}

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Green
$BackendJob = Start-Process -FilePath $PythonExe `
    -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000", "--reload" `
    -WorkingDirectory $BackendDir -NoNewWindow -PassThru

Write-Host "Starting Vite frontend on http://localhost:5173 ..." -ForegroundColor Green
Push-Location $FrontendDir
try {
    npm run dev
} finally {
    Pop-Location
    if ($BackendJob -and -not $BackendJob.HasExited) {
        $PrevErrorAction = $ErrorActionPreference
        $ErrorActionPreference = "SilentlyContinue"
        try {
            & taskkill /PID $BackendJob.Id /T /F 2>$null | Out-Null
        } finally {
            $ErrorActionPreference = $PrevErrorAction
        }
    }
}
