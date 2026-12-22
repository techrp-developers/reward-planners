@echo off
rem Run by Windows Task Scheduler every 10 minutes (see README, "Scheduling"). Appends to logs\mf-settle.log.
cd /d "%~dp0.."
if not exist logs mkdir logs
echo ---- %date% %time% >> logs\mf-settle.log
call npm run mf:settle >> logs\mf-settle.log 2>&1
