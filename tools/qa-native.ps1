# Helpers for testing what only Windows itself can show: the system file dialogs, a file dropped from Explorer and
# closing the window. Dot-source it, then call the functions; the app must be running (see tools/cdp.mjs).
#   . tools\qa-native.ps1
#   Send-AppKey 'Ctrl+KeyS'; Complete-FileDialog 'D:\out\test.kesit'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Native {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; public uint pad1; public uint pad2; }
  [StructLayout(LayoutKind.Explicit)] struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MOUSEINPUT mi; [FieldOffset(8)] public KEYBDINPUT ki; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  static void Mouse(uint flags) { var i = new INPUT[1]; i[0].type = 0; i[0].mi.flags = flags; SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); }
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  // Moves the pointer as a mouse would, so a drag out of Explorer starts.
  public static void Move(int x, int y) {
    var i = new INPUT[1]; i[0].type = 0; i[0].mi.flags = 0x8001;
    i[0].mi.dx = (int)Math.Round(x * 65535.0 / (GetSystemMetrics(0) - 1)); i[0].mi.dy = (int)Math.Round(y * 65535.0 / (GetSystemMetrics(1) - 1));
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Down() { Mouse(0x0002); }
  public static void Up() { Mouse(0x0004); }
  public static void Key(ushort vk) {
    var i = new INPUT[2]; i[0].type = 1; i[0].ki.vk = vk; i[1].type = 1; i[1].ki.vk = vk; i[1].ki.flags = 2;
    SendInput(2, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static uint PidAt(int x, int y) {
    POINT p; p.X = x; p.Y = y; uint pid; GetWindowThreadProcessId(GetAncestor(WindowFromPoint(p), 2), out pid); return pid;
  }
}
'@

$script:Cdp = Join-Path $PSScriptRoot 'cdp.mjs'
function Invoke-App([string]$mode, [string]$arg) {
  (& node --experimental-websocket --no-warnings $script:Cdp $mode $arg) -join "`n"
}
function Send-AppKey([string]$combo) { Invoke-App 'key' $combo | Out-Null }
# Runs the body of an async function in the app and returns its value as JSON on one line.
function Invoke-AppScript([string]$code) {
  $file = Join-Path $env:TEMP 'kesit-qa-eval.js'
  [IO.File]::WriteAllText($file, $code)
  ((Invoke-App 'evalfile' $file) -replace '\s*\n\s*', ' ')
}
function Get-App { Get-Process kesit -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }

# The file dialogs that the app has open right now.
function Get-FileDialogs {
  $app = Get-App
  if (-not $app) { return @() }
  $byProcess = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $app.Id)
  $all = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $byProcess)
  $main = [System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
  $owned = $main.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  @($all) + @($owned) | Where-Object { $_.Current.ClassName -eq '#32770' }
}

function Wait-FileDialog([int]$seconds = 8) {
  for ($i = 0; $i -lt $seconds * 5; $i++) {
    $found = @(Get-FileDialogs)
    if ($found.Count) { return $found }
    Start-Sleep -Milliseconds 200
  }
  return @()
}

# Types a path into the open file dialog and presses its Open or Save button.
function Complete-FileDialog([string]$path) {
  $dialog = @(Wait-FileDialog)[0]
  if (-not $dialog) { throw 'no file dialog appeared' }
  $edits = $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)))
  $edit = $edits | Where-Object { $_.Current.AutomationId -in '1001', '1148' } | Select-Object -First 1
  if (-not $edit) { throw 'the dialog has no file name box' }
  $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($path)
  $ok = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Children,
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1')))
  $ok.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  for ($i = 0; $i -lt 25 -and @(Get-FileDialogs).Count; $i++) { Start-Sleep -Milliseconds 200 }
}

# Drags a file out of an Explorer window onto the app with the real mouse. Lets go only over the app's own window.
function Send-FileDrop([string]$file) {
  $app = Get-App
  $folder = Split-Path $file
  $name = Split-Path $file -Leaf
  Start-Process explorer.exe $folder
  $explorer = $null
  for ($i = 0; $i -lt 40 -and -not $explorer; $i++) {
    Start-Sleep -Milliseconds 250
    $explorer = (New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.Document.Folder.Self.Path -eq $folder } | Select-Object -First 1
  }
  if (-not $explorer) { throw 'the Explorer window did not open' }
  $hwnd = [IntPtr]$explorer.HWND
  $top = [IntPtr](-1); $normal = [IntPtr](-2)
  $before = New-Object Native+RECT
  [Native]::GetWindowRect($app.MainWindowHandle, [ref]$before) | Out-Null
  try {
    [Native]::SetWindowPos($hwnd, $top, 0, 40, 700, 700, 0x0040) | Out-Null
    [Native]::SetWindowPos($app.MainWindowHandle, $top, 720, 40, 1100, 760, 0x0040) | Out-Null
    Start-Sleep -Milliseconds 900
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    $item = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
      (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $name)))
    if (-not $item) { throw "Explorer does not show $name" }
    $r = $item.Current.BoundingRectangle
    $x0 = [int]($r.X + [Math]::Min(40, $r.Width / 2)); $y0 = [int]($r.Y + $r.Height / 2)
    $x1 = 720 + 150; $y1 = 40 + 250
    [Native]::Move($x0, $y0); Start-Sleep -Milliseconds 300
    [Native]::Down(); Start-Sleep -Milliseconds 300
    for ($s = 1; $s -le 30; $s++) {
      [Native]::Move([int]($x0 + ($x1 - $x0) * $s / 30), [int]($y0 + ($y1 - $y0) * $s / 30))
      Start-Sleep -Milliseconds 30
    }
    [Native]::Move($x1 + 3, $y1 + 3); Start-Sleep -Milliseconds 500
    $over = [Native]::PidAt($x1 + 3, $y1 + 3)
    $webviews = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Select-Object -ExpandProperty ProcessId)
    if ($over -ne $app.Id -and $over -notin $webviews) { [Native]::Key(0x1B); Start-Sleep -Milliseconds 100 }
    [Native]::Up(); Start-Sleep -Milliseconds 500
    return ($over -eq $app.Id -or $over -in $webviews)
  } finally {
    [Native]::SetWindowPos($app.MainWindowHandle, $normal, $before.L, $before.T, $before.R - $before.L, $before.B - $before.T, 0x0040) | Out-Null
    $explorer.Quit()
  }
}
