$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "正在打包 RelayBench.exe ..." -ForegroundColor Cyan

pyinstaller `
  --noconfirm `
  --clean `
  --windowed `
  --onefile `
  --name "RelayBench" `
  --icon "assets\icon.ico" `
  --add-data "ui;ui" `
  --collect-all webview `
  --collect-all pythonnet `
  --collect-all clr_loader `
  app.py

if ($LASTEXITCODE -ne 0) {
    Write-Error "PyInstaller 打包失败！"
    exit $LASTEXITCODE
}

Write-Host "打包成功：$PSScriptRoot\dist\RelayBench.exe" -ForegroundColor Green
