# OA 审批助手 Windows 安装脚本。
# 在程序文件夹里打开 PowerShell，运行：powershell -ExecutionPolicy Bypass -File launchers\windows\install.ps1
# 只做四件事：检查 Node、安装依赖、检查浏览器、生成配置。每一步都会打印结果。
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..\..')
$AppDir = (Get-Location).Path
Write-Host "程序文件夹：$AppDir"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "✗ 没有找到 Node.js。请先到 https://nodejs.org 下载 LTS 版安装包（.msi），装好后重新打开 PowerShell 再运行本脚本。"
  exit 1
}
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 20) { Write-Host "✗ Node.js 版本是 $(node -v)，需要 20 或更高。"; exit 1 }
Write-Host "✓ Node.js $(node -v)"

if ($AppDir.Length -gt 60) {
  Write-Host "提示：程序路径较长。定时功能要求路径短一些，建议把文件夹放到 C:\oa-approve。"
}

Write-Host "安装依赖（Playwright），需要一两分钟……"
npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { Write-Host "✗ npm install 失败，请把上面的报错发给 ChatGPT。"; exit 1 }
Write-Host "✓ 依赖安装完成"

$edge = Test-Path "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$chrome = (Test-Path "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") -or (Test-Path "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe")
if (-not ($edge -or $chrome)) {
  Write-Host "没有找到 Edge 或 Chrome，改为下载 Playwright 自带的浏览器……"
  npx playwright install chromium
}

$cfg = Join-Path $env:USERPROFILE '.oa-approve\config.json'
if (-not (Test-Path $cfg)) {
  $url = Read-Host "请输入 OA 登录页地址（浏览器地址栏里的那个）"
  $user = Read-Host "请输入你的 OA 账号（可留空）"
  node bin\oa-approve.js init --url "$url" --user "$user"
} else {
  Write-Host "✓ 已有配置文件：$cfg"
}

Write-Host ""
Write-Host "安装完成。下一步：双击 launchers\windows\1-登录.cmd，在弹出的窗口里登录 OA。"
