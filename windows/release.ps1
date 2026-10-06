# Baut Dayboard, verpackt es mit Velopack und lädt es optional als GitHub-Release hoch.
#
#   .\release.ps1 -Version 3.0.1            nur bauen  -> Releases\Dayboard-win-Setup.exe
#   .\release.ps1 -Version 3.0.1 -Upload    bauen und als Release auf GitHub veröffentlichen
#
# Benötigte Umgebungsvariablen (einmal setzen, z. B. in den Windows-Benutzervariablen):
#   DAYBOARD_REPO          https://github.com/<konto>/<repo>
#   DAYBOARD_UPDATE_TOKEN  Lese-Token (fine-grained, nur dieses Repo, Contents: Read-only).
#                          Wird in die App eingebaut, damit sie Updates aus dem privaten Repo sieht.
#   DAYBOARD_GITHUB_TOKEN  Schreib-Token (Contents: Read and write) – nur für -Upload, bleibt auf
#                          diesem Rechner und landet nie in der App.
#
# Die Versionsnummer muss bei jedem Release höher sein als die vorherige.
# Notizen, Stati, Todos und Einstellungen liegen in %APPDATA%\Dayboard und werden von keinem
# Update berührt.

param(
  [Parameter(Mandatory = $true)][string]$Version,
  [switch]$Upload
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$repo = $env:DAYBOARD_REPO
$readToken = $env:DAYBOARD_UPDATE_TOKEN
$writeToken = $env:DAYBOARD_GITHUB_TOKEN
$vpk = Join-Path $env:USERPROFILE '.dotnet\tools\vpk.exe'

if (-not (Test-Path $vpk)) {
  Write-Host '› installiere vpk (Velopack-Werkzeug)'
  dotnet tool install -g vpk --version 1.2.161 | Out-Null
}
if ($Upload -and (-not $repo -or -not $writeToken)) {
  throw 'Für -Upload müssen DAYBOARD_REPO und DAYBOARD_GITHUB_TOKEN gesetzt sein.'
}
if (-not $repo) { Write-Warning 'DAYBOARD_REPO fehlt – die App kann sich so nicht selbst aktualisieren.' }
elseif (-not $readToken) { Write-Warning 'DAYBOARD_UPDATE_TOKEN fehlt – bei einem privaten Repo findet die App so keine Updates.' }

$publish = Join-Path $PSScriptRoot 'publish'
$releases = Join-Path $PSScriptRoot 'Releases'
if (Test-Path $publish) { Remove-Item -Recurse -Force $publish }

Write-Host "› baue Dayboard $Version"
dotnet publish Dayboard\Dayboard.csproj -c Release -r win-x64 --self-contained true `
  -p:Version=$Version -p:PublishReadyToRun=true `
  "-p:DayboardUpdateRepo=$repo" "-p:DayboardUpdateToken=$readToken" `
  -o $publish | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Build fehlgeschlagen' }

if ($Upload) {
  # Letztes Release holen, damit Velopack ein kleines Delta-Update erzeugen kann.
  Write-Host '› hole letztes Release für Delta-Updates'
  & $vpk download github --repoUrl $repo --token $writeToken -o $releases | Out-Host
}

Write-Host '› verpacke'
& $vpk pack -u Dayboard -v $Version -r win-x64 -p $publish -e Dayboard.exe -o $releases `
  --packTitle Dayboard --packAuthors SpatenBlut --icon Dayboard\assets\dayboard.ico | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Verpacken fehlgeschlagen' }

if ($Upload) {
  Write-Host '› lade auf GitHub hoch'
  & $vpk upload github --repoUrl $repo --token $writeToken -o $releases `
    --publish --releaseName "Dayboard $Version" --tag "v$Version" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Upload fehlgeschlagen' }
  Write-Host "✓ Dayboard $Version ist veröffentlicht. Installierte Apps zeigen den Hinweis beim nächsten Prüfen (Start bzw. alle 3 Stunden)."
} else {
  Write-Host "✓ Fertig: $releases\Dayboard-win-Setup.exe"
}
