param([switch]$Remove)

$startup = [Environment]::GetFolderPath("Startup")
$link = Join-Path $startup "ORDIS Rich Presence.lnk"

if ($Remove) {
  if (Test-Path $link) {
    Remove-Item $link
    Write-Host "Removed ORDIS Rich Presence from startup."
  } else {
    Write-Host "ORDIS Rich Presence is not in startup."
  }
  exit 0
}

$vbs = Join-Path $PSScriptRoot "start-hidden.vbs"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = "wscript.exe"
$shortcut.Arguments = '"' + $vbs + '"'
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.WindowStyle = 7
$shortcut.Description = "ORDIS Discord Rich Presence"
$shortcut.Save()

Write-Host "ORDIS Rich Presence will start with Windows."
Write-Host "Shortcut: $link"
