@echo off
setlocal
title Install SARS Experiment 01 v2 to Desktop
set "SARS_INSTALL_SOURCE=%~dp0"
powershell.exe -NoLogo -NoProfile -Command "$ErrorActionPreference='Stop'; $src=[IO.Path]::GetFullPath($env:SARS_INSTALL_SOURCE).TrimEnd([char]92); $desk=[Environment]::GetFolderPath('Desktop'); if(-not $desk -or -not (Test-Path -LiteralPath $desk)){throw 'Windows Desktop folder not found.'}; $dest=Join-Path $desk 'SARS_Experiment_01_v2'; if($src -ne $dest){if(Test-Path -LiteralPath $dest){throw ('Destination already exists; nothing overwritten: '+$dest)}; New-Item -ItemType Directory -Path $dest | Out-Null; foreach($name in @('Experiment_App.py','README.md','requirements.txt','Run_Experiment_v2.bat','Install_to_Desktop_v2.bat','firmware')){Copy-Item -LiteralPath (Join-Path $src $name) -Destination $dest -Recurse}}; $shortcut=Join-Path $desk 'SARS Experiment 01 v2.lnk'; if(-not (Test-Path -LiteralPath $shortcut)){$shell=New-Object -ComObject WScript.Shell; $link=$shell.CreateShortcut($shortcut); $link.TargetPath=Join-Path $dest 'Run_Experiment_v2.bat'; $link.WorkingDirectory=$dest; $link.Description='SARS ratio-based QCM experiment v2'; $link.Save()}; Write-Host ('Installed at: '+$dest); Write-Host 'Use the SARS Experiment 01 v2 desktop shortcut to launch.'"
if errorlevel 1 (
  echo Installation did not complete. You may extract the V2 folder directly to Desktop instead.
  pause
  exit /b 1
)
pause
exit /b 0
