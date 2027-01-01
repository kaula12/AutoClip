# AutoClip — ClipsAI + yt-dlp Setup Script (Windows PowerShell)
# Creates an isolated Python 3.10 environment at .\python\.venv and installs yt-dlp, ClipsAI, and WhisperX.

$ErrorActionPreference = "Stop"
$VenvDir = Join-Path $PSScriptRoot ".venv"

Write-Host "=== AutoClip: Setting up ClipsAI + yt-dlp Python 3.10 environment ===" -ForegroundColor Cyan

$conda = Get-Command conda -ErrorAction SilentlyContinue
if (-not $conda -and (Test-Path "$env:USERPROFILE\anaconda3\Scripts\conda.exe")) {
  $conda = "$env:USERPROFILE\anaconda3\Scripts\conda.exe"
}
if (-not $conda -and (Test-Path "$env:USERPROFILE\miniconda3\Scripts\conda.exe")) {
  $conda = "$env:USERPROFILE\miniconda3\Scripts\conda.exe"
}

if (-not (Test-Path (Join-Path $VenvDir "python.exe"))) {
  if ($conda) {
    Write-Host "Creating Python 3.10 Conda environment at $VenvDir..."
    & $conda create -p $VenvDir python=3.10 -y
  } else {
    Write-Host "Creating Python venv at $VenvDir..."
    py -3.10 -m venv $VenvDir
  }
}

$Py = Join-Path $VenvDir "python.exe"
& $Py -m pip install --upgrade pip setuptools wheel
& $Py -m pip install yt-dlp
& $Py -m pip install torch torchaudio torchvision --index-url https://download.pytorch.org/whl/cpu
& $Py -m pip install clipsai
& $Py -m pip install "whisperx @ git+https://github.com/m-bain/whisperx.git"
# On Windows, ensure python-magic-bin provides libmagic.dll (clipsai pulls Unix python-magic)
& $Py -m pip uninstall -y python-magic
& $Py -m pip install --force-reinstall python-magic-bin

Write-Host "Done! Verify with:" -ForegroundColor Green
Write-Host "  $VenvDir\python.exe $PSScriptRoot\clipsai_worker.py status"
