# Firma la app Android con la clave de ALAS. La primera vez crea la clave.
#   firmar.ps1 [-Apk archivo.apk]
# Sin la clave y su contrasena no se puede actualizar la app: hay que desinstalarla, y eso borra lo que no se envio.
param([string]$Apk = 'C:\alas-build\apps\mobile\android\app\build\outputs\apk\release\app-release.apk')
$ErrorActionPreference = 'Stop'
$base = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$folder = Join-Path $base 'clave-app'; $key = Join-Path $folder 'alas-fleet.p12'
$java = 'C:\android-alas\jdk\bin'; $tools = Get-ChildItem 'C:\android-alas\sdk\build-tools' -Directory | Sort-Object { [version]$_.Name } | Select-Object -Last 1
$signer = Join-Path $tools.FullName 'lib\apksigner.jar'; $aapt = Join-Path $tools.FullName 'aapt2.exe'
function Stop-Here($text) { Write-Host $text -ForegroundColor Yellow; [void](Read-Host 'Enter para cerrar'); exit 1 }
function Read-Secret($text) { $s = Read-Host $text -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) } }
if (-not (Test-Path $Apk)) { Stop-Here "No encuentro la app: $Apk" }

# La contrasena pasa por el entorno de este proceso: no queda escrita ni se ve en la lista de programas.
try {
  if (Test-Path $key) { $env:ALAS_CLAVE = Read-Secret 'Contrasena de la clave de ALAS' }
  else {
    Write-Host 'Primera vez: se crea la clave de la app. Guarda la contrasena: no se puede recuperar.' -ForegroundColor Cyan
    while ($true) {
      $env:ALAS_CLAVE = Read-Secret 'Contrasena nueva (12 o mas, letras y numeros)'
      if ($env:ALAS_CLAVE -notmatch '^[\x21-\x7E]{12,}$') { Write-Host "Tiene $("$env:ALAS_CLAVE".Length). Van 12 o mas, sin espacios ni acentos. Proba de nuevo." -ForegroundColor Yellow; continue }
      if ((Read-Secret 'Repetila') -ceq $env:ALAS_CLAVE) { break }
      Write-Host 'No coinciden. Proba de nuevo.' -ForegroundColor Yellow
    }
    New-Item -ItemType Directory -Force $folder | Out-Null
    & "$java\keytool.exe" -genkeypair -storetype PKCS12 -keystore $key -alias alas -keyalg RSA -keysize 4096 -validity 10950 -dname 'CN=ALAS Fleet, O=ALAS, C=PY' '-storepass:env' ALAS_CLAVE
    if ($LASTEXITCODE -or -not (Test-Path $key)) { Stop-Here 'No se pudo crear la clave.' }
  }
  $ErrorActionPreference = 'Continue'
  $version = [regex]::Match((& $aapt dump badging $Apk | Select-Object -First 1), "versionName='([^']+)'").Groups[1].Value
  $out = Join-Path $base "ALAS-Fleet-$version.apk"
  & "$java\java.exe" -jar $signer sign --ks $key --ks-key-alias alas --ks-pass env:ALAS_CLAVE --v4-signing-enabled false --out $out $Apk
  if ($LASTEXITCODE) { Stop-Here 'No se pudo firmar. Revisa la contrasena.' }
  & "$java\java.exe" -jar $signer verify $out
  if ($LASTEXITCODE) { Stop-Here 'La firma no quedo bien.' }
} finally { Remove-Item Env:\ALAS_CLAVE -ErrorAction SilentlyContinue }
Write-Host "Listo: $out" -ForegroundColor Green
Write-Host "Copia la carpeta $folder a un lugar seguro, aparte de esta PC."
Write-Host 'Para publicarla: Ajustes, App, Subir version.'
[void](Read-Host 'Enter para cerrar')
