@echo off
rem Run by Windows Task Scheduler every evening (see README, "Scheduling"). Appends to logs\mf-daily.log.
cd /d "%~dp0.."
if not exist logs mkdir logs
echo ---- %date% %time% >> logs\mf-daily.log
call npm run mf:daily >> logs\mf-daily.log 2>&1
