# Empacota a app "mysamsung", instala-a na TV Samsung e abre-a.
# Uso: duplo clique em "Instalar.cmd" (ou: powershell -File Instalar.ps1 [ip-da-tv])
# Requisitos: Tizen Studio em C:\tizen-studio, modo programador ligado na TV (com o IP deste PC).

$ErrorActionPreference = 'Stop'
$root  = $PSScriptRoot
$tvIp  = if ($args.Count -gt 0) { $args[0] } else { '192.168.1.230' }
$tv    = "${tvIp}:26101"
$tizen = 'C:\tizen-studio\tools\ide\bin\tizen.bat'
$sdb   = 'C:\tizen-studio\tools\sdb.exe'
$appId = 'MySmsngTv1.mysamsung'

function Fail($msg) {
    Write-Host ""
    Write-Host $msg -ForegroundColor Red
    Read-Host "Carrega em Enter para fechar"
    exit 1
}
function Step($msg) { Write-Host $msg -ForegroundColor Cyan }

if (-not (Test-Path $tizen)) { Fail "Não encontrei o Tizen Studio em C:\tizen-studio." }

# 1) certificado de autor (criado uma vez; a palavra-passe fica em .signing-password, fora do git)
$pwFile = Join-Path $root '.signing-password'
$p12 = 'C:\tizen-studio-data\keystore\author\mysamsung.p12'
if (-not (Test-Path $pwFile) -or -not (Test-Path $p12)) {
    Step "A criar o certificado de assinatura..."
    $pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 20 | ForEach-Object { [char]$_ })
    Set-Content $pwFile $pw -NoNewline
    & $tizen certificate -a mysamsung -p $pw -c PT -n mysamsung -f mysamsung | Out-Null
    & $tizen security-profiles add -n mysamsung -a $p12 -p $pw | Out-Null
    & $tizen cli-config "profiles.path=C:\tizen-studio-data\profile\profiles.xml" | Out-Null
}

# 2) ligar à TV
Step "A ligar à TV ($tv)..."
$out = & $sdb connect $tv 2>&1 | Out-String
if ($out -notmatch 'connected') {
    Fail "Não consegui ligar à TV em $tv.`nConfirma que a TV está ligada e que o modo programador está ativo com o IP deste PC."
}

# 3) empacotar (numa cópia, para o .wgt não ficar dentro da app)
Step "A empacotar..."
$build = Join-Path $root 'build'
if (Test-Path $build) { Remove-Item $build -Recurse -Force }
Copy-Item (Join-Path $root 'app') $build -Recurse

# endereço do "mysamsung Manager" (este PC, na placa de rede que chega à TV) — a app usa-o para ir buscar os links
$udp = New-Object System.Net.Sockets.Socket([System.Net.Sockets.AddressFamily]::InterNetwork, [System.Net.Sockets.SocketType]::Dgram, [System.Net.Sockets.ProtocolType]::Udp)
$udp.Connect($tvIp, 1900); $pcIp = $udp.LocalEndPoint.Address.ToString(); $udp.Dispose()
$serverUrl = "http://${pcIp}:8790"
Set-Content (Join-Path $build 'config.js') "window.MYSAMSUNG_SERVER = '$serverUrl';" -Encoding utf8
Write-Host "  servidor do PC: $serverUrl" -ForegroundColor DarkGray

& $tizen package -t wgt -s mysamsung -- $build | Out-Null
if (-not (Test-Path (Join-Path $build 'mysamsung.wgt'))) { Fail "O empacotamento falhou." }

# 4) instalar e abrir
Step "A instalar na TV..."
$out = & $tizen install -n mysamsung.wgt -s $tv -- $build 2>&1 | Out-String
if ($out -notmatch 'successfully installed') { Write-Host $out; Fail "A instalação falhou." }

Step "A abrir a app na TV..."
& $tizen run -p $appId -s $tv | Out-Null
Write-Host "Pronto: mysamsung está a correr na TV." -ForegroundColor Green
Start-Sleep 2
