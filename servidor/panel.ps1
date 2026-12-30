# Panel de ALAS Fleet en el Escritorio: dice si todo funciona y lo levanta si se cae.
#   panel.ps1             lo abre
#   panel.ps1 -Instalar   deja el icono en el Escritorio y lo abre al iniciar sesion
#   panel.ps1 -Quitar     saca los dos accesos
param([switch]$Instalar, [switch]$Quitar, [string]$Foto)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot; $api = Join-Path $root 'services\api'
$startup = [Environment]::GetFolderPath('Startup'); $desktop = [Environment]::GetFolderPath('Desktop')
$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'; $shellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$linkServer = Join-Path $startup 'ALAS Fleet - servidor.lnk'; $linkPanel = Join-Path $startup 'ALAS Fleet - panel.lnk'; $linkDesktop = Join-Path $desktop 'ALAS Fleet.lnk'
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
function New-Link($path, $exe, $arguments, $folder, $text) {
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
  $s.TargetPath = $exe; $s.Arguments = $arguments; $s.WorkingDirectory = $folder; $s.Description = $text; $s.IconLocation = (Join-Path $PSScriptRoot 'panel.ico'); $s.Save()
}
$panelArgs = "--headless `"$shellExe`" -NoProfile -STA -ExecutionPolicy Bypass -File `"$PSCommandPath`""
function Set-PanelLink([bool]$on) { if ($on) { New-Link $linkPanel $conhost $panelArgs $PSScriptRoot 'Panel de ALAS Fleet' } elseif (Test-Path $linkPanel) { Remove-Item $linkPanel } }
function Set-ServerLink([bool]$on) { if ($on) { New-Link $linkServer $conhost "--headless `"$node`" src/keep.ts" $api 'Servidor de ALAS Fleet' } elseif (Test-Path $linkServer) { Remove-Item $linkServer } }
if ($Quitar) { Set-PanelLink $false; if (Test-Path $linkDesktop) { Remove-Item $linkDesktop }; Write-Host 'Listo: el panel ya no se abre solo.'; exit 0 }
if ($Instalar) {
  New-Link $linkDesktop $conhost $panelArgs $PSScriptRoot 'Panel de ALAS Fleet'; Set-PanelLink $true
  & (Join-Path $env:SystemRoot 'explorer.exe') $linkDesktop; Write-Host 'Listo: ALAS Fleet quedo en el Escritorio.'; exit 0
}

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Windows.Forms, System.Drawing
# Uno solo: si ya esta abierto, ese pasa adelante.
$first = $false; $mutex = New-Object Threading.Mutex($true, 'Local\alas-fleet-panel', [ref]$first)
$wake = New-Object Threading.EventWaitHandle($false, 'AutoReset', 'Local\alas-fleet-panel-abrir')
if (-not $first -and -not $Foto) { [void]$wake.Set(); exit 0 }

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Title="ALAS Fleet" Width="412" SizeToContent="Height" WindowStyle="None" AllowsTransparency="True" Background="Transparent" ResizeMode="CanMinimize" WindowStartupLocation="CenterScreen" FontFamily="Segoe UI" FontSize="13" Foreground="#0F2A3D" UseLayoutRounding="True" TextOptions.TextFormattingMode="Display">
  <Window.Resources>
    <Style x:Key="Btn" TargetType="Button">
      <Setter Property="Cursor" Value="Hand"/><Setter Property="Height" Value="42"/><Setter Property="FontWeight" Value="SemiBold"/><Setter Property="Foreground" Value="#0D5B83"/><Setter Property="Background" Value="#EEF2FB"/>
      <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="Button"><Border x:Name="b" CornerRadius="13" Background="{TemplateBinding Background}"><ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
        <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Opacity" Value="0.86"/></Trigger><Trigger Property="IsPressed" Value="True"><Setter TargetName="b" Property="Opacity" Value="0.7"/></Trigger><Trigger Property="IsEnabled" Value="False"><Setter TargetName="b" Property="Opacity" Value="0.45"/></Trigger><Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="b" Property="BorderBrush" Value="#17729E"/><Setter TargetName="b" Property="BorderThickness" Value="2"/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
    </Style>
    <Style x:Key="Mini" TargetType="Button" BasedOn="{StaticResource Btn}"><Setter Property="Width" Value="32"/><Setter Property="Height" Value="32"/><Setter Property="Background" Value="#22FFFFFF"/><Setter Property="Foreground" Value="White"/><Setter Property="FontFamily" Value="Segoe MDL2 Assets"/><Setter Property="FontSize" Value="10"/><Setter Property="FontWeight" Value="Normal"/></Style>
    <Style x:Key="Tog" TargetType="CheckBox">
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="CheckBox"><Grid Height="38" Background="Transparent"><ContentPresenter VerticalAlignment="Center"/><Border x:Name="t" Width="40" Height="23" CornerRadius="11.5" Background="#CBD5E3" HorizontalAlignment="Right"><Ellipse x:Name="k" Width="17" Height="17" Fill="White" HorizontalAlignment="Left" Margin="3,0"/></Border></Grid>
        <ControlTemplate.Triggers><Trigger Property="IsChecked" Value="True"><Setter TargetName="t" Property="Background" Value="#17729E"/><Setter TargetName="k" Property="HorizontalAlignment" Value="Right"/></Trigger><Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.5"/></Trigger><Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="t" Property="BorderBrush" Value="#0F2A3D"/><Setter TargetName="t" Property="BorderThickness" Value="2"/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
    </Style>
    <Style x:Key="Head" TargetType="TextBlock"><Setter Property="FontSize" Value="11"/><Setter Property="FontWeight" Value="Bold"/><Setter Property="Foreground" Value="#64748B"/><Setter Property="Margin" Value="0,16,0,4"/></Style>
  </Window.Resources>
  <Border x:Name="Card" Margin="16" CornerRadius="24" Background="#FFFFFF"><Border.Effect><DropShadowEffect BlurRadius="26" ShadowDepth="4" Opacity="0.24" Color="#0B2C48"/></Border.Effect>
    <StackPanel>
      <Border x:Name="Top" CornerRadius="24,24,0,0" Padding="22,16,14,20"><Border.Background><LinearGradientBrush StartPoint="0,0" EndPoint="1,1"><GradientStop x:Name="G1" Color="#0B4A6B"/><GradientStop x:Name="G2" Offset="1" Color="#1B80AE"/></LinearGradientBrush></Border.Background>
        <StackPanel>
          <DockPanel><StackPanel DockPanel.Dock="Right" Orientation="Horizontal"><Button x:Name="Hide" Style="{StaticResource Mini}" Content="&#xE921;" ToolTip="Minimizar" AutomationProperties.Name="Minimizar" Margin="0,0,6,0"/><Button x:Name="Close" Style="{StaticResource Mini}" Content="&#xE8BB;" ToolTip="Dejar al lado del reloj" AutomationProperties.Name="Dejar al lado del reloj"/></StackPanel>
            <TextBlock Foreground="White" FontSize="15" VerticalAlignment="Center"><Run FontWeight="Bold" Text="ALAS"/><Run FontWeight="Light" Text=" Fleet"/></TextBlock></DockPanel>
          <StackPanel Orientation="Horizontal" Margin="0,18,0,0"><Grid Width="22" Height="22" Margin="0,0,12,0"><Ellipse x:Name="Halo" Width="22" Height="22" Fill="#55FFFFFF" RenderTransformOrigin="0.5,0.5"><Ellipse.RenderTransform><ScaleTransform x:Name="HaloS"/></Ellipse.RenderTransform></Ellipse><Ellipse x:Name="Light" Width="12" Height="12" Fill="#FBBF24"/></Grid><TextBlock x:Name="Big" AutomationProperties.LiveSetting="Polite" Foreground="White" FontSize="23" FontWeight="Light" VerticalAlignment="Center" Text="Revisando"/></StackPanel>
          <TextBlock x:Name="Small" Foreground="#D9ECF7" Margin="34,3,8,0" TextWrapping="Wrap" Text=" "/>
        </StackPanel></Border>
      <StackPanel Margin="22,8,22,20">
        <StackPanel x:Name="Rows"/>
        <Grid Margin="0,12,0,0"><Grid.ColumnDefinitions><ColumnDefinition/><ColumnDefinition Width="10"/><ColumnDefinition/></Grid.ColumnDefinitions><Button x:Name="Open" Style="{StaticResource Btn}" Background="#0D5B83" Foreground="White" Content="Abrir sistema"/><Button x:Name="Power" Grid.Column="2" Style="{StaticResource Btn}" Content="Reiniciar"/></Grid>
        <TextBlock Style="{StaticResource Head}" Text="AJUSTES"/>
        <CheckBox x:Name="Outside" Style="{StaticResource Tog}" Content="Acceso desde afuera"/>
        <CheckBox x:Name="AutoServer" Style="{StaticResource Tog}" Content="Prender al iniciar Windows"/>
        <CheckBox x:Name="AutoPanel" Style="{StaticResource Tog}" Content="Abrir este panel al iniciar"/>
        <StackPanel x:Name="NewsBox"><TextBlock Style="{StaticResource Head}" Text="QUÉ PASÓ"/><StackPanel x:Name="News"/></StackPanel>
      </StackPanel>
    </StackPanel>
  </Border>
</Window>
'@
$win = [Windows.Markup.XamlReader]::Load((New-Object Xml.XmlNodeReader $xaml)); $ui = @{}
foreach ($n in $xaml.SelectNodes('//*[@*[local-name()="Name" and namespace-uri()="http://schemas.microsoft.com/winfx/2006/xaml"]]')) { $k = $n.GetAttribute('Name', 'http://schemas.microsoft.com/winfx/2006/xaml'); $ui[$k] = $win.FindName($k) }
$icon = New-Object Drawing.Icon (Join-Path $PSScriptRoot 'panel.ico'), 32, 32
$win.Icon = [Windows.Media.Imaging.BitmapFrame]::Create([Uri](Join-Path $root 'apps\web\public\icono-192.png'))
function Get-Brush($hex) { New-Object Windows.Media.SolidColorBrush ([Windows.Media.ColorConverter]::ConvertFromString($hex)) }
$GREEN = Get-Brush '#10B981'; $AMBER = Get-Brush '#F59E0B'; $RED = Get-Brush '#DC2626'; $GREY = Get-Brush '#94A3B8'; $INK = Get-Brush '#475569'

$rows = @{}
foreach ($r in @(@('server', 'Servidor'), @('database', 'Base de datos'), @('copy', 'Copias'), @('internet', 'Internet'), @('outside', 'Acceso desde afuera'), @('app', 'App'), @('repo', 'GitHub'))) {
  $g = New-Object Windows.Controls.DockPanel; $g.Height = 38
  $dot = New-Object Windows.Shapes.Ellipse; $dot.Width = 9; $dot.Height = 9; $dot.Margin = '0,0,12,0'; $dot.Fill = $GREY
  $name = New-Object Windows.Controls.TextBlock; $name.Text = $r[1]; $name.VerticalAlignment = 'Center'; $name.FontWeight = 'SemiBold'
  $text = New-Object Windows.Controls.TextBlock; $text.VerticalAlignment = 'Center'; $text.TextAlignment = 'Right'; $text.Foreground = $INK; $text.TextTrimming = 'CharacterEllipsis'
  $act = New-Object Windows.Controls.Button; $act.Style = $win.FindResource('Btn'); $act.Height = 28; $act.Width = 88; $act.FontSize = 12; $act.Margin = '12,0,0,0'; $act.Visibility = 'Collapsed'; [Windows.Controls.DockPanel]::SetDock($act, 'Right')
  foreach ($x in $dot, $name, $act, $text) { [void]$g.Children.Add($x) }
  $line = New-Object Windows.Controls.Border; $line.BorderBrush = Get-Brush '#EDF1F7'; $line.BorderThickness = '0,0,0,1'; $line.Child = $g; [void]$ui.Rows.Children.Add($line)
  $rows[$r[0]] = @{ dot = $dot; text = $text; row = $line; act = $act }
}
$rows.outside.row.Cursor = 'Hand'; $rows.outside.row.Background = [Windows.Media.Brushes]::Transparent; $rows.outside.row.ToolTip = 'Copiar la dirección'
$rows.copy.row.Visibility = 'Collapsed'; $rows.app.row.Visibility = 'Collapsed'; $rows.repo.row.Visibility = 'Collapsed'

# ---- Hablar con el vigilante
$pipeName = 'alas-fleet--data-servidor'
function Send-Order([string]$what) {
  $p = New-Object IO.Pipes.NamedPipeClientStream '.', $pipeName, 'InOut'
  try {
    $p.Connect(150); $b = [Text.Encoding]::UTF8.GetBytes($what); $p.Write($b, 0, $b.Length); $p.Flush()
    $r = New-Object IO.StreamReader $p, ([Text.Encoding]::UTF8); $t = $r.ReadLineAsync(); if (-not $t.Wait(1500)) { return $null }
    return $t.Result | ConvertFrom-Json
  } catch { return $null } finally { $p.Dispose() }
}
$state = @{ paused = $false; startedAt = [DateTime]::MinValue; tries = 0; last = $null; quiet = $false; loud = $null; port = 4200 }
function Start-Server {
  $state.startedAt = Get-Date; $state.tries++
  Start-Process $conhost -ArgumentList "--headless `"$node`" src/keep.ts" -WorkingDirectory $api -WindowStyle Hidden
}
function Set-Row($k, $brush, $text) { $rows[$k].dot.Fill = $brush; $rows[$k].text.Text = $text }
# ---- Botones de App y GitHub
$built = 'C:\alas-build\apps\mobile\android\app\build\outputs\apk\release'; $jobs = @{}
function Set-Act($k, $text) { $b = $rows[$k].act; if ($text) { $b.Content = $text; $b.Visibility = 'Visible' } else { $b.Visibility = 'Collapsed' }; $b.IsEnabled = $text -ne 'Actualizar' -or -not ($jobs[$k] -and -not $jobs[$k].HasExited) }
function Get-Signed($v) { Join-Path (Split-Path -Parent $root) "ALAS-Fleet-$v.apk" }
# Que falta con la app: actualizar (firmar) lo ultimo armado o publicar lo firmado.
function Get-AppStep($v) {
  $apk = Get-Item "$built\app-release.apk" -ErrorAction SilentlyContinue; $signed = Get-Item (Get-Signed $v) -ErrorAction SilentlyContinue
  $ready = $apk -and (Get-Content "$built\output-metadata.json" -Raw -ErrorAction SilentlyContinue) -match "`"versionName`":\s*`"$([regex]::Escape($v))`""
  if ($ready -and (-not $signed -or $signed.LastWriteTime -lt $apk.LastWriteTime)) { 'Actualizar' } elseif ($signed) { 'Publicar' } else { $null }
}
function Start-AppStep {
  if ($rows.app.act.Content -eq 'Actualizar') { $jobs.app = Start-Process $shellExe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $root 'apps\mobile\firmar.ps1')`"" -PassThru }
  else { Start-Process "http://localhost:$($state.port)/ajustes/app"; Start-Process (Join-Path $env:SystemRoot 'explorer.exe') "/select,`"$(Get-Signed $state.version)`"" }
}
function Test-Public { $u = $null; $m = Select-String -Path (Join-Path $api '.env') -Pattern '^GIT_REPO=(.+)$' | Select-Object -First 1; if ($m) { $u = $m.Matches[0].Groups[1].Value.Trim() -replace '//[^/@]+@', '//' -replace '\.git$', '' }
  try { $q = [Net.WebRequest]::Create($u); $q.Method = 'HEAD'; $q.Timeout = 5000; $a = $q.GetResponse(); $a.Close(); $true } catch { $false } }
function Start-Upload {
  $what = "¿Subir los cambios a GitHub?"; $kind = 'Question'
  if (Test-Public) { $what = "El repositorio es público: cualquiera puede ver el código. ¿Subir igual?"; $kind = 'Warning' }
  if ([Windows.MessageBox]::Show($win, $what, 'ALAS Fleet', 'YesNo', $kind, 'No') -ne 'Yes') { return }
  $jobs.repo = Start-Process $shellExe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $PSScriptRoot 'subir.ps1')`"" -WindowStyle Hidden -PassThru; [void]$jobs.repo.Handle; $state.upload = $null
}
$UPLOAD = @{ 2 = 'Hay una clave o un archivo privado entre los cambios. No subí nada.'; 3 = 'GitHub tiene cambios que faltan en esta PC. No subí nada.'; 4 = 'No se pudo conectar con GitHub.' }
# Como va la subida. El vigilante compara cada 2 minutos: mientras tanto vale lo que dijo la subida.
function Update-Upload($repo) {
  $j = $jobs.repo; if (-not $j) { return $false }
  if (-not $j.HasExited -and ((Get-Date) - $j.StartTime).TotalSeconds -gt 180) {
    & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /T /F /PID $j.Id | Out-Null; $jobs.repo = $null
    [void][Windows.MessageBox]::Show($win, 'La subida tardó demasiado y la corté. Probá de nuevo.', 'ALAS Fleet', 'OK', 'Warning'); return $false
  }
  if (-not $j.HasExited) { Set-Row 'repo' $AMBER 'Subiendo'; return $true }
  if ($null -eq $state.upload) {
    $state.upload = Get-Date; $code = $j.ExitCode
    if ($code -ne 0) { $jobs.repo = $null; $e = if ($UPLOAD[$code]) { $UPLOAD[$code] } else { 'No se pudo subir.' }; [void][Windows.MessageBox]::Show($win, $e, 'ALAS Fleet', 'OK', 'Warning'); return $false }
  }
  if ($repo.state -eq 'AL_DIA' -or ((Get-Date) - $state.upload).TotalSeconds -gt 150) { $jobs.repo = $null; return $false }
  Set-Row 'repo' $GREEN 'Al día'; return $true
}
# La copia de seguridad: cuando fue la ultima y si tambien quedo fuera de esta PC.
function Update-Copy($b) {
  $state.copyOld = $false; if (-not $b -or $b.where -ne 'PC') { $rows.copy.row.Visibility = 'Collapsed'; return }
  $rows.copy.row.Visibility = 'Visible'; $old = $true; $when = ''
  if ($b.copy) { $d = [DateTime]::Parse($b.copy).ToLocalTime(); $old = ((Get-Date) - $d).TotalHours -gt 30; $days = ((Get-Date).Date - $d.Date).Days; $when = if ($days -eq 0) { "Hoy $($d.ToString('HH:mm'))" } elseif ($days -eq 1) { "Ayer $($d.ToString('HH:mm'))" } else { "Hace $days días" } }
  if ($b.copying) { Set-Row 'copy' $AMBER 'Copiando' } elseif ($b.failed) { Set-Row 'copy' $RED 'No se pudo copiar' } elseif (-not $b.copy) { Set-Row 'copy' $AMBER 'Todavía ninguna' } elseif ($old) { Set-Row 'copy' $RED $when } elseif ($b.outside -eq 'FALTA') { Set-Row 'copy' $AMBER "$when, solo acá" } elseif ($b.outside -eq 'OK') { Set-Row 'copy' $GREEN $when } else { Set-Row 'copy' $GREEN "$when, en esta PC" }
  $state.copyOld = -not $b.copying -and ($b.failed -or ($b.copy -and $old))
  Set-Act 'copy' $(if (-not $b.copying -and ($old -or $b.failed -or $b.outside -eq 'FALTA')) { 'Copiar' })
}
function Get-Since($iso) { $m = [int]((Get-Date) - [DateTime]::Parse($iso).ToLocalTime()).TotalMinutes; if ($m -lt 1) { 'recién prendido' } elseif ($m -lt 60) { "hace $m min" } elseif ($m -lt 1440) { "hace $([int][Math]::Floor($m/60)) h" } else { "hace $([int][Math]::Floor($m/1440)) d" } }

$tray = New-Object Windows.Forms.NotifyIcon; $tray.Icon = $icon; $tray.Text = 'ALAS Fleet'; $tray.Visible = -not $Foto
function Show-Panel { $win.Show(); $win.WindowState = 'Normal'; [void]$win.Activate() }
function Open-System { Start-Process "http://localhost:$($state.port)" }

function Update-Panel {
  $s = Send-Order 'estado'; $big = ''; $small = ''; $level = 'mal'
  if (-not $s) {
    foreach ($k in 'server', 'database', 'outside') { Set-Row $k $(if ($state.paused) { $GREY } else { $RED }) 'Apagado' }
    $rows.internet.dot.Fill = $GREY; $rows.internet.text.Text = ''
    $ui.NewsBox.Visibility = 'Collapsed'
    $ui.Open.IsEnabled = $false; $ui.Outside.IsEnabled = $false; $ui.Power.Content = 'Prender'
    if ($state.paused) { $level = 'gris'; $big = 'Apagado'; $small = 'Lo apagaste vos' }
    else {
      # Se levanta solo; cada vez espera un poco mas para no insistir de gusto.
      $wait = [Math]::Min(300, 20 * [Math]::Pow(2, [Math]::Min(4, $state.tries)))
      if (((Get-Date) - $state.startedAt).TotalSeconds -gt $wait -and -not $Foto) { Start-Server }
      if ($state.tries -le 3) { $level = 'medio'; $big = 'Prendiendo'; $small = 'Estaba apagado. Lo prendo solo' } else { $big = 'No arranca'; $small = 'Mirá services\api\.data\servidor' }
    }
  } else {
    $state.port = $s.port; $ui.Power.Content = 'Reiniciar'; $ui.Open.IsEnabled = $s.server -eq 'OK'
    if ($s.server -eq 'OK') { $state.tries = 0; Set-Row 'server' $GREEN $(if ($s.upAt) { Get-Since $s.upAt } else { 'Activo' }) } elseif ($s.server -eq 'ARRANCANDO') { Set-Row 'server' $AMBER 'Arrancando' } else { Set-Row 'server' $RED 'Caído' }
    if ($null -eq $s.database -or $s.server -ne 'OK') { Set-Row 'database' $GREY 'Esperando' } elseif ($s.database) { Set-Row 'database' $GREEN $(if ($s.base.where -eq 'PC') { 'En esta PC' } elseif ($s.base.where -eq 'SUPABASE') { 'Supabase' } else { 'Conectada' }) } else { Set-Row 'database' $RED 'No responde' }
    Update-Copy $s.base
    if ($s.internet) { Set-Row 'internet' $GREEN 'Conectado' } else { Set-Row 'internet' $RED 'Sin internet' }
    $t = $s.tunnel; $ui.Outside.IsEnabled = $null -ne $t; $state.quiet = $true; $ui.Outside.IsChecked = [bool]($t -and $t.on); $state.quiet = $false; $state.address = if ($t) { $t.address } else { $null }
    if (-not $t) { Set-Row 'outside' $GREY 'Sin configurar' } elseif (-not $t.on) { Set-Row 'outside' $GREY 'Apagado' } elseif (-not $t.connections) { Set-Row 'outside' $AMBER 'Conectando' } else { Set-Row 'outside' $GREEN $t.address }
    # Firmar, publicar y subir lo decide una persona: el boton aparece solo si hace falta.
    $app = $s.versions.app; $repo = $s.versions.repo; $rows.app.row.Visibility = if ($app) { 'Visible' } else { 'Collapsed' }; $rows.repo.row.Visibility = if ($repo) { 'Visible' } else { 'Collapsed' }
    if ($app) { if ($app.state -eq 'AL_DIA') { Set-Row 'app' $GREEN "$($app.local) al día"; Set-Act 'app' $null } else { $state.version = $app.local; $step = Get-AppStep $app.local; Set-Row 'app' $AMBER $(if ($step -eq 'Actualizar') { "Falta actualizar $($app.local)" } else { "Falta publicar $($app.local)" }); Set-Act 'app' $step } }
    if ($repo -and (Update-Upload $repo)) { Set-Act 'repo' $null }
    elseif ($repo) { Set-Act 'repo' $(if ($repo.state -eq 'FALTA_SUBIR') { 'Subir' }); if ($repo.state -eq 'AL_DIA') { Set-Row 'repo' $GREEN 'Al día' } elseif ($repo.state -eq 'SIN_RESPUESTA') { Set-Row 'repo' $GREY 'Sin respuesta' } else { Set-Row 'repo' $AMBER $(if ($repo.files -gt 1) { "$($repo.files) cambios sin subir" } else { 'Cambios sin subir' }) } }
    if ($s.server -ne 'OK') { $level = 'medio'; $big = if ($s.server -eq 'CAIDO') { 'Se cayó' } else { 'Arrancando' }; $small = 'Vuelve solo en un momento' }
    elseif ($s.database -eq $false -and $s.base.where -eq 'PC') { $big = 'Base sin respuesta'; $small = 'La de esta PC no contesta. La estoy prendiendo' }
    elseif (-not $s.internet) { $big = 'Sin internet'; $small = 'Revisá el módem o el cable. Al volver sigue solo' }
    elseif ($s.database -eq $false) { $big = 'Base sin respuesta'; $small = 'Supabase no contesta. Sigo intentando' }
    elseif ($t -and $t.on -and -not $t.connections) { $level = 'medio'; $big = 'Conectando afuera'; $small = 'Acá adentro ya funciona' }
    elseif ($state.copyOld) { $level = 'medio'; $big = 'Falta la copia'; $small = 'El sistema anda, pero hay que copiar la base' }
    else {
      $level = 'bien'; $big = 'Todo funcionando'
      $small = if ($t -and $t.reach -eq 'FILTRADO') { 'Esta red bloquea la dirección. Acá usá Abrir sistema' } elseif ($t -and $t.reach -eq 'NO') { 'La dirección todavía no abre' } else { "Revisado a las $(Get-Date -Format 'HH:mm')" }
    }
    $ui.News.Children.Clear(); $list = @($s.events | Select-Object -First 3); $ui.NewsBox.Visibility = if ($list.Count) { 'Visible' } else { 'Collapsed' }
    foreach ($e in $list) { $x = New-Object Windows.Controls.TextBlock; $x.TextTrimming = 'CharacterEllipsis'; $x.Margin = '0,3,0,3'; $x.Foreground = $INK; $x.Text = "$([DateTime]::Parse($e.at).ToLocalTime().ToString('HH:mm'))   $($e.text)"; [void]$ui.News.Children.Add($x) }
  }
  $ui.Big.Text = $big; $ui.Small.Text = $small
  $ui.Light.Fill = switch ($level) { 'bien' { Get-Brush '#34D399' } 'medio' { Get-Brush '#FBBF24' } 'gris' { Get-Brush '#CBD5E1' } default { Get-Brush '#FCA5A5' } }
  $c = if ($level -eq 'mal') { '#7F1D1D', '#C43D3D' } else { '#0B4A6B', '#1B80AE' }; $ui.G1.Color = $c[0]; $ui.G2.Color = $c[1]
  $tray.Text = "ALAS Fleet: $big"
  # Avisa solo cuando cambia, y no por un reinicio corto.
  if ($level -ne $state.last) { $state.since = Get-Date; $state.last = $level }
  if (((Get-Date) - $state.since).TotalSeconds -gt 25 -and $state.loud -ne $level) {
    if ($level -eq 'mal' -or ($level -eq 'medio' -and $state.loud -eq 'bien')) { $tray.ShowBalloonTip(8000, $big, $(if ($small) { $small } else { ' ' }), 'Warning') } elseif ($level -eq 'bien' -and $state.loud -in 'mal', 'medio') { $tray.ShowBalloonTip(5000, 'Todo funcionando', 'Ya volvió', 'Info') }
    $state.loud = $level
  }
}

$rows.copy.act.Add_Click({ [void](Send-Order 'copiar'); Update-Panel }); $rows.app.act.Add_Click({ Start-AppStep; Update-Panel }); $rows.repo.act.Add_Click({ Start-Upload; Update-Panel })
[Windows.Automation.AutomationProperties]::SetName($rows.repo.act, 'Subir a GitHub')
$ui.Open.Add_Click({ Open-System })
$ui.Power.Add_Click({ if ($ui.Power.Content -eq 'Prender') { $state.paused = $false; $state.tries = 0; Start-Server } else { [void](Send-Order 'reiniciar') }; Update-Panel })
$ui.Outside.Add_Click({ if (-not $state.quiet) { [void](Send-Order $(if ($ui.Outside.IsChecked) { 'afuera si' } else { 'afuera no' })); Update-Panel } })
$ui.AutoServer.IsChecked = Test-Path $linkServer; $ui.AutoServer.Add_Click({ Set-ServerLink ([bool]$ui.AutoServer.IsChecked) })
$ui.AutoPanel.IsChecked = Test-Path $linkPanel; $ui.AutoPanel.Add_Click({ Set-PanelLink ([bool]$ui.AutoPanel.IsChecked) })
$rows.outside.row.Add_MouseLeftButtonUp({ if ($state.address) { [Windows.Clipboard]::SetText("https://$($state.address)"); $rows.outside.text.Text = 'Copiado' } })
$ui.Top.Add_MouseLeftButtonDown({ $win.DragMove() })
$ui.Hide.Add_Click({ $win.WindowState = 'Minimized' }); $ui.Close.Add_Click({ $win.Hide() })
$win.Add_Closing({ param($o, $e) if (-not $state.exit) { $e.Cancel = $true; $win.Hide() } })

$menu = New-Object Windows.Forms.ContextMenuStrip
[void]$menu.Items.Add('Mostrar panel', $null, { Show-Panel }); [void]$menu.Items.Add('Abrir sistema', $null, { Open-System }); [void]$menu.Items.Add('-')
[void]$menu.Items.Add('Apagar servidor', $null, { if ([Windows.MessageBox]::Show('Nadie va a poder entrar hasta que lo prendas. ¿Apagar?', 'ALAS Fleet', 'YesNo', 'Warning') -eq 'Yes') { $state.paused = $true; [void](Send-Order 'apagar') } })
[void]$menu.Items.Add('Cerrar panel', $null, { $state.exit = $true; $tray.Visible = $false; $win.Close(); [Windows.Threading.Dispatcher]::ExitAllFrames() })
$tray.ContextMenuStrip = $menu; $tray.Add_MouseClick({ param($o, $e) if ($e.Button -eq 'Left') { Show-Panel } }); $tray.Add_BalloonTipClicked({ Show-Panel })

if ([Windows.SystemParameters]::ClientAreaAnimation) {
  $a = New-Object Windows.Media.Animation.DoubleAnimation 0.7, 1.25, ([Windows.Duration][TimeSpan]::FromSeconds(1.4)); $a.AutoReverse = $true; [Windows.Media.Animation.Timeline]::SetDesiredFrameRate($a, 15); $a.RepeatBehavior = 'Forever'; $a.EasingFunction = New-Object Windows.Media.Animation.SineEase
  $ui.HaloS.BeginAnimation([Windows.Media.ScaleTransform]::ScaleXProperty, $a); $ui.HaloS.BeginAnimation([Windows.Media.ScaleTransform]::ScaleYProperty, $a)
  $f = New-Object Windows.Media.Animation.DoubleAnimation 0, 1, ([Windows.Duration][TimeSpan]::FromSeconds(0.35)); $win.BeginAnimation([Windows.Window]::OpacityProperty, $f)
}
# Si este archivo cambio y esta bien escrito, se vuelve a abrir solo con lo nuevo.
$born = (Get-Item $PSCommandPath).LastWriteTimeUtc
function Update-Self {
  $now = (Get-Item $PSCommandPath).LastWriteTimeUtc
  if ($now -eq $born -or ([DateTime]::UtcNow - $now).TotalSeconds -lt 10 -or @($jobs.Values | Where-Object { $_ -and -not $_.HasExited }).Count) { return }
  $wrong = $null; [void][Management.Automation.Language.Parser]::ParseFile($PSCommandPath, [ref]$null, [ref]$wrong); $script:born = $now
  if ($wrong) { return }
  $mutex.ReleaseMutex(); $mutex.Dispose(); Start-Process $conhost -ArgumentList $panelArgs -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
  $clock.Stop(); $state.exit = $true; $tray.Visible = $false; $win.Close(); [Windows.Threading.Dispatcher]::ExitAllFrames()
}
$clock = New-Object Windows.Threading.DispatcherTimer; $clock.Interval = [TimeSpan]::FromSeconds(3); $clock.Add_Tick({ try { Update-Panel; if ($wake.WaitOne(0)) { Show-Panel }; Update-Self } catch { } })
Update-Panel; $win.Show()
if ($Foto) {
  $stop = New-Object Windows.Threading.DispatcherTimer; $stop.Interval = [TimeSpan]::FromSeconds(2); $stop.Add_Tick({
    $stop.Stop(); $b = New-Object Windows.Media.Imaging.RenderTargetBitmap ([int]($win.ActualWidth * 1.5)), ([int]($win.ActualHeight * 1.5)), 144, 144, ([Windows.Media.PixelFormats]::Pbgra32); $b.Render($win)
    $enc = New-Object Windows.Media.Imaging.PngBitmapEncoder; $enc.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($b)); $o = [IO.File]::Create($Foto); $enc.Save($o); $o.Close(); [Windows.Threading.Dispatcher]::ExitAllFrames() }); $stop.Start()
} else { $clock.Start() }
[Windows.Threading.Dispatcher]::Run()
$tray.Dispose()
