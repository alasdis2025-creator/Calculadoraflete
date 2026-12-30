# Sube los cambios de esta carpeta a GitHub (rama main). Lo usa el boton "Subir" del panel.
#   subir.ps1 [-Raiz carpeta] [-Repo direccion]
# Salida: 0 subido, 2 hay algo secreto, 3 GitHub tiene cambios que faltan aca, 4 no se pudo conectar, 5 otra cosa.
param([string]$Raiz = (Split-Path -Parent $PSScriptRoot), [string]$Repo)
$ErrorActionPreference = 'Continue'; [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; $env:GIT_TERMINAL_PROMPT = '0'
if (-not $Repo) { $line = Get-Content (Join-Path $Raiz 'services\api\.env') | Where-Object { $_ -match '^GIT_REPO=(.+)$' } | Select-Object -First 1; $Repo = ($line -replace '^GIT_REPO=', '').Trim() }
# Sin limpieza automatica: si otro programa tiene un archivo abierto, git pregunta algo en una ventana que nadie ve y queda trabado.
function Invoke-Git { & git -C $Raiz -c core.quotepath=off -c gc.auto=0 -c maintenance.auto=false @args }
if (-not $Repo -or (Invoke-Git symbolic-ref --short HEAD) -ne 'main') { exit 5 }

# Nada secreto: ni por el nombre del archivo ni por lo que dice adentro.
$names = '(^|/)\.env(\.(?!example$)[^/]*)?$|\.(p12|pfx|jks|keystore|pem|key|apk|aab|csv|sql\.gz|dump)$'
$inside = 'BEGIN [A-Z ]*PRIVATE KEY|sb_secret_\w{10}|gh[pousr]_\w{30}|github_pat_\w{20}|AKIA[0-9A-Z]{16}|eyJ[\w-]{20,}\.eyJ[\w-]{20,}\.|postgres(ql)?://[^:\s]+:[^@\s\[<{$]{6,}@[\w.-]+\.(com|co|net)'
foreach ($f in @(Invoke-Git ls-files -o -m --exclude-standard)) {
  $path = Join-Path $Raiz $f
  if (-not (Test-Path -LiteralPath $path)) { continue }
  if ($f -match $names) { Write-Output "SECRETO: $f"; exit 2 }
  if ((Get-Item -LiteralPath $path).Length -lt 3MB -and (Select-String -LiteralPath $path -Pattern $inside -Quiet)) { Write-Output "SECRETO: $f"; exit 2 }
}

$remote = Invoke-Git ls-remote $Repo refs/heads/main
if ($LASTEXITCODE) { exit 4 }
if ($remote) {
  $sha = ([string]$remote).Split("`t")[0]
  Invoke-Git merge-base --is-ancestor $sha HEAD
  if ($LASTEXITCODE) { exit 3 }
}
if (Invoke-Git status --porcelain) {
  Invoke-Git add -A; if ($LASTEXITCODE) { exit 5 }
  Invoke-Git commit -q -m "Cambios del $(Get-Date -Format 'dd/MM/yyyy HH:mm')"; if ($LASTEXITCODE) { exit 5 }
}
Invoke-Git push $Repo main:main
if ($LASTEXITCODE) { exit 4 }
exit 0
