#!/bin/bash

set -Eeuo pipefail

###############################################################################
# Percorsi locali dei progetti
###############################################################################

BASE_PROJECT_PATH="$HOME/University/E-Campus/Tesi/LaureaMagistrale"

PACK_PROJECT="$BASE_PROJECT_PATH/installer-pack"
CORE_PROJECT="$BASE_PROJECT_PATH/progetto/my-house-server"
VISION_PROJECT="$BASE_PROJECT_PATH/progetto/my-house-door-bell"
MONITOR_PROJECT="$BASE_PROJECT_PATH/progetto/my-house-monitor"
DASHBOARD_PROJECT="$BASE_PROJECT_PATH/progetto/my-house-dashboard"
PWA_PROJECT="$BASE_PROJECT_PATH/progetto/my-house-pwa"
COMELIT_PROJECT="$BASE_PROJECT_PATH/progetto/liparios-comelit"

# Asset privati non versionati. Possono essere forniti da un percorso esterno
# senza modificare i repository sorgente.
COMELIT_CONFIG_SOURCE="${COMELIT_CONFIG_SOURCE:-$COMELIT_PROJECT/config/comelit-config.json}"
KNOWN_FACES_SOURCE="${KNOWN_FACES_SOURCE:-$VISION_PROJECT/data/known_faces}"

###############################################################################
# Configurazione deploy
###############################################################################

REMOTE_HOST="${REMOTE_HOST:-casa-lipari}"
REMOTE_DEPLOY_DIR="${REMOTE_DEPLOY_DIR:-/tmp/liparios-deploy}"

INSTALLER_SCRIPT="$PACK_PROJECT/lipari-os-installer.sh"

DEPLOY_VERSION=""

BUILD_DIR="$PACK_PROJECT/.deploy-build"
PACKAGE_DIR="$BUILD_DIR/package"

README_SOURCE="$PACK_PROJECT/readme.md"
README_PATH="$BUILD_DIR/readme.md"

EXPORT_DIR="${EXPORT_DIR:-}"

ZIP_NAME=""
ZIP_PATH=""

###############################################################################
# Funzioni comuni
###############################################################################

log() {
    printf '\n[%s] %s\n' "$(date '+%H:%M:%S')" "$1"
}

fail() {
    echo "ERRORE: $1" >&2
    exit 1
}

require_command() {
    local command_name="$1"

    if ! command -v "$command_name" >/dev/null 2>&1; then
        fail "comando richiesto non trovato: $command_name"
    fi
}

require_directory() {
    local directory="$1"

    if [[ ! -d "$directory" ]]; then
        fail "directory non trovata: $directory"
    fi
}

require_file() {
    local file="$1"

    if [[ ! -f "$file" ]]; then
        fail "file non trovato: $file"
    fi
}

increment_installer_patch_version() {
    local version_line
    local version_pattern
    local current_version
    local major_version
    local minor_version
    local patch_version
    local next_patch_version
    local next_version
    local temporary_file

    version_line="$(
        grep -E \
            "^[[:space:]]*VERSION[[:space:]]*=[[:space:]]*['\"][0-9]+\.[0-9]+\.[0-9]+['\"][[:space:]]*$" \
            "$INSTALLER_SCRIPT" \
            || true
    )"

    if [[ -z "$version_line" ]]; then
        fail "VERSION non trovata o non valida in: $INSTALLER_SCRIPT"
    fi

    if [[ "$version_line" == *$'\n'* ]]; then
        fail "sono presenti più definizioni di VERSION in: $INSTALLER_SCRIPT"
    fi

    version_pattern="^[[:space:]]*VERSION[[:space:]]*=[[:space:]]*['\"]([0-9]+)\.([0-9]+)\.([0-9]+)['\"][[:space:]]*$"

    if [[ ! "$version_line" =~ $version_pattern ]]; then
        fail "formato VERSION non valido in: $INSTALLER_SCRIPT"
    fi

    major_version="${BASH_REMATCH[1]}"
    minor_version="${BASH_REMATCH[2]}"
    patch_version="${BASH_REMATCH[3]}"
    current_version="${major_version}.${minor_version}.${patch_version}"
    next_patch_version=$((10#$patch_version + 1))
    next_version="${major_version}.${minor_version}.${next_patch_version}"

    temporary_file="$(
        mktemp "${TMPDIR:-/tmp}/liparios-installer-version.XXXXXX"
    )"

    if ! sed -E \
        "s/^[[:space:]]*VERSION[[:space:]]*=.*$/VERSION='$next_version'/" \
        "$INSTALLER_SCRIPT" \
        > "$temporary_file"; then
        rm -f "$temporary_file"
        fail "impossibile aggiornare VERSION in: $INSTALLER_SCRIPT"
    fi

    if ! cp "$temporary_file" "$INSTALLER_SCRIPT"; then
        rm -f "$temporary_file"
        fail "impossibile salvare VERSION in: $INSTALLER_SCRIPT"
    fi

    rm -f "$temporary_file"

    if ! grep -Fxq "VERSION='$next_version'" "$INSTALLER_SCRIPT"; then
        fail "verifica della nuova VERSION non riuscita: $next_version"
    fi

    DEPLOY_VERSION="$next_version"
    ZIP_NAME="liparios-installer-pack-${DEPLOY_VERSION}.zip"
    ZIP_PATH="$BUILD_DIR/$ZIP_NAME"

    log "Versione LipariOS aggiornata: $current_version -> $DEPLOY_VERSION"
}

copy_directory_contents() {
    local source_directory="$1"
    local destination_directory="$2"

    require_directory "$source_directory"

    mkdir -p "$destination_directory"
    cp -a "$source_directory/." "$destination_directory/"
}

copy_optional_directory() {
    local source_directory="$1"
    local destination_directory="$2"

    if [[ -d "$source_directory" ]]; then
        copy_directory_contents \
            "$source_directory" \
            "$destination_directory"
    fi
}

resolve_frontend_dist() {
    local dist_directory="$1"
    local project_name="$2"
    local index_file
    local index_count

    require_directory "$dist_directory"

    if [[ -f "$dist_directory/index.html" ]]; then
        printf '%s\n' "$dist_directory"
        return
    fi

    index_count="$(
        find "$dist_directory" \
            -type f \
            -name index.html \
            | wc -l \
            | tr -d ' '
    )"

    if [[ "$index_count" -eq 0 ]]; then
        fail "index.html non trovato nella build di $project_name: $dist_directory"
    fi

    if [[ "$index_count" -gt 1 ]]; then
        echo "Sono stati trovati più index.html nella build di $project_name:" >&2
        find "$dist_directory" -type f -name index.html >&2
        fail "impossibile determinare automaticamente la directory runtime di $project_name"
    fi

    index_file="$(
        find "$dist_directory" \
            -type f \
            -name index.html \
            | head -n 1
    )"

    dirname "$index_file"
}

reject_symbolic_links() {
    local directory="$1"
    local links

    links="$(find "$directory" -type l -print)"

    if [[ -n "$links" ]]; then
        echo "Link simbolici trovati nel pacchetto:" >&2
        echo "$links" >&2
        fail "i link simbolici non sono ammessi nel pacchetto di installazione"
    fi
}

validate_database_scripts() {
    local database_path="$BUILD_DIR/database-validation.sqlite"
    local scripts_directory
    local operation_name
    local sql_file
    local integrity_result
    local foreign_key_errors
    local missing_permission_references
    local duplicate_role_permissions

    rm -f \
        "$database_path" \
        "$database_path-shm" \
        "$database_path-wal"

    for scripts_directory in \
        "$PACK_PROJECT/database/schema" \
        "$PACK_PROJECT/database/data"; do
        require_directory "$scripts_directory"

        if [[ "$scripts_directory" == */schema ]]; then
            operation_name="creazione schema"
        else
            operation_name="popolamento"
        fi

        while IFS= read -r -d '' sql_file; do
            echo "$operation_name SQL locale: $sql_file"

            if ! sqlite3 -bail -cmd 'PRAGMA foreign_keys=ON;' \
                "$database_path" < "$sql_file"; then
                fail "errore durante $operation_name SQL locale: $sql_file"
            fi
        done < <(
            find "$scripts_directory" \
                -type f \
                -name '*.sql' \
                -print0 \
                | sort -z
        )
    done

    integrity_result="$(
        sqlite3 -bail "$database_path" 'PRAGMA integrity_check;'
    )"
    [[ "$integrity_result" == "ok" ]] \
        || fail "controllo integrità database locale fallito: $integrity_result"

    foreign_key_errors="$(
        sqlite3 -bail "$database_path" 'PRAGMA foreign_key_check;'
    )"
    [[ -z "$foreign_key_errors" ]] \
        || fail "foreign key non valide nel database locale: $foreign_key_errors"

    missing_permission_references="$(
        sqlite3 -bail "$database_path" '
            SELECT COUNT(*)
            FROM permissions_roles AS pr
            LEFT JOIN permissions AS p ON p.name = pr.permission
            WHERE p.name IS NULL;
        '
    )"
    [[ "$missing_permission_references" == "0" ]] \
        || fail "permessi dei ruoli non presenti nel catalogo: $missing_permission_references"

    duplicate_role_permissions="$(
        sqlite3 -bail "$database_path" '
            SELECT COUNT(*)
            FROM (
                SELECT role, permission
                FROM permissions_roles
                GROUP BY role, permission
                HAVING COUNT(*) > 1
            );
        '
    )"
    [[ "$duplicate_role_permissions" == "0" ]] \
        || fail "assegnazioni ruolo/permesso duplicate: $duplicate_role_permissions"

    rm -f \
        "$database_path" \
        "$database_path-shm" \
        "$database_path-wal"

    log "Schemi e popolamenti SQL verificati localmente"
}


request_export_directory() {
    local default_export_directory="/Volumes/LIPARIOS"
    local selected_directory

    if [[ -z "$EXPORT_DIR" ]]; then
        echo ""
        echo "Volumi attualmente disponibili:"
        find /Volumes \
            -mindepth 1 \
            -maxdepth 1 \
            -print

        echo ""
        read -r -p \
            "Percorso chiavetta [$default_export_directory]: " \
            selected_directory

        EXPORT_DIR="${selected_directory:-$default_export_directory}"
    fi

    require_directory "$EXPORT_DIR"

    if [[ ! -w "$EXPORT_DIR" ]]; then
        fail "directory di esportazione non scrivibile: $EXPORT_DIR"
    fi
}


cleanup_on_error() {
    local exit_code=$?

    echo "" >&2
    echo "Deploy interrotto con codice: $exit_code" >&2

    exit "$exit_code"
}

trap cleanup_on_error ERR

###############################################################################
# Controllo strumenti locali
###############################################################################

log "Controllo strumenti locali"

require_command node
require_command npm
require_command java
require_command ssh
require_command scp
require_command zip
require_command unzip
require_command find
require_command grep
require_command sed
require_command mktemp
require_command sort
require_command sqlite3

require_directory "$PACK_PROJECT"
require_file "$INSTALLER_SCRIPT"

require_directory "$CORE_PROJECT"
require_directory "$VISION_PROJECT"
require_directory "$MONITOR_PROJECT"
require_directory "$DASHBOARD_PROJECT"
require_directory "$PWA_PROJECT"
require_file "$PWA_PROJECT/scripts/stamp-build.mjs"
require_directory "$COMELIT_PROJECT/liparios"
require_file "$COMELIT_CONFIG_SOURCE"
require_directory "$KNOWN_FACES_SOURCE"

require_directory "$PACK_PROJECT/config"
require_directory "$PACK_PROJECT/database"
require_directory "$PACK_PROJECT/script"

require_file "$README_SOURCE"

request_export_directory

###############################################################################
# Preparazione area temporanea
###############################################################################

log "Preparazione area temporanea"

rm -rf "$BUILD_DIR"

mkdir -p \
    "$PACKAGE_DIR/apps/core/dist" \
    "$PACKAGE_DIR/apps/vision" \
    "$PACKAGE_DIR/apps/monitor" \
    "$PACKAGE_DIR/apps/dashboard" \
    "$PACKAGE_DIR/apps/pwa" \
    "$PACKAGE_DIR/config" \
    "$PACKAGE_DIR/database" \
    "$PACKAGE_DIR/script"

# Interrompe il deploy prima dell'incremento versione se uno schema o un seed
# non è eseguibile nello stesso ordine usato dall'installer remoto.
validate_database_scripts

# La versione viene incrementata soltanto dopo avere verificato che l'area di
# build possa essere rimossa e ricreata e che il database sia valido.
increment_installer_patch_version

###############################################################################
# Build Core Node.js
###############################################################################

log "Compilazione bundle Core"

cd "$CORE_PROJECT"

npm ci --include=dev
npm run build:bundle -- \
    --external:better-sqlite3 \
    --external:sharp

CORE_DIST="$CORE_PROJECT/dist"

require_directory "$CORE_DIST"
require_file "$CORE_DIST/index.js"

copy_directory_contents \
    "$CORE_DIST" \
    "$PACKAGE_DIR/apps/core/dist"

require_file "$CORE_PROJECT/package.json"
require_file "$CORE_PROJECT/package-lock.json"

if ! node -e \
    'const pkg = require(process.argv[1]); process.exit(pkg.devDependencies?.["@matter/main"] ? 0 : 1)' \
    "$CORE_PROJECT/package.json"; then
    fail "dipendenza di build @matter/main assente dal Core"
fi

cp \
    "$CORE_PROJECT/package.json" \
    "$CORE_PROJECT/package-lock.json" \
    "$PACKAGE_DIR/apps/core/"

CORE_SQL_COUNT=0

while IFS= read -r -d '' sql_file; do
    sql_relative_path="${sql_file#"$CORE_PROJECT/"}"
    sql_destination="$PACKAGE_DIR/apps/core/$sql_relative_path"

    mkdir -p "$(dirname "$sql_destination")"
    cp "$sql_file" "$sql_destination"

    CORE_SQL_COUNT=$((CORE_SQL_COUNT + 1))
done < <(
    find "$CORE_PROJECT/src" \
        -type f \
        -name '*.sql' \
        -print0
)

if (( CORE_SQL_COUNT == 0 )); then
    fail "nessun file SQL del Core trovato"
fi

require_file \
    "$PACKAGE_DIR/apps/core/src/modules/user/sql/get-user-by-access-token.sql"
require_file \
	"$PACKAGE_DIR/apps/core/src/modules/device/sql/ensure-device-persistence.sql"

if grep -Eq \
    'Could not (find module root|locate the bindings file)' \
    "$PACKAGE_DIR/apps/core/dist/index.js"; then
    fail "better-sqlite3 risulta ancora incorporato nel bundle Core"
fi

if ! grep -Fq \
    'require("better-sqlite3")' \
    "$PACKAGE_DIR/apps/core/dist/index.js"; then
    fail "better-sqlite3 non risulta esterno al bundle Core"
fi

if ! grep -Fq \
    'require("sharp")' \
    "$PACKAGE_DIR/apps/core/dist/index.js"; then
    fail "sharp non risulta esterno al bundle Core"
fi

if grep -Fq \
    'require("@matter/main")' \
    "$PACKAGE_DIR/apps/core/dist/index.js"; then
    fail "@matter/main risulta ancora esterno al bundle Core"
fi

if ! grep -Fq \
    'Released storage lock for' \
    "$PACKAGE_DIR/apps/core/dist/index.js"; then
    fail "il runtime Matter non risulta incorporato nel bundle Core"
fi

log "Bundle Core preparato correttamente"

###############################################################################
# Preparazione TV
###############################################################################

log "Preparazione TV"

HISENSE_CERTS_SOURCE="$CORE_PROJECT/certs/hisense-certs"
HISENSE_CERTS_DEST="$PACKAGE_DIR/apps/core/certs/hisense-certs"

require_directory "$HISENSE_CERTS_SOURCE"

mkdir -p "$HISENSE_CERTS_DEST"

for cert_file in \
    rcm_certchain_pem.cer \
    rcm_pem_privkey.pkcs8 \
    remote-ca.crt
do
    require_file "$HISENSE_CERTS_SOURCE/$cert_file"

    cp \
        "$HISENSE_CERTS_SOURCE/$cert_file" \
        "$HISENSE_CERTS_DEST/$cert_file"
done


###############################################################################
# Preparazione Vision
###############################################################################

log "Preparazione progetto Vision"

require_file "$VISION_PROJECT/requirements.txt"
require_directory "$VISION_PROJECT/src/liparios_vision"

cp \
    "$VISION_PROJECT/requirements.txt" \
    "$PACKAGE_DIR/apps/vision/requirements.txt"


copy_directory_contents \
    "$VISION_PROJECT/src/liparios_vision" \
    "$PACKAGE_DIR/apps/vision/liparios_vision"



copy_directory_contents \
    "$COMELIT_PROJECT/liparios" \
    "$PACKAGE_DIR/apps/vision/liparios"


# Directory runtime opzionali.
copy_optional_directory \
    "$VISION_PROJECT/config" \
    "$PACKAGE_DIR/apps/vision/config"

COMELIT_CONFIG_DESTINATION="$PACKAGE_DIR/apps/vision/config/comelit-config.json"

mkdir -p "$(dirname "$COMELIT_CONFIG_DESTINATION")"

cp \
    "$COMELIT_CONFIG_SOURCE" \
    "$COMELIT_CONFIG_DESTINATION"

copy_optional_directory \
    "$VISION_PROJECT/models" \
    "$PACKAGE_DIR/apps/vision/models"


copy_directory_contents \
    "$KNOWN_FACES_SOURCE" \
    "$PACKAGE_DIR/apps/vision/data/known_faces"



# File runtime opzionali presenti nella root del progetto Vision.
for runtime_file in \
    pyproject.toml \
    setup.py \
    setup.cfg \
    gunicorn.conf.py
do
    if [[ -f "$VISION_PROJECT/$runtime_file" ]]; then
        cp \
            "$VISION_PROJECT/$runtime_file" \
            "$PACKAGE_DIR/apps/vision/$runtime_file"
    fi
done

# Elimina cache Python accidentalmente copiate.
find "$PACKAGE_DIR/apps/vision" \
    -type d \
    \( \
        -name __pycache__ \
        -o -name .pytest_cache \
        -o -name .mypy_cache \
        -o -name .ruff_cache \
        -o -name '*.egg-info' \
    \) \
    -prune \
    -exec rm -rf {} +

find "$PACKAGE_DIR/apps/vision" \
    -type f \
    \( -name '*.pyc' -o -name '*.pyo' -o -name .DS_Store \) \
    -delete

reject_symbolic_links "$PACKAGE_DIR/apps/vision"

log "Progetto Vision preparato correttamente"

###############################################################################
# Build Monitor Spring Boot
###############################################################################

# log "Compilazione Monitor Spring Boot"

# cd "$MONITOR_PROJECT"

# il Monitor compila per Java 21 (come il server), mentre il JDK predefinito dell'iMac è il 17
# if [[ -x "$MONITOR_PROJECT/mvnw" ]]; then
#     JAVA_HOME="$(/usr/libexec/java_home -v 21)" "$MONITOR_PROJECT/mvnw" clean package -DskipTests
# elif [[ -x "$MONITOR_PROJECT/gradlew" ]]; then
#     "$MONITOR_PROJECT/gradlew" clean bootJar
# else
#     fail "Monitor senza mvnw o gradlew eseguibile"
# fi

# MONITOR_JAR="$(
#     find "$MONITOR_PROJECT" \
#         -type f \
#         \( -path '*/target/*.jar' -o -path '*/build/libs/*.jar' \) \
#         ! -name 'original-*.jar' \
#         ! -name '*-plain.jar' \
#         ! -name '*-sources.jar' \
#         ! -name '*-javadoc.jar' \
#         | head -n 1
# )"

# if [[ -z "$MONITOR_JAR" ]]; then
#     fail "JAR eseguibile del Monitor non trovato"
# fi

# cp \
#     "$MONITOR_JAR" \
#     "$PACKAGE_DIR/apps/monitor/liparios-monitor.jar"

# log "Monitor preparato correttamente"

###############################################################################
# Build Dashboard
###############################################################################

# log "Compilazione Dashboard"

# cd "$DASHBOARD_PROJECT"

# npm ci --include=dev
# npm run build

# DASHBOARD_BUILD_ROOT="$(
#     resolve_frontend_dist \
#         "$DASHBOARD_PROJECT/dist" \
#         "Dashboard"
# )"

# copy_directory_contents \
#     "$DASHBOARD_BUILD_ROOT" \
#     "$PACKAGE_DIR/apps/dashboard"

# require_file "$PACKAGE_DIR/apps/dashboard/index.html"

# log "Dashboard preparata correttamente"

###############################################################################
# Build PWA
###############################################################################

log "Compilazione PWA"

cd "$PWA_PROJECT"

npm ci --include=dev
PWA_OUTPUT_ROOT="$BUILD_DIR/pwa-dist"

npx ng build \
    --output-path "$PWA_OUTPUT_ROOT"

PWA_DIST_DIR="$PWA_OUTPUT_ROOT/browser" \
LIPARIOS_VERSION="$DEPLOY_VERSION" \
    node "$PWA_PROJECT/scripts/stamp-build.mjs"

PWA_BUILD_ROOT="$(
    resolve_frontend_dist \
        "$PWA_OUTPUT_ROOT" \
        "PWA"
)"

copy_directory_contents \
    "$PWA_BUILD_ROOT" \
    "$PACKAGE_DIR/apps/pwa"

require_file "$PACKAGE_DIR/apps/pwa/index.html"
require_file "$PACKAGE_DIR/apps/pwa/manifest.webmanifest"
require_file "$PACKAGE_DIR/apps/pwa/ngsw-worker.js"
require_file "$PACKAGE_DIR/apps/pwa/ngsw.json"
require_file "$PACKAGE_DIR/apps/pwa/pwa-version.json"
require_file "$PACKAGE_DIR/apps/pwa/icons/icon-192x192.png"
require_file "$PACKAGE_DIR/apps/pwa/icons/icon-512x512.png"

if ! grep -Fq \
    "\"version\": \"$DEPLOY_VERSION\"" \
    "$PACKAGE_DIR/apps/pwa/pwa-version.json"; then
    fail "la versione PWA non coincide con la versione LipariOS $DEPLOY_VERSION"
fi

log "PWA LipariOS $DEPLOY_VERSION preparata correttamente"

###############################################################################
# Copia configurazioni installer
###############################################################################

log "Copia configurazioni installer"

copy_directory_contents \
    "$PACK_PROJECT/config" \
    "$PACKAGE_DIR/config"

copy_directory_contents \
    "$PACK_PROJECT/database" \
    "$PACKAGE_DIR/database"

copy_directory_contents \
    "$PACK_PROJECT/script" \
    "$PACKAGE_DIR/script"

###############################################################################
# Verifica struttura del pacchetto
###############################################################################

log "Verifica struttura pacchetto"

require_file "$PACKAGE_DIR/apps/core/dist/index.js"
require_file "$PACKAGE_DIR/apps/core/package.json"
require_file "$PACKAGE_DIR/apps/core/package-lock.json"
require_file \
    "$PACKAGE_DIR/apps/core/src/modules/user/sql/get-user-by-access-token.sql"

require_file "$PACKAGE_DIR/apps/vision/requirements.txt"
require_directory "$PACKAGE_DIR/apps/vision/liparios_vision"
require_directory "$PACKAGE_DIR/apps/vision/liparios"
require_file "$PACKAGE_DIR/apps/vision/config/comelit-config.json"

# require_file "$PACKAGE_DIR/apps/monitor/liparios-monitor.jar"     TODO per quando avvi il progetto Java

# require_file "$PACKAGE_DIR/apps/dashboard/index.html"             TODO per quando avvi il progetto dashboard
require_file "$PACKAGE_DIR/apps/pwa/index.html"
require_file "$PACKAGE_DIR/apps/pwa/manifest.webmanifest"
require_file "$PACKAGE_DIR/apps/pwa/ngsw-worker.js"
require_file "$PACKAGE_DIR/apps/pwa/ngsw.json"
require_file "$PACKAGE_DIR/apps/pwa/pwa-version.json"
require_file "$PACKAGE_DIR/apps/pwa/icons/icon-192x192.png"
require_file "$PACKAGE_DIR/apps/pwa/icons/icon-512x512.png"

require_file "$PACKAGE_DIR/apps/core/certs/hisense-certs/rcm_certchain_pem.cer"
require_file "$PACKAGE_DIR/apps/core/certs/hisense-certs/rcm_pem_privkey.pkcs8"
require_file "$PACKAGE_DIR/apps/core/certs/hisense-certs/remote-ca.crt"

require_directory "$PACKAGE_DIR/config/systemd"
require_directory "$PACKAGE_DIR/config/nginx"
require_file "$PACKAGE_DIR/config/nginx/liparios.conf"

require_directory "$PACKAGE_DIR/database/schema"
require_directory "$PACKAGE_DIR/database/data"

require_directory "$PACKAGE_DIR/script"

reject_symbolic_links "$PACKAGE_DIR"

require_directory \
    "$PACKAGE_DIR/apps/vision/data/known_faces"


###############################################################################
# Creazione ZIP
###############################################################################

log "Creazione pacchetto ZIP"

rm -f "$ZIP_PATH"

cd "$PACKAGE_DIR"

zip -qr "$ZIP_PATH" \
    apps \
    config \
    database \
    script

require_file "$ZIP_PATH"

unzip -tq "$ZIP_PATH" >/dev/null

if ! unzip -Z1 \
    "$ZIP_PATH" \
    'apps/vision/liparios_vision/*' \
    >/dev/null 2>&1; then
    fail "il progetto Vision non è presente nello ZIP"
fi

if ! unzip -Z1 \
    "$ZIP_PATH" \
    'apps/vision/liparios/*' \
    >/dev/null 2>&1; then
    fail "il runtime Comelit non è presente nello ZIP"
fi

if ! unzip -Z1 \
    "$ZIP_PATH" \
    'apps/core/dist/index.js' \
    >/dev/null 2>&1; then
    fail "il bundle Core non è presente nello ZIP"
fi

if ! unzip -Z1 \
    "$ZIP_PATH" \
    'apps/core/package-lock.json' \
    >/dev/null 2>&1; then
    fail "il lockfile delle dipendenze Core non è presente nello ZIP"
fi

if ! unzip -Z1 \
    "$ZIP_PATH" \
    'apps/core/package.json' \
    >/dev/null 2>&1; then
    fail "il manifest delle dipendenze Core non è presente nello ZIP"
fi

if ! unzip -Z1 \
    "$ZIP_PATH" \
    'apps/core/src/modules/user/sql/get-user-by-access-token.sql' \
    >/dev/null 2>&1; then
    fail "i file SQL del Core non sono presenti nello ZIP"
fi

if ! unzip -Z1 \
    "$ZIP_PATH" \
    'apps/core/certs/hisense-certs/rcm_pem_privkey.pkcs8' \
    >/dev/null 2>&1; then
    fail "la chiave Hisense non è presente nello ZIP"
fi

if ! unzip -Z1 \
    "$ZIP_PATH" \
    'apps/pwa/pwa-version.json' \
    >/dev/null 2>&1; then
    fail "i metadati di versione della PWA non sono presenti nello ZIP"
fi

echo "Pacchetto generato:"
echo "$ZIP_PATH"


###############################################################################
# Preparazione readme
###############################################################################

log "Preparazione README"

cp \
    "$README_SOURCE" \
    "$README_PATH"

require_file "$README_PATH"



###############################################################################
# Copia nella chiavetta
###############################################################################

# log "Upload installer e pacchetto"
# read -rp "path di destinazione della cartella per file di installazione: " exportDir
cp \
    "$ZIP_PATH" \
    "$INSTALLER_SCRIPT" \
    "$README_PATH" \
    "$EXPORT_DIR/"

echo "File copiati in:"
echo "$EXPORT_DIR"

###############################################################################
# Preparazione server remoto
###############################################################################

# log "Preparazione directory remota"

# ssh -t "$REMOTE_HOST" \
#     "sudo rm -rf '$REMOTE_DEPLOY_DIR' &&
#      sudo mkdir -p '$REMOTE_DEPLOY_DIR' &&
#      sudo chown \"\$(id -u):\$(id -g)\" '$REMOTE_DEPLOY_DIR'"

###############################################################################
# Upload
###############################################################################

# log "Upload installer e pacchetto"

# scp \
#     "$ZIP_PATH" \
#     "$INSTALLER_SCRIPT" \
#     "$README_PATH" \
#     "$REMOTE_HOST:$REMOTE_DEPLOY_DIR/"

###############################################################################
# Installazione remota
###############################################################################

# log "Avvio installer remoto"

# REMOTE_INSTALLER="$REMOTE_DEPLOY_DIR/$(basename "$INSTALLER_SCRIPT")"

# ssh -t "$REMOTE_HOST" \
#     "chmod +x '$REMOTE_INSTALLER' &&
#      sudo '$REMOTE_INSTALLER'"


###############################################################################
# Fine
###############################################################################

log "Deploy LipariOS completato"
