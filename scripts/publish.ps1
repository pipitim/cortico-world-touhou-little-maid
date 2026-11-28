# 发布到 npm 并给出「市场同步」入口。
#
# 用法（在任意 PowerShell 里）：
#   npm login            # 只需要一次，浏览器授权
#   .\scripts\publish.ps1
#
# 需要 2FA 一次性验证码时，npm 会在这一步问你要；本脚本不保存任何凭据。
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

# 用 npm 官方源发布；本机默认源可能是淘宝镜像（只读，发不了，市场也只扫 npmjs）。
$REG = 'https://registry.npmjs.org'

$pkg = Get-Content package.json -Raw -Encoding UTF8 | ConvertFrom-Json
$name = $pkg.name
$version = $pkg.version

Write-Host "== npm 账号（$REG）" -ForegroundColor Cyan
$who = npm whoami --registry=$REG
Write-Host "   已登录: $who"

Write-Host "== 重新生成 describe.json" -ForegroundColor Cyan
node scripts/describe.mjs

Write-Host "== 测试" -ForegroundColor Cyan
node test/e2e.test.mjs

Write-Host "== 用 Coopanion 自己的解析器校验 manifest" -ForegroundColor Cyan
node --experimental-transform-types scripts/check-manifest.mjs

Write-Host "== 发布 $name@$version" -ForegroundColor Cyan
npm publish --access public --registry=$REG

Write-Host ""
Write-Host "已发布 $name@$version" -ForegroundColor Green
Write-Host "市场同步(打开后标题粘贴 [sync] $name, 正文留空即可):" -ForegroundColor Yellow
Write-Host "  https://github.com/Pal-AI-Lab/cortico-extensions/issues/new"
Write-Host "或者等最多 30 分钟的定时扫描。"
