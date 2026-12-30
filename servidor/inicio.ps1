# Deja el servidor de ALAS Fleet arrancando solo al iniciar sesion. No necesita administrador.
# Es un acceso directo en la carpeta Inicio de este usuario. Para sacarlo: inicio.ps1 -Quitar (el servidor en marcha sigue hasta cerrar sesion).
param([switch]$Quitar)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot; $api = Join-Path $root 'services\api'
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'ALAS Fleet - servidor.lnk'
function Stop-Here($text) { Write-Host $text -ForegroundColor Yellow; exit 1 }
if ($Quitar) { if (Test-Path $link) { Remove-Item $link; Write-Host 'Listo: ya no arranca solo.' } else { Write-Host 'No estaba puesto.' }; exit 0 }
$node = (Get-Command node -ErrorAction SilentlyContinue).Source; if (-not $node) { Stop-Here 'Falta Node.js 24.' }
if (-not (Test-Path (Join-Path $api '.env'))) { Stop-Here 'Falta services\api\.env. Ver docs\SERVIDOR.md.' }
if (-not (Test-Path (Join-Path $root 'apps\web\dist\index.html'))) { Stop-Here 'Falta armar el panel: npm run build:web' }
if (Get-ScheduledTask -TaskName 'ALAS Fleet' -ErrorAction SilentlyContinue) { Stop-Here 'Ya arranca con Windows (instalar.ps1). No hace falta esto.' }
$port = 4100; foreach ($l in Get-Content (Join-Path $api '.env')) { if ($l -match '^PORT=(\d+)') { $port = [int]$Matches[1] } }

# conhost --headless: sin ventana que alguien pueda cerrar sin querer.
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$s.TargetPath = Join-Path $env:SystemRoot 'System32\conhost.exe'; $s.Arguments = "--headless `"$node`" src/keep.ts"
$s.WorkingDirectory = $api; $s.Description = 'Servidor de ALAS Fleet'; $s.Save()
Write-Host "Puesto en Inicio: $link"

if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { Write-Host "El puerto $port ya esta en uso: arranca la proxima vez que inicies sesion."; exit 0 }
# Lo abre el Explorador, como al iniciar sesion: no queda atado a esta ventana.
& (Join-Path $env:SystemRoot 'explorer.exe') $link
for ($i = 0; $i -lt 30; $i++) {
  try { if ((Invoke-WebRequest "http://127.0.0.1:$port/alive" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) { Write-Host "Listo: http://localhost:$port" -ForegroundColor Green; exit 0 } } catch { }
  Start-Sleep -Seconds 2
}
Stop-Here 'Quedo puesto, pero todavia no contesta. Mira services\api\.data\servidor.'
