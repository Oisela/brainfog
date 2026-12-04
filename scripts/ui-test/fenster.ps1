# Moves the main window of a process off the visible desktop without activating it,
# so the test instance does not cover the user's screen. The page keeps rendering.
param([int]$ProcessId, [int]$X = -4000, [int]$Y = 0, [int]$Warte = 15)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class LernFenster {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  public static IntPtr Finde(uint pid) {
    IntPtr gefunden = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) {
        var sb = new System.Text.StringBuilder(256); GetWindowText(h, sb, 256);
        if (sb.ToString() == "Brainfog") { gefunden = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return gefunden;
  }
}
"@

$ende = (Get-Date).AddSeconds($Warte)
do {
  $h = [LernFenster]::Finde([uint32]$ProcessId)
  if ($h -ne [IntPtr]::Zero) {
    # SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE
    [void][LernFenster]::SetWindowPos($h, [IntPtr]::Zero, $X, $Y, 0, 0, 0x0001 -bor 0x0004 -bor 0x0010)
    Write-Output "Fenster $h nach ($X,$Y) verschoben"
    exit 0
  }
  Start-Sleep -Milliseconds 200
} while ((Get-Date) -lt $ende)
Write-Output "Fenster nicht gefunden"
exit 1
