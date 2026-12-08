$ErrorActionPreference = 'Stop'
$sdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { "$env:LOCALAPPDATA\Android\Sdk" }
$javaRoot = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'C:\Program Files\Android\Android Studio\jbr' }
$buildTools = (Get-ChildItem -LiteralPath "$sdkRoot\build-tools" -Directory | Where-Object Name -Match '^\d+\.\d+\.\d+$' | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
$platform = (Get-ChildItem -LiteralPath "$sdkRoot\platforms" -Directory | Where-Object Name -Match '^android-\d+$' | Sort-Object { [int]($_.Name -replace 'android-','') } -Descending | Select-Object -First 1).FullName
$buildDir = Join-Path $PSScriptRoot 'build'
New-Item -ItemType Directory -Force -Path "$buildDir\classes","$buildDir\dex" | Out-Null
function Invoke-Checked($exe, $arguments) { & $exe @arguments; if ($LASTEXITCODE -ne 0) { throw "$exe failed ($LASTEXITCODE)" } }
$sources = @(Get-ChildItem -LiteralPath "$PSScriptRoot\src" -Recurse -Filter '*.java' | ForEach-Object FullName)
Invoke-Checked "$javaRoot\bin\javac.exe" (@('-encoding','UTF-8','-source','8','-target','8','-classpath',"$platform\android.jar",'-d',"$buildDir\classes") + $sources)
Invoke-Checked "$javaRoot\bin\jar.exe" @('cf',"$buildDir\classes.jar",'-C',"$buildDir\classes",'.')
$env:JAVA_HOME = $javaRoot
Invoke-Checked "$buildTools\d8.bat" @('--lib',"$platform\android.jar",'--output',"$buildDir\dex",'--min-api','26',"$buildDir\classes.jar")
Invoke-Checked "$buildTools\aapt.exe" @('package','-f','-M',"$PSScriptRoot\AndroidManifest.xml",'-I',"$platform\android.jar",'-F',"$buildDir\unsigned.apk")
Push-Location "$buildDir\dex"
try { Invoke-Checked "$buildTools\aapt.exe" @('add',"$buildDir\unsigned.apk",'classes.dex') } finally { Pop-Location }
Invoke-Checked "$buildTools\zipalign.exe" @('-f','4',"$buildDir\unsigned.apk", "$buildDir\aligned.apk")
$keyPath = Join-Path $PSScriptRoot 'debug.keystore'
if (!(Test-Path -LiteralPath $keyPath)) {
  Invoke-Checked "$javaRoot\bin\keytool.exe" @('-genkeypair','-keystore',$keyPath,'-storepass','android','-keypass','android','-alias','monitor','-dname','CN=Mobile Monitor Development','-keyalg','RSA','-validity','10000')
}
Invoke-Checked "$buildTools\apksigner.bat" @('sign','--v4-signing-enabled','false','--ks',$keyPath,'--ks-key-alias','monitor','--ks-pass','pass:android','--out',"$buildDir\monitor-highlight.apk", "$buildDir\aligned.apk")
Copy-Item -LiteralPath "$buildDir\monitor-highlight.apk" -Destination "$PSScriptRoot\monitor-highlight.apk" -Force
Write-Host 'Built monitor-highlight.apk'
