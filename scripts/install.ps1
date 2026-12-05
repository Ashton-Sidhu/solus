
















param(
  [switch]$Setup,
  [string]$Link = '',
  [string]$Address = '',
  [string]$CloudUrl = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

function Get-SolusTarget {
  $arch = $env:PROCESSOR_ARCHITEW6432
  if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
  switch ($arch) {
    'AMD64' { return 'win32-x64' }
    'ARM64' { throw 'Solus builds the Windows server for x64 only. Windows on ARM is not supported.' }
    default { throw "Unsupported architecture: $arch. Solus builds the Windows server for x64 only." }
  }
}

function Get-SolusVersion([string]$Repo) {
  if ($env:SOLUS_VERSION) { return $env:SOLUS_VERSION }
  $release = Invoke-RestMethod -UseBasicParsing -Uri "https://api.github.com/repos/$Repo/releases/latest"
  return ($release.tag_name -replace '^v', '')
}

function Assert-Sha256([string]$File, [string]$SumsFile, [string]$Artifact) {
  $expected = $null
  foreach ($line in Get-Content -LiteralPath $SumsFile) {
    $parts = $line.Trim() -split '\s+'
    if ($parts.Count -ge 2 -and $parts[1] -eq $Artifact) { $expected = $parts[0]; break }
  }
  if (-not $expected) { throw "SHA256SUMS did not contain $Artifact" }
  $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash
  if ($actual -ne $expected) { throw "Checksum mismatch for $Artifact (expected $expected, got $actual)" }
}


function Assert-Release([string]$Dir, [string]$Version) {
  $manifest = Get-Content -Raw -LiteralPath (Join-Path $Dir 'server-release.json') | ConvertFrom-Json
  if ($manifest.version -ne $Version) { throw 'Release version mismatch' }
  foreach ($file in @('bin\node.exe', 'bin\solus.cmd', 'libexec\server\standalone.js', 'libexec\cli\solus.js')) {
    if (-not (Test-Path -LiteralPath (Join-Path $Dir $file) -PathType Leaf)) { throw "The release has no $file" }
  }
  $printed = & (Join-Path $Dir 'bin\node.exe') (Join-Path $Dir 'libexec\cli\solus.js') --version
  if ($LASTEXITCODE -ne 0) { throw "The release CLI did not start (exit code $LASTEXITCODE)" }
  if ("$printed".Trim() -ne $Version) { throw "The release CLI reports version $printed, not $Version" }
}


function Set-CurrentVersion([string]$RuntimeDir, [string]$VersionDir) {
  $current = Join-Path $RuntimeDir 'current'
  $old = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
  if ($old) {
    if (-not ($old.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "$current is a folder, not a link. Remove it and run the installer again." }
    [IO.Directory]::Delete($current)
  }
  New-Item -ItemType Junction -Path $current -Target $VersionDir | Out-Null
}


function Write-Launcher([string]$BinDir, [string]$RuntimeDir, [bool]$IsDefaultRuntime) {
  $runtime = if ($IsDefaultRuntime) { '%LOCALAPPDATA%\solus\runtime' } else { $RuntimeDir.Replace('%', '%%') }
  $text = "@echo off`r`n" +
    "setlocal`r`n" +
    "if not defined SOLUS_RUNTIME_DIR set `"SOLUS_RUNTIME_DIR=$runtime`"`r`n" +
    "`"%SOLUS_RUNTIME_DIR%\current\bin\solus.cmd`" %*`r`n"
  New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
  [IO.File]::WriteAllText((Join-Path $BinDir 'solus.cmd'), $text, (New-Object Text.UTF8Encoding $false))
}



function Add-UserPath([string]$BinDir) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
  $userPath = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
  $entries = @()
  if ($userPath) { $entries = $userPath -split ';' | Where-Object { $_ } }
  $present = $entries | Where-Object { $_.TrimEnd('\') -eq $BinDir.TrimEnd('\') }
  if (-not $present) {
    $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
    if ($key.GetValueNames() -contains 'Path' -and $key.GetValueKind('Path') -eq 'String') {
      $kind = [Microsoft.Win32.RegistryValueKind]::String
    }
    $key.SetValue('Path', ((@($entries) + $BinDir) -join ';'), $kind)
    Add-Type -Namespace SolusInstall -Name Env -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern System.IntPtr SendMessageTimeout(System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out System.UIntPtr lpdwResult);'
    $result = [System.UIntPtr]::Zero
    [void][SolusInstall.Env]::SendMessageTimeout([System.IntPtr]0xffff, 0x1A, [System.UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$result)
    Write-Host ''
    Write-Host "Added $BinDir to your user PATH. Open a new terminal to use solus."
  }
  if (-not (($env:Path -split ';') | Where-Object { $_.TrimEnd('\') -eq $BinDir.TrimEnd('\') })) {
    $env:Path = "$BinDir;$env:Path"
  }
}


function Write-InstallProgress([string]$Line) {
  if ($env:SOLUS_INSTALL_PROGRESS) { Write-Host "solus-progress $Line" }
}

function Get-Archive([string]$Uri, [string]$OutFile) {
  if (-not $env:SOLUS_INSTALL_PROGRESS) {
    Invoke-WebRequest -UseBasicParsing -Uri $Uri -OutFile $OutFile
    return
  }
  Write-InstallProgress 'download 0'
  $response = [Net.HttpWebRequest]::Create($Uri).GetResponse()
  try {
    $total = $response.ContentLength
    $stream = $response.GetResponseStream()
    $file = [IO.File]::Create($OutFile)
    try {
      $buffer = New-Object byte[] 262144
      $done = 0
      $last = 0
      while (($read = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $file.Write($buffer, 0, $read)
        $done += $read
        if ($total -gt 0) {
          $percent = [int][Math]::Floor(100 * $done / $total)
          if ($percent -ne $last) { Write-InstallProgress "download $percent"; $last = $percent }
        }
      }
    } finally {
      $file.Close()
      $stream.Close()
    }
  } finally {
    $response.Close()
  }
}

function Invoke-SolusSetup([string]$BinDir) {
  $setupArgs = @('setup')
  if ($Link) { $setupArgs += @('--link', $Link) }
  if ($Address) { $setupArgs += @('--address', $Address) }
  if ($CloudUrl) { $setupArgs += @('--cloud-url', $CloudUrl) }
  Write-Host ''
  Write-InstallProgress 'setup'
  & (Join-Path $BinDir 'solus.cmd') @setupArgs
  if ($LASTEXITCODE -ne 0) { throw "solus setup failed (exit code $LASTEXITCODE)" }
}

function Install-Solus {
  $defaultRuntime = Join-Path $env:LOCALAPPDATA 'solus\runtime'
  $runtimeDir = if ($env:SOLUS_RUNTIME_DIR) { $env:SOLUS_RUNTIME_DIR } else { $defaultRuntime }
  $binDir = if ($env:SOLUS_BIN_DIR) { $env:SOLUS_BIN_DIR } else { Join-Path $env:USERPROFILE '.local\bin' }
  $repo = if ($env:SOLUS_RELEASE_REPO) { $env:SOLUS_RELEASE_REPO } else { 'Ashton-Sidhu/solus' }
  $runSetup = $Setup -or [bool]$Link

  if (Test-Path -LiteralPath (Join-Path $runtimeDir 'current')) {
    if (-not $runSetup) { throw 'Solus is already installed. Use solus update.' }
    Write-Host 'Solus is already installed.'
    Invoke-SolusSetup $binDir
    return
  }

  $target = Get-SolusTarget
  $version = Get-SolusVersion $repo
  if (-not $version) { throw 'Could not find a version to install. Set SOLUS_VERSION.' }
  if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid release version' }
  $artifact = "solus-server-$target.zip"

  $workDir = Join-Path ([IO.Path]::GetTempPath()) "solus-install-$([guid]::NewGuid())"
  New-Item -ItemType Directory -Path $workDir | Out-Null
  try {
    $archive = Join-Path $workDir $artifact
    $sums = Join-Path $workDir 'SHA256SUMS'
    if ($env:SOLUS_INSTALL_ARCHIVE) {
      if (-not $env:SOLUS_INSTALL_SHA256SUMS) { throw 'SOLUS_INSTALL_SHA256SUMS is required with SOLUS_INSTALL_ARCHIVE' }
      Copy-Item -LiteralPath $env:SOLUS_INSTALL_ARCHIVE -Destination $archive
      Copy-Item -LiteralPath $env:SOLUS_INSTALL_SHA256SUMS -Destination $sums
    } else {
      Write-Host "Downloading Solus $version ($target)..."
      Get-Archive "https://github.com/$repo/releases/download/v$version/$artifact" $archive
      Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$repo/releases/download/v$version/SHA256SUMS" -OutFile $sums
    }

    Assert-Sha256 $archive $sums $artifact

    $versionsDir = Join-Path $runtimeDir 'versions'
    $versionDir = Join-Path $versionsDir $version
    if (Test-Path -LiteralPath $versionDir) {
      Write-Host "Solus $version is already installed."
    } else {
      Write-InstallProgress 'unpack'
      $stageDir = Join-Path $versionsDir ".install-$PID"
      if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }
      New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
      try {
        Expand-Archive -LiteralPath $archive -DestinationPath $stageDir
        Assert-Release $stageDir $version
        Move-Item -LiteralPath $stageDir -Destination $versionDir
      } finally {
        if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }
      }
    }

    Set-CurrentVersion $runtimeDir $versionDir
    Write-Launcher $binDir $runtimeDir (-not $env:SOLUS_RUNTIME_DIR)
  } finally {
    Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
  }

  Write-Host ''
  Write-Host "Installed Solus $version to $versionDir"
  Write-Host "Launcher: $(Join-Path $binDir 'solus.cmd')"
  Add-UserPath $binDir
  if ($runSetup) {
    Invoke-SolusSetup $binDir
    return
  }
  Write-Host ''
  Write-Host 'Next: run `solus setup` to start the server at logon, or `solus start` to run it in this terminal.'
  Write-Host 'Then run `solus pair` and open the link or enter the code on each client.'
}

Install-Solus
