@echo off
chcp 65001 >nul
title Шашлык - учёт продаж (не закрывайте это окно)
cd /d "%~dp0"
net start MySQL90 >nul 2>&1
node publish.js
pause
