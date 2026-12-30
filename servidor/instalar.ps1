# Deja el servidor de ALAS Fleet andando solo: arranca con Windows, sin que nadie inicie sesion.
# Se corre una vez, en una ventana de PowerShell abierta como administrador.
# Si quien instala entra con otra cuenta: instalar.ps1 -Cuenta DOMINIO\usuario (la que va a correr el servidor).
param([string]$Cuenta)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot; $api = Join-Path $root 'services\api'
function Stop-Here($text) { Write-Host $text -ForegroundColor Yellow; exit 1 }
$me = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]$me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-Here 'Abri PowerShell como administrador y volve a correrlo.' }
$node = (Get-Command node -ErrorAction SilentlyContinue).Source; if (-not $node) { Stop-Here 'Falta Node.js 24.' }
if (-not (Test-Path (Join-Path $api '.env'))) { Stop-Here 'Falta services\api\.env. Ver docs\SERVIDOR.md.' }

# Solo mira la base: no cambia nada.
Write-Host 'Revisando la base de datos...'
Push-Location $api
try { if (Select-String -Path '.env' -Pattern '^DB_HOME=.+' -Quiet) { & $node 'src/base.ts' 'prender' }; & $node '--env-file=.env' 'src/check-db.ts'; $ok = $LASTEXITCODE -eq 0 } finally { Pop-Location }
if (-not $ok) { Stop-Here 'La base no conecta todavia. No se instalo nada.' }
if (-not (Test-Path (Join-Path $root 'apps\web\dist\index.html'))) { Stop-Here 'Falta armar el panel: npm run build:web' }
$port = 4100; foreach ($l in Get-Content (Join-Path $api '.env')) { if ($l -match '^PORT=(\d+)') { $port = [int]$Matches[1] } }
$name = 'ALAS Fleet'; $old = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if ($old) { Stop-ScheduledTask -TaskName $name; Start-Sleep -Seconds 5 }
if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { Stop-Here "El puerto $port esta ocupado. No se instalo nada." }

$action = New-ScheduledTaskAction -Execute $node -Argument 'src/keep.ts' -WorkingDirectory $api
$principal = New-ScheduledTaskPrincipal -UserId $(if ($Cuenta) { $Cuenta } else { $me.Name }) -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -Priority 4
Register-ScheduledTask -TaskName $name -Description 'Servidor de ALAS Fleet' -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $name
for ($i = 0; $i -lt 30; $i++) {
  try { if ((Invoke-WebRequest "http://127.0.0.1:$port/alive" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) { Write-Host "Listo: http://localhost:$port" -ForegroundColor Green; exit 0 } } catch { }
  Start-Sleep -Seconds 2
}
Stop-Here "Quedo instalado, pero todavia no contesta. Mira services\api\.data\servidor."
