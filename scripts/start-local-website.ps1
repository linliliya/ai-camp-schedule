$ErrorActionPreference = 'Stop'
$websiteRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $websiteRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw '请先安装 Node.js 24 或更新版本。' }
$nodeMajor = node -p 'parseInt(process.versions.node)'
if ($LASTEXITCODE -ne 0 -or [int]$nodeMajor -lt 24) { throw '请先安装 Node.js 24 或更新版本。' }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    Write-Warning '可以查看排期、编辑本机草稿。提交随手记前请安装 GitHub CLI，并执行 gh auth login。'
}
if (-not $env:HTTPS_PROXY) {
    $internetSettings = Get-ItemProperty -LiteralPath 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Internet Settings' -ErrorAction SilentlyContinue
    if ($internetSettings.ProxyEnable -and $internetSettings.ProxyServer -match '^(127\.0\.0\.1|localhost):\d+$') { $env:HTTPS_PROXY = 'http://' + $internetSettings.ProxyServer }
}
$bundle = Get-Item -LiteralPath 'assets/issue-editor.js' -ErrorAction SilentlyContinue
$inputs = @(
    Get-ChildItem -LiteralPath 'web-issue' -Recurse -File -Filter '*.js' -ErrorAction SilentlyContinue
    Get-Item -LiteralPath 'scripts/build-issue-editor.mjs','local-sop/package.json','local-sop/package-lock.json' -ErrorAction SilentlyContinue
)
$needsBuild = -not $bundle -or -not (Test-Path -LiteralPath 'assets/issue-editor.js.LICENSE.txt') -or
    ($inputs | Where-Object { $_.LastWriteTimeUtc -gt $bundle.LastWriteTimeUtc })
if ($needsBuild) {
    if (Test-Path -LiteralPath 'local-sop/node_modules/vite/package.json') {
        node scripts/build-issue-editor.mjs
        if ($LASTEXITCODE -ne 0) { throw '编辑器未能构建，请先运行 npm.cmd --prefix local-sop ci 后重试。' }
    } elseif ($bundle) {
        Write-Warning '正在使用随包提供的编辑器。如需重新构建，请先运行 npm.cmd --prefix local-sop ci。'
    } else {
        throw '缺少随手记编辑器，请先在项目根目录运行 npm.cmd --prefix local-sop ci 后重试。'
    }
}
Write-Host '请保持窗口打开。旧草稿在 8899 时，另开终端运行 node scripts/issue-service.cjs --preview，再用原地址打开。'
node scripts/issue-service.cjs
exit $LASTEXITCODE
