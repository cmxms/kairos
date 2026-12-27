$ErrorActionPreference='Stop'
$name='Kairos SPY Research Recorder'
if(Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue){throw 'Task already exists'}
$node=(Get-Command node.exe).Source
$action=New-ScheduledTaskAction -Execute $node -Argument ('"'+$PSScriptRoot+'\record.mjs"') -WorkingDirectory $PSScriptRoot
$trigger=New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At '08:25'
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 9) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew -WakeToRun
$principal=New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Principal $principal -Action $action -Trigger $trigger -Settings $settings
Get-ScheduledTaskInfo -TaskName $name | Select-Object NextRunTime
