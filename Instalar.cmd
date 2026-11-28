@echo off
rem Duplo clique: empacota a app mysamsung, instala-a na TV e abre-a.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Instalar.ps1" %*
