@echo off
chcp 65001 >nul
title Шашлык - учёт продаж (локально)
cd /d "%~dp0"
start "" http://localhost:3080
node server.js
pause
