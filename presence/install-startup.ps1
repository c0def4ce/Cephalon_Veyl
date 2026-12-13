param([switch]$Remove)

$startup = [Environment]::GetFolderPath("Startup")
$link = Join-Path $startup "Cephalon Veyl Rich Presence.lnk"

if ($Remove) {
  if (Test-Path $link) {
    Remove-Item $link
    Write-Host "Removed Cephalon Veyl Rich Presence from startup."
  } else {
    Write-Host "Cephalon Veyl Rich Presence is not in startup."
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
$shortcut.Description = "Cephalon Veyl Discord Rich Presence"
$shortcut.Save()

Write-Host "Cephalon Veyl Rich Presence will start with Windows."
Write-Host "Shortcut: $link"
