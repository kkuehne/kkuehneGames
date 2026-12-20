# Hält Windows wach, solange der aufrufende Node-Prozess lebt.
# Wird von scripts/keep-awake.mjs gestartet und endet mit diesem Prozess.
# Keine Änderung an Energiesparplänen: der Request gilt nur für diesen Thread.

param(
    [Parameter(Mandatory = $true)][int]$ParentPid,
    [int]$RefreshSeconds = 20,
    [switch]$KeepDisplayOn
)

$ErrorActionPreference = 'Stop'

$signature = @'
using System;
using System.Runtime.InteropServices;

public static class ArenaAwake
{
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint SetThreadExecutionState(uint esFlags);

    private const uint ES_CONTINUOUS       = 0x80000000;
    private const uint ES_SYSTEM_REQUIRED  = 0x00000001;
    private const uint ES_DISPLAY_REQUIRED = 0x00000002;

    public static bool Hold(bool keepDisplayOn)
    {
        uint flags = ES_CONTINUOUS | ES_SYSTEM_REQUIRED | (keepDisplayOn ? ES_DISPLAY_REQUIRED : 0u);
        return SetThreadExecutionState(flags) != 0;
    }

    public static void Release()
    {
        SetThreadExecutionState(ES_CONTINUOUS);
    }
}
'@

Add-Type -TypeDefinition $signature -Language CSharp

$keepDisplayOn = $KeepDisplayOn.IsPresent

if (-not [ArenaAwake]::Hold($keepDisplayOn)) {
    Write-Output "[keep-awake] SetThreadExecutionState fehlgeschlagen - Standby bleibt aktiv."
    exit 1
}

$modus = if ($keepDisplayOn) { 'Standby und Bildschirm' } else { 'Standby' }
Write-Output "[keep-awake] $modus blockiert, solange Prozess $ParentPid laeuft."

try {
    while ($true) {
        Start-Sleep -Seconds $RefreshSeconds

        if (-not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) {
            Write-Output "[keep-awake] Prozess $ParentPid beendet - Standby wieder erlaubt."
            break
        }

        if (-not [ArenaAwake]::Hold($keepDisplayOn)) {
            Write-Output "[keep-awake] Halte-Request abgelehnt - beende."
            break
        }
    }
}
finally {
    [ArenaAwake]::Release()
}
