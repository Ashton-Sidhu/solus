





param(
  [string]$Add,
  [string]$Remove
)
$ErrorActionPreference = 'Stop'

$folder = if ($Add) { $Add } else { $Remove }
if (-not $folder) { throw 'Name a folder with -Add or -Remove.' }

function Same-Folder([string]$Left, [string]$Right) {
  $Left.Trim().Trim('"').TrimEnd('\', '/') -ieq $Right.Trim().Trim('"').TrimEnd('\', '/')
}

$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$current = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$entries = @($current -split ';' | Where-Object { $_.Trim() })
$present = @($entries | Where-Object { Same-Folder $_ $folder }).Count -gt 0

if ($Add) {
  if ($present) { exit 0 }
  $next = @($entries) + $folder
} else {
  if (-not $present) { exit 0 }
  $next = @($entries | Where-Object { -not (Same-Folder $_ $folder) })
}

$kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
if ($key.GetValueNames() -contains 'Path' -and $key.GetValueKind('Path') -eq 'String') {
  $kind = [Microsoft.Win32.RegistryValueKind]::String
}
$key.SetValue('Path', ($next -join ';'), $kind)

Add-Type -Namespace SolusPath -Name Env -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern System.IntPtr SendMessageTimeout(System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out System.UIntPtr lpdwResult);'
$result = [System.UIntPtr]::Zero
[void][SolusPath.Env]::SendMessageTimeout([System.IntPtr]0xffff, 0x1A, [System.UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$result)
