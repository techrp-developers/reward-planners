@echo off
rem Run by Windows Task Scheduler every morning (see README, "Scheduling"). Appends to logs\mf-remind.log.
cd /d "%~dp0.."
if not exist logs mkdir logs
echo ---- %date% %time% >> logs\mf-remind.log
call npm run mf:remind >> logs\mf-remind.log 2>&1
