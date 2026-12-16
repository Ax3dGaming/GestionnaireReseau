# Installation du Gestionnaire Réseau V2 (Windows 10/11)
# Lancé par INSTALLER.bat : ne pas exécuter directement.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

function Titre($t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "    OK : $t" -ForegroundColor Green }
function Erreur($t) { Write-Host ""; Write-Host "ERREUR : $t" -ForegroundColor Red; Write-Host ""; exit 1 }

Write-Host "=================================================" -ForegroundColor Cyan
Write-Host "   Installation du Gestionnaire Réseau V2" -ForegroundColor Cyan
Write-Host "=================================================" -ForegroundColor Cyan
Write-Host "Dossier : $root"

if ($root -like "*.zip*" -or $root -like "$env:TEMP*" -or $root -like "*\AppData\Local\Temp\*") {
    Erreur ("Vous avez lancé l'installation depuis l'intérieur d'un fichier .zip, sans le décompresser. " +
            "Fermez cette fenêtre, faites un clic droit sur l'archive > 'Extraire tout...', " +
            "choisissez le dossier 'Documents', puis double-cliquez sur INSTALLER.bat dans le dossier extrait.")
}
if ($root -like "$env:ProgramFiles*" -or $root -like "${env:ProgramFiles(x86)}*") {
    Erreur "Ne placez pas ce dossier dans 'Program Files'. Déplacez-le dans 'Documents' puis relancez INSTALLER.bat."
}

function Find-Node {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd) {
        try {
            $major = [int](& node -p "process.versions.node.split('.')[0]" 2>$null)
            if ($major -ge 22) { return $cmd.Source }
        } catch {}
    }
    $cand = "$env:ProgramFiles\nodejs\node.exe"
    if (Test-Path $cand) {
        try {
            $major = [int](& $cand -p "process.versions.node.split('.')[0]" 2>$null)
            if ($major -ge 22) { return $cand }
        } catch {}
    }
    return $null
}

# 1. Node.js 24 LTS ----------------------------------------------------------
Titre "Recherche de Node.js (>= 22)"
$node = Find-Node
if (-not $node) {
    Write-Host "    Node.js n'est pas installé : installation automatique (quelques minutes)..."
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) {
        Start-Process "https://nodejs.org/fr/download"
        Erreur "Impossible d'installer Node.js automatiquement. Installez Node.js 24 LTS puis relancez INSTALLER.bat."
    }
    & winget install -e --id OpenJS.NodeJS.LTS --scope user --silent --accept-package-agreements --accept-source-agreements
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
    $node = Find-Node
    if (-not $node) {
        Erreur "Node.js n'a pas été détecté après installation. Redémarrez le PC puis relancez INSTALLER.bat."
    }
}
Ok "Node.js trouvé : $node"

# 2. pnpm & dépendances ------------------------------------------------------
Titre "Installation des composants (connexion Internet nécessaire la 1re fois)"
$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpm) {
    & corepack enable 2>$null
    $pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
}
if (-not $pnpm) {
    & npm install -g pnpm@10 --silent
}
& pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) {
    & pnpm install
    if ($LASTEXITCODE -ne 0) { Erreur "L'installation des dépendances a échoué. Vérifiez la connexion Internet." }
}
Ok "Dépendances installées"

Titre "Compilation de l'application"
& pnpm build
if ($LASTEXITCODE -ne 0) { Erreur "La compilation de l'application a échoué." }
Ok "Application compilée"

# 3. Fichier .env ------------------------------------------------------------
if (-not (Test-Path (Join-Path $root ".env"))) {
    Copy-Item (Join-Path $root ".env.example") (Join-Path $root ".env")
    Ok "Fichier .env créé depuis .env.example"
}

# 4. Raccourcis Windows ------------------------------------------------------
Titre "Création des raccourcis"
$ws = New-Object -ComObject WScript.Shell
$vbs = Join-Path $root "outils\lancer-cache.vbs"

function New-Shortcut($path, $args2) {
    $l = $ws.CreateShortcut($path)
    $l.TargetPath = "$env:SystemRoot\System32\wscript.exe"
    $l.Arguments = "`"$vbs`" $args2"
    $l.WorkingDirectory = $root
    $l.IconLocation = "$env:SystemRoot\System32\shell32.dll,18"
    $l.Description = "Gestionnaire Réseau V2 (routeur et switch Cisco)"
    $l.Save()
}

$desktop = [Environment]::GetFolderPath('Desktop')
New-Shortcut (Join-Path $desktop "Gestionnaire Réseau V2.lnk") ""
Ok "Icône 'Gestionnaire Réseau V2' ajoutée sur le Bureau"

$startup = [Environment]::GetFolderPath('Startup')
$startLnk = Join-Path $startup "Gestionnaire Réseau V2 (démarrage).lnk"
Write-Host ""
$rep = Read-Host "    Démarrer l'application automatiquement avec Windows ? (recommandé pour les sauvegardes quotidiennes) [O/n]"
if ($rep -eq '' -or $rep -match '^[oOyY]') {
    New-Shortcut $startLnk "--no-browser"
    Ok "Démarrage automatique activé"
} else {
    if (Test-Path $startLnk) { Remove-Item $startLnk -Force }
    Ok "Pas de démarrage automatique"
}

# 5. Lancement ---------------------------------------------------------------
Titre "Installation terminée !"
Write-Host "    L'application va s'ouvrir dans votre navigateur (http://localhost:8765)."
Start-Process -FilePath "$env:SystemRoot\System32\wscript.exe" -ArgumentList "`"$vbs`"" -WorkingDirectory $root
Start-Sleep -Seconds 2
