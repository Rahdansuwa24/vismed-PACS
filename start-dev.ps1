param(
    [switch]$SkipGateway,
    [switch]$SkipForwarder
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot

$services = @(
    @{
        Title = "Backend"
        Dir   = Join-Path $Root "apps\backend-vismed"
        Cmd   = "npm start"
    },
    @{
        Title = "Frontend"
        Dir   = Join-Path $Root "apps\frontend"
        Cmd   = "npm run dev"
    },
    @{
        Title = "AI-Vision"
        Dir   = Join-Path $Root "apps\ai-vision-service"
        Cmd   = "& '.\.venv\Scripts\python.exe' -m uvicorn app_inference:app --host 127.0.0.1 --port 5000"
    }
)

if (-not $SkipForwarder) {
    $services += @{
        Title = "Forwarder"
        Dir   = Join-Path $Root "apps\forwarder"
        Cmd   = ".\run_forwarder.bat"
    }
}

if (-not $SkipGateway) {
    $gatewayDir = Join-Path $Root "apps\dicom-gateway"
    $gatewayCmd = if (Test-Path (Join-Path $gatewayDir "node_modules")) {
        "npm start"
    } else {
        'cmd /c "npm install && npm start"'
    }
    $services += @{
        Title = "DICOM-Gateway"
        Dir   = $gatewayDir
        Cmd   = $gatewayCmd
    }
}

foreach ($svc in $services) {
    if (-not (Test-Path $svc.Dir)) {
        throw "Direktori service tidak ditemukan: $($svc.Dir)"
    }
}

$wt = Get-Command wt.exe -ErrorAction SilentlyContinue

if ($wt) {
    $wtArgs = @()
    for ($i = 0; $i -lt $services.Count; $i++) {
        $svc = $services[$i]
        if ($i -gt 0) {
            $wtArgs += ";"
        }
        $wtArgs += @(
            "new-tab",
            "--title", $svc.Title,
            "-d", $svc.Dir,
            "powershell", "-NoExit", "-Command", $svc.Cmd
        )
    }
    Start-Process -FilePath $wt.Source -ArgumentList $wtArgs
    Write-Host "Menjalankan $($services.Count) service di Windows Terminal..." -ForegroundColor Green
} else {
    foreach ($svc in $services) {
        Start-Process powershell -WorkingDirectory $svc.Dir -ArgumentList "-NoExit", "-Command", $svc.Cmd
    }
    Write-Host "Menjalankan $($services.Count) service di jendela PowerShell terpisah..." -ForegroundColor Green
}

Write-Host ""
Write-Host "Endpoint lokal:" -ForegroundColor Cyan
Write-Host "  Frontend       : http://localhost:5173/ecg-forwarder"
Write-Host "  Backend        : http://localhost:3000"
Write-Host "  AI Vision      : http://localhost:5000/health"
if (-not $SkipGateway) {
    Write-Host "  DICOM Gateway  : http://localhost:4000"
}
if (-not $SkipForwarder) {
    Write-Host "  ECG Forwarder  : FTP port 21 (jalankan terminal sebagai Administrator jika port 21 diblokir)"
}
