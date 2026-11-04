# Baut den HUB (früher Dayboard), verpackt ihn mit Velopack und lädt ihn optional als GitHub-Release hoch.
#
# Paket-ID, exe und Setup heissen bewusst weiter „Dayboard“ – installierte Apps
# suchen ihre Updates unter diesem Namen. Sichtbar (Titel, Verknüpfung) heisst es HUB.
#
#   .\release.ps1 -Version 3.0.1            nur bauen  -> Releases\Dayboard-win-Setup.exe
#   .\release.ps1 -Version 3.0.1 -Upload    bauen und als Release auf GitHub veröffentlichen
#   .\release.ps1 -Version 3.0.1 -RetryUpload   nach abgebrochenem Upload: nur diesen Schritt wiederholen
#
# Einmal einrichten (Windows-Benutzervariable):
#   DAYBOARD_UPDATE_TOKEN  Lese-Token (fine-grained, nur dieses Repo, Contents: Read-only).
#                          Das ist das EINZIGE, was in die App eingebaut wird – damit kann
#                          niemand etwas schreiben, nur die Releases lesen.
#
# Zum Hochladen braucht es keinen eigenen Token: das Skript nutzt deine normale
# GitHub-Anmeldung aus Git (dieselbe wie beim git push). Sie bleibt auf diesem Rechner.
#
# Optional:
#   DAYBOARD_REPO          anderes Repo als https://github.com/SpatenBlut/DayboardWin
#
# Die Versionsnummer muss bei jedem Release höher sein als die vorherige.
# Notizen, Stati, Todos und Einstellungen liegen in %APPDATA%\HUB und werden von keinem
# Update berührt.

#   Ohne -Version wird die zuletzt veröffentlichte Version auf GitHub um eins erhöht
#   (3.0.2 -> 3.0.3) – so macht es „Neues Release.cmd“ per Doppelklick.

param(
  [string]$Version = '',
  [switch]$Upload,
  [switch]$RetryUpload
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$repo = if ($env:DAYBOARD_REPO) { $env:DAYBOARD_REPO } else { 'https://github.com/SpatenBlut/DayboardWin' }
$readToken = $env:DAYBOARD_UPDATE_TOKEN
$vpk = Join-Path $env:USERPROFILE '.dotnet\tools\vpk.exe'

if (-not (Test-Path $vpk)) {
  Write-Host '› installiere vpk (Velopack-Werkzeug)'
  dotnet tool install -g vpk --version 1.2.161 | Out-Null
}
if (-not $readToken) { Write-Warning 'DAYBOARD_UPDATE_TOKEN fehlt – die App findet so im privaten Repo keine Updates.' }

# Anmeldung zum Hochladen: aus der Git-Anmeldung (Git Credential Manager) –
# öffnet bei Bedarf das GitHub-Anmeldefenster. Wird nirgends gespeichert oder ausgegeben.
function Get-GitHubLogin {
  # Anfrage als Datei mit reinen LF-Zeilenenden und ohne BOM übergeben – die
  # PowerShell-5.1-Pipe verändert beides, und git credential lehnt das ab.
  $request = [System.IO.Path]::GetTempFileName()
  try {
    [System.IO.File]::WriteAllBytes($request, [System.Text.Encoding]::ASCII.GetBytes("protocol=https`nhost=github.com`n`n"))
    $answer = cmd /c "git credential fill < `"$request`"" 2>$null
  } finally {
    Remove-Item $request -ErrorAction SilentlyContinue
  }
  $password = $answer | Where-Object { $_ -like 'password=*' } | Select-Object -First 1
  if (-not $password) { throw 'Keine GitHub-Anmeldung gefunden – einmal "git push" ausführen und anmelden.' }
  return $password.Substring('password='.Length).Trim()
}
$uploadToken = if ($Upload -or $RetryUpload) { Get-GitHubLogin } else { $null }

# Die Dateien sind hochgeladen, nur das Veröffentlichen schlug fehl: Ein zweiter voller Lauf
# ginge nicht (der Entwurf belegt die Version), und vpk kann ihn nicht übernehmen. Darum den
# Entwurf veröffentlichen, aber nur, wenn jede Datei gleich gross ist wie die hier gebaute.
if ($RetryUpload) {
  if (-not $Version) { throw 'Bitte die Version angeben, deren Entwurf veröffentlicht werden soll.' }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $api = $repo -replace '^https://github\.com/', 'https://api.github.com/repos/'
  $headers = @{ 'User-Agent' = 'Dayboard-Release'; 'Accept' = 'application/vnd.github+json'; 'Authorization' = "Bearer $uploadToken" }
  $draft = Invoke-RestMethod -Uri "$api/releases?per_page=20" -Headers $headers |
    ForEach-Object { $_ } | Where-Object { $_.draft -and $_.tag_name -eq "v$Version" } | Select-Object -First 1
  if (-not $draft) { throw "Kein Entwurf v$Version gefunden." }
  $local = Get-ChildItem (Join-Path $PSScriptRoot 'Releases') -File |
    Where-Object { $_.Name -in @("Dayboard-$Version-full.nupkg", "Dayboard-$Version-delta.nupkg", 'Dayboard-win-Setup.exe', 'Dayboard-win-Portable.zip') }
  foreach ($file in $local) {
    $remote = $draft.assets | Where-Object { $_.name -eq $file.Name }
    if (-not $remote -or $remote.state -ne 'uploaded' -or $remote.size -ne $file.Length) {
      $found = ($draft.assets | ForEach-Object { "$($_.name)=$($_.size)/$($_.state)" }) -join ', '
      throw "Im Entwurf fehlt oder unterscheidet sich: $($file.Name) (hier $($file.Length) Bytes; im Entwurf: $found)"
    }
    Write-Host "  ok $($file.Name)"
  }
  if ($local.Count -lt 4) { throw "Lokal fehlen Dateien ($($local.Count) von 4) – der Entwurf lässt sich nicht prüfen." }
  # Der Feed im Release nennt nur die neue Version, ist also kleiner als der lokale: über die Prüfsumme vergleichen.
  if (-not ($draft.assets | Where-Object { $_.name -eq 'RELEASES' })) { throw 'Im Entwurf fehlt RELEASES.' }
  $feedAsset = $draft.assets | Where-Object { $_.name -eq 'releases.win.json' }
  if (-not $feedAsset) { throw 'Im Entwurf fehlt releases.win.json.' }
  $feedHeaders = @{ 'User-Agent' = 'Dayboard-Release'; 'Accept' = 'application/octet-stream'; 'Authorization' = "Bearer $uploadToken" }
  $feed = Invoke-RestMethod -Uri $feedAsset.url -Headers $feedHeaders
  if ($feed -is [string]) { $feed = $feed.TrimStart([char]0xFEFF) | ConvertFrom-Json }
  $full = $feed.Assets | Where-Object { $_.Type -eq 'Full' -and $_.Version -eq $Version }
  $sha = (Get-FileHash (Join-Path $PSScriptRoot "Releases\Dayboard-$Version-full.nupkg") -Algorithm SHA1).Hash
  if (-not $full -or $full.SHA1 -ne $sha) { throw "Der Feed im Entwurf passt nicht zum Paket $Version." }
  Write-Host "  ok releases.win.json nennt $Version mit passender Prüfsumme"
  $body = @{ draft = $false; make_latest = 'true' } | ConvertTo-Json
  Invoke-RestMethod -Method Patch -Uri "$api/releases/$($draft.id)" -Headers $headers -ContentType 'application/json' -Body $body | Out-Null
  Write-Host "✓ HUB $Version ist veröffentlicht."
  exit 0
}

# Nächste Version: letztes GitHub-Release + 1 in der letzten Stelle.
function Get-NextVersion([string]$token) {
  $api = $repo -replace '^https://github\.com/', 'https://api.github.com/repos/'
  $headers = @{ 'User-Agent' = 'Dayboard-Release'; 'Accept' = 'application/vnd.github+json' }
  if ($token) { $headers['Authorization'] = "Bearer $token" }
  try {
    $latest = Invoke-RestMethod -Uri "$api/releases/latest" -Headers $headers
    $current = [version]($latest.tag_name -replace '^v', '')
  } catch {
    if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
    $current = [version]'3.0.0' # noch kein Release
  }
  return '{0}.{1}.{2}' -f $current.Major, $current.Minor, ($current.Build + 1)
}

if (-not $Version) {
  if (-not $Upload) { throw 'Ohne -Upload bitte eine Version angeben, z. B. -Version 3.0.5' }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $Version = Get-NextVersion $uploadToken
  Write-Host "› neue Version: $Version"
}

# Version auch in der csproj nachführen – sonst meldet ein Entwicklungs-Build eine alte Nummer.
$csproj = Join-Path $PSScriptRoot 'Dayboard\Dayboard.csproj'
$projectText = [System.IO.File]::ReadAllText($csproj)
$updated = [regex]::Replace($projectText, '<Version>[^<]*</Version>', "<Version>$Version</Version>")
if ($updated -ne $projectText) { [System.IO.File]::WriteAllText($csproj, $updated, (New-Object System.Text.UTF8Encoding $false)) }

$publish = Join-Path $PSScriptRoot 'publish'
$releases = Join-Path $PSScriptRoot 'Releases'
if (Test-Path $publish) { Remove-Item -Recurse -Force $publish }

Write-Host "› baue HUB $Version"
dotnet publish Dayboard\Dayboard.csproj -c Release -r win-x64 --self-contained true `
  -p:Version=$Version -p:PublishReadyToRun=true `
  "-p:DayboardUpdateRepo=$repo" "-p:DayboardUpdateToken=$readToken" `
  -o $publish | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Build fehlgeschlagen' }

if ($Upload) {
  # Letztes Release holen, damit Velopack ein kleines Delta-Update erzeugen kann.
  Write-Host '› hole letztes Release für Delta-Updates'
  & $vpk download github --repoUrl $repo --token $uploadToken -o $releases | Out-Host
}

Write-Host '› verpacke'
& $vpk pack -u Dayboard -v $Version -r win-x64 -p $publish -e Dayboard.exe -o $releases `
  --packTitle HUB --packAuthors SpatenBlut --icon Dayboard\assets\dayboard.ico | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Verpacken fehlgeschlagen' }

if ($Upload) {
  Write-Host '› lade auf GitHub hoch'
  & $vpk upload github --repoUrl $repo --token $uploadToken -o $releases `
    --publish --releaseName "HUB $Version" --tag "v$Version" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Upload fehlgeschlagen' }
  Write-Host "✓ HUB $Version ist veröffentlicht. Installierte Apps zeigen den Hinweis beim nächsten Prüfen (Start bzw. spätestens nach 30 Sekunden)."
} else {
  Write-Host "✓ Fertig: $releases\Dayboard-win-Setup.exe"
}
