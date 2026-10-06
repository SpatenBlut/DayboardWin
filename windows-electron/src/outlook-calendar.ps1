# Liest Termine aus dem lokalen Outlook-Kalender (klassisches Outlook, MAPI/COM).
# Braucht weder Kalender-Veröffentlichung noch Token noch Admin-Rechte.
# Gibt JSON auf stdout aus; Fehler gehen als JSON mit "error" raus.

param(
  [string]$From = '',
  [string]$To = '',
  [int]$DaysAhead = 7
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-Result($obj) {
  Write-Output (ConvertTo-Json $obj -Depth 4 -Compress)
}

try {
  # Zeitfenster kommt als ISO-Zeitstempel von der App; ohne Angabe ab heute.
  if ($From -and $To) {
    $start = ([datetime]::Parse($From, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind)).ToLocalTime()
    $end = ([datetime]::Parse($To, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind)).ToLocalTime()
  } else {
    $start = (Get-Date).Date
    $end = $start.AddDays([Math]::Max(1, $DaysAhead)).AddHours(23).AddMinutes(59)
  }

  # Etwas vor dem Fenster mitnehmen, damit mehrtägige Termine, die vorher
  # begonnen haben, nicht verloren gehen. Genau gefiltert wird unten.
  $queryFrom = $start.AddDays(-2)

  $outlook = New-Object -ComObject Outlook.Application
  $items = $outlook.GetNamespace('MAPI').GetDefaultFolder(9).Items

  $items.Sort('[Start]')
  $items.IncludeRecurrences = $true

  # Outlook erwartet das Datum im Kurzformat der Regionseinstellungen. Erst die
  # lokale Kultur probieren, dann US-Format als Rückfall.
  $formats = @(
    { param($d) $d.ToString('g') },
    { param($d) $d.ToString('MM/dd/yyyy hh:mm tt', [Globalization.CultureInfo]::InvariantCulture) }
  )

  # Nur [Start] filtern: mit IncludeRecurrences liefert ein Filter über [End]
  # zusätzlich die Serien-Master und damit Duplikate ausserhalb des Fensters.
  $found = $null
  foreach ($fmt in $formats) {
    try {
      $filter = "[Start] >= '" + (& $fmt $queryFrom) + "' AND [Start] <= '" + (& $fmt $end) + "'"
      $found = $items.Restrict($filter)
      if ($null -ne $found) { break }
    } catch {
      $found = $null
    }
  }

  if ($null -eq $found) { throw 'Termine konnten nicht gefiltert werden (Datumsformat).' }

  $events = @()
  $seen = @{}
  $scanned = 0

  foreach ($appt in $found) {
    $scanned++
    if ($scanned -gt 600) { break } # Schutz gegen endlose Serien

    $s = [datetime]$appt.Start
    $e = [datetime]$appt.End

    if ($s -gt $end -or $e -lt $start) { continue }

    # Serien können dieselbe Instanz mehrfach liefern.
    $key = [string]$appt.GlobalAppointmentID + '|' + $s.ToString('o')
    if ($seen.ContainsKey($key)) { continue }
    $seen[$key] = $true

    # Organizer/RequiredAttendees & Co. gelten für Outlook als Adressdaten: Der
    # Object Model Guard wirft dafür bei jedem Lauf den "Zugriff erlauben?"-
    # Dialog. Das Feld wird im Board ohnehin nicht angezeigt, darum bleibt es
    # leer – so läuft die Abfrage ohne Rückfrage durch.
    $events += [pscustomobject]@{
      uid       = [string]$appt.GlobalAppointmentID
      summary   = [string]$appt.Subject
      location  = [string]$appt.Location
      organizer = ''
      allDay    = [bool]$appt.AllDayEvent
      start     = $s.ToString('o')
      end       = $e.ToString('o')
    }
  }

  # ConvertTo-Json macht aus einem Ein-Element-Array ein Objekt – Array erzwingen.
  Write-Result @{ ok = $true; items = @($events | Sort-Object start) }
} catch {
  Write-Result @{ ok = $false; error = $_.Exception.Message }
}
