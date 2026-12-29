# Saca el arranque automatico y apaga el servidor. No borra datos.
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host 'Abri PowerShell como administrador y volve a correrlo.' -ForegroundColor Yellow; exit 1 }
Stop-ScheduledTask -TaskName 'ALAS Fleet'
Unregister-ScheduledTask -TaskName 'ALAS Fleet' -Confirm:$false
Write-Host 'Listo.' -ForegroundColor Green
