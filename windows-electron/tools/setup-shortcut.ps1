# Richtet Verknuepfungen fuer Dayboard ein (nur ASCII, da PS 5.1 ohne BOM als ANSI liest):
#  - Startmenue-Eintrag "Dayboard" (suchbar, von dort an die Taskleiste anheftbar)
#  - bestehende Taskleisten-Pins auf dieses Projekt bekommen Icon, Beschreibung
#    und die App-ID der laufenden App (hub.dayboard), damit sich Pin und
#    Fenster in der Taskleiste gruppieren.
# Ohne Admin-Rechte lauffaehig.

$ErrorActionPreference = 'Stop'

$project = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $project 'node_modules\electron\dist\electron.exe'
$icon = Join-Path $project 'assets\dayboard.ico'
$appId = 'hub.dayboard'

if (-not (Test-Path $electron)) { throw "electron.exe nicht gefunden - zuerst 'npm install' ausfuehren." }

# --- AUMID auf .lnk setzen (IPropertyStore, PKEY_AppUserModel_ID) -----------
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

namespace Dayboard {
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  public struct PropertyKey {
    public Guid fmtid;
    public uint pid;
    public PropertyKey(Guid f, uint p) { fmtid = f; pid = p; }
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct PropVariant {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public IntPtr pv;
  }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),
   InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPropertyStore {
    int GetCount(out uint count);
    int GetAt(uint index, out PropertyKey key);
    int GetValue(ref PropertyKey key, out PropVariant value);
    int SetValue(ref PropertyKey key, ref PropVariant value);
    int Commit();
  }

  [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
  public class ShellLinkCo { }

  public static class LnkAppId {
    public static void Set(string lnkPath, string appId) {
      object link = new ShellLinkCo();
      ((IPersistFile)link).Load(lnkPath, 0x00000002 /* STGM_READWRITE */);

      PropertyKey key = new PropertyKey(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5);
      PropVariant v = new PropVariant();
      v.vt = 31; // VT_LPWSTR
      v.pv = Marshal.StringToCoTaskMemUni(appId);

      IPropertyStore store = (IPropertyStore)link;
      int hr = store.SetValue(ref key, ref v);
      if (hr == 0) store.Commit();
      Marshal.FreeCoTaskMem(v.pv);

      ((IPersistFile)link).Save(lnkPath, true);
      Marshal.ReleaseComObject(link);
      if (hr != 0) throw new COMException("SetValue fehlgeschlagen", hr);
    }
  }
}
"@

$ws = New-Object -ComObject WScript.Shell

function Set-DayboardShortcut([string]$lnkPath) {
  $s = $ws.CreateShortcut($lnkPath)
  $s.TargetPath = $electron
  $s.Arguments = '"' + $project + '"'
  $s.WorkingDirectory = $project
  $s.IconLocation = "$icon,0"
  $s.Description = 'Dayboard - Tickets, Meetings, Todos'
  $s.Save()
  [Dayboard.LnkAppId]::Set($lnkPath, $appId)
}

# 1) Startmenue-Eintrag
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Dayboard.lnk'
Set-DayboardShortcut $startMenu
Write-Output "Startmenue: $startMenu"

# 2) Bestehende Taskleisten-Pins auf dieses Projekt aktualisieren
$pinDir = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
if (Test-Path $pinDir) {
  foreach ($lnk in Get-ChildItem $pinDir -Filter *.lnk) {
    $s = $ws.CreateShortcut($lnk.FullName)
    if ($s.TargetPath -like '*\electron\dist\electron.exe' -and $s.Arguments -like "*$(Split-Path $project -Leaf)*") {
      Set-DayboardShortcut $lnk.FullName
      Write-Output "Taskleisten-Pin aktualisiert: $($lnk.Name)"
    }
  }
}

Write-Output 'Fertig.'
