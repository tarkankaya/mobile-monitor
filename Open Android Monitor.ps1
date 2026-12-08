param(
  [switch] $HealthCheckOnly
)

$ErrorActionPreference = "Stop"

$monitorRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$monitorBuild = Get-Content -LiteralPath (Join-Path $monitorRoot 'monitor-build.json') -Raw | ConvertFrom-Json
$monitorPort = 5174
try {
  $previousRuntime = Get-Content -LiteralPath (Join-Path $monitorRoot '.monitor-state\runtime.json') -Raw -ErrorAction Stop | ConvertFrom-Json
  if ($previousRuntime.service -eq $monitorBuild.service -and $previousRuntime.port -ge 5174 -and $previousRuntime.port -le 65535) { $monitorPort = [int]$previousRuntime.port }
} catch { }
$monitorUrl = "http://localhost:$monitorPort/"
$healthUrl = "http://localhost:$monitorPort/api/health"
$launchStage = "Starting the local monitor"

function Test-MonitorReady {
  try {
    $response = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1
    return $response.service -eq $monitorBuild.service -and $response.revision -eq $monitorBuild.revision -and $response.current -eq $true
  } catch {
    return $false
  }
}

function Show-LaunchError([string] $message) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show(
    $message,
    "Android Event Monitor",
    [System.Windows.MessageBoxButton]::OK,
    [System.Windows.MessageBoxImage]::Error
  ) | Out-Null
}

try {
  # Reuse this service, or keep an older service running and find a free port.
  while (-not (Test-MonitorReady)) {
    $portConnection = [System.Net.Sockets.TcpClient]::new()
    $portInUse = $false
    try { $portConnection.Connect('localhost', $monitorPort); $portInUse = $true }
    catch [System.Net.Sockets.SocketException] { }
    finally { $portConnection.Dispose() }
    if (-not $portInUse) { break }
    $monitorPort += 1
    if ($monitorPort -gt 65535) { throw 'No local monitor port is available.' }
    $monitorUrl = "http://localhost:$monitorPort/"
    $healthUrl = "http://localhost:$monitorPort/api/health"
  }

  if (-not (Test-MonitorReady)) {
    $node = Get-Command node.exe -ErrorAction Stop
    $serverPath = Join-Path $monitorRoot "server.js"
    $previousMonitorPort = $env:PORT
    try {
      $env:PORT = [string]$monitorPort
      Start-Process `
        -FilePath $node.Source `
        -ArgumentList ('"{0}"' -f $serverPath) `
        -WorkingDirectory $monitorRoot `
        -WindowStyle Hidden
    } finally { $env:PORT = $previousMonitorPort }

    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt += 1) {
      Start-Sleep -Milliseconds 100
      if (Test-MonitorReady) {
        $ready = $true
        break
      }
    }

    if (-not $ready) {
      throw "The local monitor service did not become ready."
    }
  }

  if ($HealthCheckOnly) {
    Write-Output "Android Event Monitor is ready at $monitorUrl"
    exit 0
  }

  $launchStage = "Opening the browser"
  Start-Process $monitorUrl
} catch {
  if ($HealthCheckOnly) { Write-Error $_; exit 1 }
  Show-LaunchError "Could not open the monitor.`n`n$launchStage failed:`n$($_.Exception.Message)"
}
