# window.ps1 <pid> park|close: moves a test window to the second screen, or closes it the way its X button does.
param([int]$id, [string]$what)
$p = Get-Process -Id $id
for ($i = 0; $i -lt 50 -and $p.MainWindowHandle -eq 0; $i++) { Start-Sleep -Milliseconds 100; $p.Refresh() }
if ($what -eq 'close') { exit [int](-not $p.CloseMainWindow()) }
Add-Type -AssemblyName System.Windows.Forms
$screen = [System.Windows.Forms.Screen]::AllScreens | Where-Object { -not $_.Primary } | Select-Object -First 1
if (-not $screen) { exit 0 }
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int c, uint f);'
$at = $screen.WorkingArea
# 0x15: keep the size and the order, and do not take the focus.
[void][W.U]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, $at.X + 40, $at.Y + 40, 0, 0, 0x15)
