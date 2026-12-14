#!/bin/bash

# nota informativa
# lipari-os é il nome del sistema
# utente del sistema HOUSE_HOME="/home/house"
# l'installer crea le cartella a partire dal path HOUSE_HOME
# l ínstaller crea delle cartelle nel path LIPARI_OS="/opt/liparios"

VERSION='2.3.58'
NODE_VERSION='24.18.0'
HOUSE_HOME='/home/house'
LIPARI_OS='/opt/liparios'
NODE_RUNTIME_HOME="$LIPARI_OS/runtime/node"
NODE_BINARY="$NODE_RUNTIME_HOME/bin/node"
NPM_BINARY="$NODE_RUNTIME_HOME/bin/npm"
LOG_DIRECTORY_MARKER='.liparios-managed-log-directory'
set -Eeuo pipefail



# TODO al posto dell'orario si deve usare la differenza di tempo dall'avvio
log() {
    printf '\n[%s] %s\n' "$(date '+%H:%M:%S')" "$1"
}

fail() {
    echo "ERRORE: $1" >&2
    exit 1
}

require_command() {
    local command_name="$1"
    command -v "$command_name" >/dev/null 2>&1 || fail "comando richiesto non trovato: $command_name"
}

require_file() {
    local file="$1"
    [[ -f "$file" ]] || fail "file non trovato: $file"
}

require_directory() {
    local directory="$1"
    [[ -d "$directory" ]] || fail "directory non trovata: $directory"
}

normalize_log_path() {
    local path="$1"

    while [[ "$path" != "/" && "$path" == */ ]]; do
        path="${path%/}"
    done

    printf '%s\n' "$path"
}

validate_log_path() {
    local path="$1"

    [[ -n "$path" ]] || fail "il percorso dei log non può essere vuoto"
    [[ "$path" == /* ]] || fail "il percorso dei log deve essere assoluto: $path"
    [[ "$path" =~ ^/[A-Za-z0-9._/-]+$ ]] \
        || fail "il percorso dei log contiene caratteri non supportati: $path"

    case "/${path#/}/" in
        *//*|*/./*|*/../*)
            fail "il percorso dei log non è normalizzato: $path"
            ;;
    esac

    case "$path" in
        /|/bin|/boot|/dev|/etc|/home|/lib|/lib64|/media|/mnt|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/var|"$HOUSE_HOME"|"$LIPARI_OS"|"$LIPARI_OS"/*|/opt/liparios_older|/opt/liparios_older/*|"$HOUSE_HOME/core"|"$HOUSE_HOME/core"/*|"$HOUSE_HOME/vision"|"$HOUSE_HOME/vision"/*|"$HOUSE_HOME/dashboard"|"$HOUSE_HOME/dashboard"/*|"$HOUSE_HOME/pwa"|"$HOUSE_HOME/pwa"/*|"$HOUSE_HOME/monitor"|"$HOUSE_HOME/monitor"/*)
            fail "percorso dei log non consentito perché troppo ampio o riservato: $path"
            ;;
    esac
}

validate_distinct_log_paths() {
    local old_path="$1"
    local new_path="$2"

    [[ "$old_path" == "$new_path" ]] && return 0

    if [[ "$old_path" == "$new_path/"* || "$new_path" == "$old_path/"* ]]; then
        fail "il vecchio e il nuovo percorso dei log non possono contenersi a vicenda: $old_path, $new_path"
    fi
}

wait_for_service_http() {
    local service_name="$1"
    local url="$2"
    local timeout_seconds="${3:-60}"
    local retry_interval_seconds="${4:-2}"
    local deadline=$((SECONDS + timeout_seconds))

    while ((SECONDS < deadline)); do
        if systemctl is-active --quiet "$service_name" &&
            curl \
                --fail \
                --silent \
                --output /dev/null \
                --connect-timeout 1 \
                --max-time 2 \
                "$url"; then
            return 0
        fi

        sleep "$retry_interval_seconds"
    done

    return 1
}

# tabelle da non ricopiare dal database precedente: popolate dagli script di
# installazione oppure rimosse dallo schema (device_registry, person_vision_asset,
# devices_events_timers sostituita da device_event_timer_action),
# che nei database vecchi esistono ancora e bloccherebbero il ripristino
is_restore_excluded_table() {
    local table_name="$1"

    case "$table_name" in
		system_status|configurations|permissions|roles|permissions_roles|profiles_roles|emoj|category_devices|devices_types|devices_usages|devices_catalog_icons|action_types|actions|device_registry|person_vision_asset|devices_events_timers)
            return 0
            ;;
        *)
            return 1
            ;;
    esac
}

generate_restore_data_sql() {
    local source_database="$1"
    local target_database="$2"
    local output_file="$3"
    local table_name
    local column_name
    local column_list
    local target_table_exists
    local target_column_exists
    local profiles_roles_exists
    local escaped_source_database

    require_file "$source_database"
    require_file "$target_database"

    escaped_source_database="${source_database//\'/\'\'}"

    printf '%s\n' \
        '.bail on' \
        'PRAGMA foreign_keys=OFF;' \
        "ATTACH DATABASE '$escaped_source_database' AS previous;" \
        'BEGIN IMMEDIATE;' \
        > "$output_file"

    while IFS= read -r table_name; do
        [[ "$table_name" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] \
            || fail "nome tabella non valido durante il salvataggio: $table_name"

        if is_restore_excluded_table "$table_name"; then
            log "Tabella esclusa dal recupero automatico: $table_name"
            continue
        fi

        target_table_exists="$(
            sqlite3 "$target_database" \
                "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = '$table_name';"
        )"

        [[ "$target_table_exists" == "1" ]] \
            || fail "la tabella precedente $table_name non esiste nel nuovo schema"

        column_list=""
        while IFS= read -r column_name; do
            [[ "$column_name" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] \
                || fail "nome colonna non valido durante il salvataggio: $table_name.$column_name"

            target_column_exists="$(
                sqlite3 "$target_database" \
                    "SELECT count(*) FROM pragma_table_info('$table_name') WHERE name = '$column_name';"
            )"

            if [[ "$target_column_exists" == "1" ]]; then
                if [[ -n "$column_list" ]]; then
                    column_list+=", "
                fi
                column_list+="\"$column_name\""
            fi
        done < <(
            sqlite3 "$source_database" \
                "SELECT name FROM pragma_table_info('$table_name') ORDER BY cid;"
        )

        [[ -n "$column_list" ]] \
            || fail "nessuna colonna compatibile per il recupero della tabella $table_name"

        log "Salvataggio dati della tabella: $table_name ($column_list)"

        printf 'INSERT INTO "%s" (%s) SELECT %s FROM previous."%s";\n' \
            "$table_name" \
            "$column_list" \
            "$column_list" \
            "$table_name" \
            >> "$output_file"
    done < <(
        sqlite3 "$source_database" '
            SELECT name
            FROM sqlite_schema
            WHERE type = '\''table'\''
              AND name NOT LIKE '\''sqlite_%'\''
            ORDER BY name;
        '
    )

    profiles_roles_exists="$(
        sqlite3 "$source_database" '
            SELECT count(*)
            FROM sqlite_schema
            WHERE type = '\''table'\''
              AND name = '\''profiles_roles'\'';
        '
    )"

    if [[ "$profiles_roles_exists" == "1" ]]; then
        log "Salvataggio relazioni profili-ruoli senza identificativi precedenti"

        printf '%s\n' \
            'INSERT INTO profiles_roles(role, profile)' \
            'SELECT DISTINCT previous_roles.role, previous_roles.profile' \
            'FROM previous.profiles_roles previous_roles' \
            'WHERE NOT EXISTS (' \
            '    SELECT 1 FROM profiles_roles current_roles' \
            '    WHERE current_roles.role = previous_roles.role' \
            '      AND current_roles.profile = previous_roles.profile' \
            ');' \
            >> "$output_file"
    fi

    printf '%s\n' \
        'COMMIT;' \
        'DETACH DATABASE previous;' \
        'PRAGMA foreign_keys=ON;' \
        >> "$output_file"

    chmod 600 "$output_file"
}

validate_device_taxonomy_restore() {
    local source_database="$1"
    local target_database="$2"
    local escaped_source_database
    local devices_table_exists
    local usage_column_exists
    local invalid_types
    local invalid_usages

    require_file "$source_database"
    require_file "$target_database"

    devices_table_exists="$(
        sqlite3 "$source_database" \
            "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'devices';"
    )"

    [[ "$devices_table_exists" == "1" ]] || return 0

    escaped_source_database="${source_database//\'/\'\'}"
    invalid_types="$(
        sqlite3 -separator ', ' "$target_database" \
            "ATTACH DATABASE '$escaped_source_database' AS previous;
             SELECT group_concat(quote(type_value), ', ')
             FROM (
                 SELECT DISTINCT CAST(previous_devices.type AS TEXT) AS type_value
                 FROM previous.devices previous_devices
                 WHERE previous_devices.type IS NOT NULL
                   AND NOT EXISTS (
                       SELECT 1
                       FROM devices_types current_type
                       WHERE current_type.id = CAST(previous_devices.type AS TEXT)
                   )
                 ORDER BY type_value
             );"
    )"

    [[ -z "$invalid_types" ]] || fail \
        "ripristino dispositivi non compatibile: tipi assenti nella nuova tassonomia: $invalid_types"

    usage_column_exists="$(
        sqlite3 "$source_database" \
            "SELECT count(*) FROM pragma_table_info('devices') WHERE name = 'usage';"
    )"

    [[ "$usage_column_exists" == "1" ]] || return 0

    invalid_usages="$(
        sqlite3 -separator ', ' "$target_database" \
            "ATTACH DATABASE '$escaped_source_database' AS previous;
             SELECT group_concat(quote(usage_value), ', ')
             FROM (
                 SELECT DISTINCT CAST(previous_devices.usage AS TEXT) AS usage_value
                 FROM previous.devices previous_devices
                 WHERE previous_devices.usage IS NOT NULL
                   AND NOT EXISTS (
                       SELECT 1
                       FROM devices_usages current_usage
                       WHERE current_usage.id = CAST(previous_devices.usage AS TEXT)
                   )
                 ORDER BY usage_value
             );"
    )"

    [[ -z "$invalid_usages" ]] || fail \
        "ripristino dispositivi non compatibile: usi assenti nella nuova tassonomia: $invalid_usages"
}

run_database_scripts() {
    local database_path="$1"
    local scripts_directory="$2"
    local operation_name="$3"
    local sql_file

    require_directory "$scripts_directory"

    while IFS= read -r -d '' sql_file; do
        echo "$operation_name: $sql_file"
        sqlite3 -bail -cmd 'PRAGMA foreign_keys=ON;' "$database_path" < "$sql_file" \
            || fail "errore durante $operation_name: $sql_file"
    done < <(
        find "$scripts_directory" \
            -type f \
            -name '*.sql' \
            -print0 \
            | sort -z
    )
}

validate_database() {
    local database_path="$1"
    local integrity_result
    local foreign_key_errors

    require_file "$database_path"

    integrity_result="$(
        sqlite3 -bail "$database_path" 'PRAGMA integrity_check;'
    )"

    [[ "$integrity_result" == "ok" ]] \
        || fail "controllo integrità database fallito: $integrity_result"

    foreign_key_errors="$(
        sqlite3 -bail "$database_path" 'PRAGMA foreign_key_check;'
    )"

    [[ -z "$foreign_key_errors" ]] \
        || fail "rilevate relazioni non valide nel database: $foreign_key_errors"
}

copy_directory_contents_dereferenced() {
    local source_directory="$1"
    local destination_directory="$2"

    require_directory "$source_directory"

    mkdir -p "$destination_directory"

    cp -aL \
        "$source_directory/." \
        "$destination_directory/"
}

install_node_runtime() {
    local runtime_home="$1"
    local node_version="$2"
    local machine_architecture
    local node_architecture
    local archive_name
    local download_base
    local temporary_directory
    local archive_path
    local checksums_path
    local expected_checksum
    local actual_checksum
    local extracted_directory

    [[ "$runtime_home" == "/opt/liparios/runtime/node" ]] \
        || fail "percorso runtime Node.js non valido: $runtime_home"

    machine_architecture="$(uname -m)"

    case "$machine_architecture" in
        x86_64|amd64)
            node_architecture="x64"
            ;;
        aarch64|arm64)
            node_architecture="arm64"
            ;;
        *)
            fail "architettura non supportata dal runtime Node LipariOS: $machine_architecture"
            ;;
    esac

    archive_name="node-v${node_version}-linux-${node_architecture}.tar.xz"
    download_base="https://nodejs.org/dist/v${node_version}"
    temporary_directory="$(
        mktemp -d "${TMPDIR:-/tmp}/liparios-node.XXXXXX"
    )"
    archive_path="$temporary_directory/$archive_name"
    checksums_path="$temporary_directory/SHASUMS256.txt"
    extracted_directory="$temporary_directory/node-v${node_version}-linux-${node_architecture}"

    log "Download runtime Node.js v$node_version per $node_architecture"

    curl \
        --fail \
        --silent \
        --show-error \
        --location \
        "$download_base/$archive_name" \
        --output "$archive_path"

    curl \
        --fail \
        --silent \
        --show-error \
        --location \
        "$download_base/SHASUMS256.txt" \
        --output "$checksums_path"

    expected_checksum="$(
        awk -v archive="$archive_name" \
            '$2 == archive { print $1; exit }' \
            "$checksums_path"
    )"

    [[ "$expected_checksum" =~ ^[0-9a-f]{64}$ ]] \
        || fail "checksum ufficiale Node.js non trovato per $archive_name"

    actual_checksum="$(
        sha256sum "$archive_path" | awk '{ print $1 }'
    )"

    [[ "$actual_checksum" == "$expected_checksum" ]] \
        || fail "checksum non valido per il runtime Node.js"

    tar -xJf "$archive_path" -C "$temporary_directory"

    [[ -x "$extracted_directory/bin/node" ]] \
        || fail "binario Node.js non trovato dopo l'estrazione"

    mkdir -p "$(dirname "$runtime_home")"
    rm -rf "$runtime_home"
    mv "$extracted_directory" "$runtime_home"
    chown -R root:root "$runtime_home"

    rm -rf "$temporary_directory"

    "$runtime_home/bin/node" --version
    log "Runtime Node.js LipariOS installato in $runtime_home"
}

# controllo se si lancia il comando con sudo
if [[ $EUID -ne 0 ]]; then
    echo "ERRORE: eseguire l'installer con sudo." >&2
    exit 1
fi


liparios_header() {
    local cols
    cols="$(tput cols 2>/dev/null || printf '120')"

    while IFS= read -r line; do
        local len=${#line}

        if [ $len -ge $cols ]; then
            echo "$line"
        else
            local padding=$(( (cols - len) / 2 ))
            printf "%*s%s\n" $padding "" "$line"
        fi
    done << "EOF"
 █████       █████ ███████████    █████████   ███████████   █████               ███████     █████████ 
░░███       ░░███ ░░███░░░░░███  ███░░░░░███ ░░███░░░░░███ ░░███              ███░░░░░███  ███░░░░░███
 ░███        ░███  ░███    ░███ ░███    ░███  ░███    ░███  ░███             ███     ░░███░███    ░░░ 
 ░███        ░███  ░██████████  ░███████████  ░██████████   ░███  ██████████░███      ░███░░█████████ 
 ░███        ░███  ░███░░░░░░   ░███░░░░░███  ░███░░░░░███  ░███ ░░░░░░░░░░ ░███      ░███ ░░░░░░░░███
 ░███      █ ░███  ░███         ░███    ░███  ░███    ░███  ░███            ░░███     ███  ███    ░███
 ███████████ █████ █████        █████   █████ █████   █████ █████            ░░░███████░  ░░█████████ 
░░░░░░░░░░░ ░░░░░ ░░░░░        ░░░░░   ░░░░░ ░░░░░   ░░░░░ ░░░░░               ░░░░░░░     ░░░░░░░░░  
EOF
}




echo ''
echo ''
echo ''
liparios_header
echo ''
echo 'version '$VERSION


echo ''
echo ''
echo ''



configure_nginx() {

    log "Configurazione Nginx"

    require_file "$NGINX_TEMPLATE"

    mkdir -p \
        /etc/nginx/sites-available \
        /etc/nginx/sites-enabled \
        /var/log/nginx/liparios \
        "$NGINX_EXTRA_DIRECTORY" \
        "$SSL_DIRECTORY"

    chmod 750 /var/log/nginx/liparios

    # la directory dei processi aggiuntivi viene soltanto creata: il suo
    # contenuto è gestito manualmente (vedere how-add-new-process.info)
    chmod 755 "$NGINX_EXTRA_DIRECTORY"

    create_ssl_certificate

    disable_conflicting_nginx_sites

    sed \
        -e "s|__SERVER_NAME__|$SERVER_NAME|g" \
        -e "s|__CORE_PORT__|$CORE_PORT|g" \
        -e "s|__MONITOR_PORT__|$MONITOR_PORT|g" \
        -e "s|__VISION_PORT__|$VISION_PORT|g" \
        -e "s|__HOUSE_HOME__|$HOUSE_HOME|g" \
        -e "s|__NGINX_EXTRA_DIRECTORY__|$NGINX_EXTRA_DIRECTORY|g" \
        -e "s|__SSL_CERTIFICATE__|$SSL_CERTIFICATE|g" \
        -e "s|__SSL_CERTIFICATE_KEY__|$SSL_CERTIFICATE_KEY|g" \
        "$NGINX_TEMPLATE" \
        > "$NGINX_SITE_AVAILABLE"

    chmod 644 "$NGINX_SITE_AVAILABLE"

    rm -f /etc/nginx/sites-enabled/default

    ln -sfn \
        "$NGINX_SITE_AVAILABLE" \
        "$NGINX_SITE_ENABLED"

    nginx -t \
        || fail "configurazione Nginx non valida: controllare anche i processi aggiuntivi in $NGINX_EXTRA_DIRECTORY"

    systemctl enable nginx
    systemctl restart nginx

    log "Nginx configurato correttamente"
}


disable_conflicting_nginx_sites() {
    local enabled_site
    local site_config
    local backup_directory=""

    for enabled_site in /etc/nginx/sites-enabled/*; do
        [[ -e "$enabled_site" || -L "$enabled_site" ]] || continue

        if [[ "$(basename "$enabled_site")" == "$NGINX_SITE_NAME" ]]; then
            continue
        fi

        site_config="$(readlink -f "$enabled_site" 2>/dev/null || true)"
        [[ -f "$site_config" ]] || continue

        if ! awk -v expected_server_name="$SERVER_NAME" '
            /^[[:space:]]*#/ {
                next
            }

            /^[[:space:]]*server_name[[:space:]]/ {
                line = $0
                sub(/#.*/, "", line)
                gsub(/;/, " ", line)
                field_count = split(line, fields, /[[:space:]]+/)

                for (field_index = 2; field_index <= field_count; field_index++) {
                    if (fields[field_index] == expected_server_name) {
                        found = 1
                    }
                }
            }

            END {
                exit(found ? 0 : 1)
            }
        ' "$site_config"; then
            continue
        fi

        if [[ -z "$backup_directory" ]]; then
            backup_directory="/etc/nginx/sites-disabled/liparios-$(date '+%Y%m%d%H%M%S')"
            mkdir -p "$backup_directory"
        fi

        mv "$enabled_site" "$backup_directory/"
        log "Sito Nginx in conflitto disabilitato: $enabled_site"
    done

    if [[ -n "$backup_directory" ]]; then
        set_manifest_value "NGINX_DISABLED_SITES_DIR" "$backup_directory"
        log "Configurazioni Nginx disabilitate conservate in $backup_directory"
    fi
}


create_ssl_certificate() {

    local letsencrypt_certificate
    local letsencrypt_key

    letsencrypt_certificate="/etc/letsencrypt/live/$SERVER_NAME/fullchain.pem"
    letsencrypt_key="/etc/letsencrypt/live/$SERVER_NAME/privkey.pem"

    if [[ -f "$letsencrypt_certificate" && -f "$letsencrypt_key" ]]; then

        log "Utilizzo certificato Let's Encrypt esistente"

        SSL_CERTIFICATE="$letsencrypt_certificate"
        SSL_CERTIFICATE_KEY="$letsencrypt_key"

        return
    fi

    if [[ -f "$SSL_CERTIFICATE" && -f "$SSL_CERTIFICATE_KEY" ]]; then

        log "Utilizzo certificato LipariOS esistente"

        return
    fi

    log "Generazione certificato self-signed LipariOS"

    openssl req \
        -x509 \
        -nodes \
        -newkey rsa:4096 \
        -sha256 \
        -days 825 \
        -keyout "$SSL_CERTIFICATE_KEY" \
        -out "$SSL_CERTIFICATE" \
        -subj "/CN=$SERVER_NAME" \
        -addext "subjectAltName=DNS:$SERVER_NAME,IP:127.0.0.1"

    chmod 600 "$SSL_CERTIFICATE_KEY"
    chmod 644 "$SSL_CERTIFICATE"
}


# questa funziona cerca nel file una chiave e ne sostituisce la riga 
# intesa come chiave=valore
# se non trova corrispondenza semplicemente la aggiunge
set_manifest_value() {

    local key="$1"
    local value="$2"

    if grep -q "^${key}=" "$MANIFEST_FILE"; then
        sed -i "s|^${key}=.*|${key}=${value}|" "$MANIFEST_FILE"
    else
        echo "${key}=${value}" >> "$MANIFEST_FILE"
    fi
}

# funzione per leggere un valore da un manifest specifico
get_manifest_value_from_file() {

    local key="$1"
    local manifest_path="$2"

    awk -F= -v requested_key="$key" '
        $1 == requested_key {
            sub(/^[^=]*=/, "")
            print
            exit
        }
    ' "$manifest_path"
}

# funzione per leggere un valore dal manifest corrente
get_manifest_value() {

    local key="$1"

    get_manifest_value_from_file "$key" "$MANIFEST_FILE"
}

find_latest_completed_backup_database() {
    local backups_root="${1:-/opt/liparios_older}"
    local candidate_manifest
    local candidate_status
    local candidate_core_service
    local candidate_database_path
    local candidate_backup_database

    [[ -d "$backups_root" ]] || return 1

    while IFS= read -r -d '' candidate_manifest; do
        candidate_status="$(
            get_manifest_value_from_file \
                "INSTALLATION_STATUS" \
                "$candidate_manifest"
        )"
        candidate_core_service="$(
            get_manifest_value_from_file \
                "LIPARIOS_CORE_SERVICE" \
                "$candidate_manifest"
        )"

        # I manifest precedenti all'introduzione dello stato sono considerati
        # completi soltanto se il servizio Core era già stato registrato.
        if [[ "$candidate_status" != "COMPLETE" && \
            ! ( -z "$candidate_status" && -n "$candidate_core_service" ) ]]; then
            continue
        fi

        candidate_database_path="$(
            get_manifest_value_from_file "DB_PATH" "$candidate_manifest"
        )"
        [[ -n "$candidate_database_path" ]] || continue

        candidate_backup_database="$(dirname "$candidate_manifest")/data/$(
            basename "$candidate_database_path"
        )"

        if [[ -f "$candidate_backup_database" ]]; then
            printf '%s\n' "$candidate_backup_database"
            return 0
        fi
    done < <(
        find "$backups_root" \
            -mindepth 2 \
            -maxdepth 2 \
            -type f \
            -name manifest.info \
            -print0 \
            | sort -zVr
    )

    return 1
}


echo "=================================================="
echo " Installer - Home Automation Runtime Environment"
echo " $VERSION - $(date +%Y%m%d)"
echo "=================================================="
echo ""



#### lettura variabili per le scelte ###############################################################################################################################################
previousEnvPath="$LIPARI_OS/config/liparios.env"

readPreviousEnvValue() {
    local key="$1"

    [[ -f "$previousEnvPath" ]] || return 0

    awk -F= -v key="$key" '
        $1 == key {
            sub(/^[^=]*=/, "")
            print
            exit
        }
    ' "$previousEnvPath"
}

previousAlexaSkillId="$(readPreviousEnvValue "LIPARIOS_ALEXA_SKILL_ID")"
previousMqttPassword="$(readPreviousEnvValue "LIPARIOS_MQTT_PASSWORD")"
previousShellyMqttPassword="$(readPreviousEnvValue "LIPARIOS_SHELLY_MQTT_PASSWORD")"
previousMqttAdvertisedHost="$(readPreviousEnvValue "LIPARIOS_MQTT_ADVERTISED_HOST")"
detectedMqttAdvertisedHost="$(hostname -I 2>/dev/null | awk '{ print $1; exit }')"
defaultMqttAdvertisedHost="${previousMqttAdvertisedHost:-$detectedMqttAdvertisedHost}"
previousTuyaClientID="$(readPreviousEnvValue "LIPARIOS_TUYA_ACCESS_ID")"
previousTuyaSECRET="$(readPreviousEnvValue "LIPARIOS_TUYA_ACCESS_SECRET")"
previousHouseLatitude="$(readPreviousEnvValue "LIPARIOS_HOUSE_LATITUDE")"
previousHouseLongitude="$(readPreviousEnvValue "LIPARIOS_HOUSE_LONGITUDE")"
previousTimeZone="$(readPreviousEnvValue "LIPARIOS_TIME_ZONE")"
detectedTimeZone="$(timedatectl show -p Timezone --value 2>/dev/null)"
defaultTimeZone="${previousTimeZone:-${detectedTimeZone:-Europe/Rome}}"

# citofono e TV cercati nella LAN del server dalla porta che aprono (Comelit 64100, RemoteNow della TV 36669):
# un solo indirizzo trovato diventa il default della domanda, altrimenti resta quello dell'installazione precedente
lanNetwork="${detectedMqttAdvertisedHost%.*}.0/24"
comelitIpCandidates=()
tvIpCandidates=()

if command -v nmap >/dev/null 2>&1 && [[ -n "$detectedMqttAdvertisedHost" ]]; then
    log "ricerca di citofono (porta 64100) e TV (porta 36669) nella rete $lanNetwork"

    mapfile -t comelitIpCandidates < <(
        nmap -n -Pn --open -p 64100 -oG - "$lanNetwork" \
            | awk '/\/open\// { print $2 }'
    )

    mapfile -t tvIpCandidates < <(
        nmap -n -Pn --open -p 36669 -oG - "$lanNetwork" \
            | awk '/\/open\// { print $2 }'
    )

    echo "citofono, porta 64100 aperta su: ${comelitIpCandidates[*]:-nessun indirizzo}"
    echo "TV, porta 36669 aperta su: ${tvIpCandidates[*]:-nessun indirizzo}"
fi

defaultComelitIp="$(readPreviousEnvValue "LIPARIOS_COMELIT_IP")"
if (( ${#comelitIpCandidates[@]} == 1 )); then
    defaultComelitIp="${comelitIpCandidates[0]}"
fi

defaultTvIp="$(readPreviousEnvValue "LIPARIOS_TV_IP")"
if (( ${#tvIpCandidates[@]} == 1 )); then
    defaultTvIp="${tvIpCandidates[0]}"
fi

read -rp "path database [/opt/liparios/data/house.db]: " dataPath
read -rp "indirizzo IP citofono [${defaultComelitIp:-non trovato}]: " comelitIp
read -rp "indirizzo IP TV [${defaultTvIp:-non trovato}]: " tvIp
read -rp "IP o hostname LAN del broker MQTT [$defaultMqttAdvertisedHost]: " mqttAdvertisedHost
read -rp "mantieni dati del database presenti? [y/n]: " answerRestoreDatabase
read -rp "path dei file di log [$HOUSE_HOME/logs]: " logPath

comelitIp="${comelitIp:-$defaultComelitIp}"
tvIp="${tvIp:-$defaultTvIp}"
mqttAdvertisedHost="${mqttAdvertisedHost:-$defaultMqttAdvertisedHost}"

if [[ -z "$mqttAdvertisedHost" || ! "$mqttAdvertisedHost" =~ ^[A-Za-z0-9._-]+$ ]]; then
    fail "host MQTT LAN non valido: usare un indirizzo IPv4 o un hostname senza schema e porta"
fi

if [[ -n "$previousAlexaSkillId" ]]; then
    read -rp "Alexa Skill ID opzionale [$previousAlexaSkillId]: " alexaSkillId
    alexaSkillId="${alexaSkillId:-$previousAlexaSkillId}"
else
    read -rp "Alexa Skill ID opzionale [non configurato]: " alexaSkillId
fi

if [[ -n "$alexaSkillId" && ! "$alexaSkillId" =~ ^amzn1\.ask\.skill\.[A-Za-z0-9-]+$ ]]; then
    fail "Alexa Skill ID non valido: deve iniziare con amzn1.ask.skill."
fi



if [[ -n "$previousTuyaClientID" ]]; then
    read -rp "Tuya clientID [$previousTuyaClientID]: " tuyaCliendID
    tuyaCliendID="${tuyaCliendID:-$previousTuyaClientID}"
else 
    read -rp "Tuya Client ID opzionale [non configurato]: " tuyaCliendID
fi


if [[ -n "$previousTuyaSECRET" ]]; then
    read -rp "Tuya SECRET [***]: " tuyaSECRET
    tuyaSECRET="${tuyaSECRET:-$previousTuyaSECRET}"
else 
    read -rp "Tuya SECRET opzionale [non configurato]: " tuyaSECRET
fi


# posizione della casa: serve al Core per calcolare alba e tramonto
# vero se il valore è un numero decimale compreso fra -limite e +limite
isCoordinateInRange() {
    local value="$1"
    local limit="$2"

    [[ "$value" =~ ^-?[0-9]{1,3}(\.[0-9]+)?$ ]] || return 1
    awk -v value="$value" -v limit="$limit" 'BEGIN { exit !(value >= -limit && value <= limit) }'
}

read -rp "latitudine della casa, gradi decimali opzionale [${previousHouseLatitude:-non configurata}]: " houseLatitude
read -rp "longitudine della casa, gradi decimali opzionale [${previousHouseLongitude:-non configurata}]: " houseLongitude
read -rp "fuso orario della casa [$defaultTimeZone]: " timeZone

# accetta anche la virgola decimale
houseLatitude="${houseLatitude//,/.}"
houseLongitude="${houseLongitude//,/.}"
houseLatitude="${houseLatitude:-$previousHouseLatitude}"
houseLongitude="${houseLongitude:-$previousHouseLongitude}"
timeZone="${timeZone:-$defaultTimeZone}"

if [[ -n "$houseLatitude" || -n "$houseLongitude" ]]; then
    if ! isCoordinateInRange "$houseLatitude" 90; then
        fail "latitudine non valida: usare gradi decimali fra -90 e 90, per esempio 41.90"
    fi

    if ! isCoordinateInRange "$houseLongitude" 180; then
        fail "longitudine non valida: usare gradi decimali fra -180 e 180, per esempio 12.50"
    fi
fi

if [[ ! "$timeZone" =~ ^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$ || ! -f "/usr/share/zoneinfo/$timeZone" ]]; then
    fail "fuso orario non valido: usare un nome IANA, per esempio Europe/Rome"
fi



LOG_FILE_PATH="$(normalize_log_path "${logPath:-$HOUSE_HOME/logs}")"
validate_log_path "$LOG_FILE_PATH"

if [[ -L "$LOG_FILE_PATH" ]]; then
    fail "il nuovo percorso dei log non può essere un collegamento simbolico: $LOG_FILE_PATH"
elif [[ -e "$LOG_FILE_PATH" && ! -d "$LOG_FILE_PATH" ]]; then
    fail "il nuovo percorso dei log esiste ma non è una directory: $LOG_FILE_PATH"
fi




#### preparazione #########################################################################################################################################################################################################################


# aggiornamento sistema
echo "updating system"
apt update
apt install -y \
    unzip \
    curl \
    wget \
    sqlite3 \
    jq \
    cron \
    nginx \
    python3-pip \
    python3.12-venv \
    python3-dev \
    build-essential \
    cmake \
    libopenblas-dev \
    liblapack-dev \
    ca-certificates \
    xz-utils \
    openjdk-21-jre-headless \
    mosquitto \
    mosquitto-clients \
    nmap \
    iproute2

require_command unzip
require_command sqlite3
require_command nginx
require_command openssl
require_command python3.12
require_command systemctl
require_command mosquitto
require_command mosquitto_passwd
require_command timeout
require_command jq
require_command mktemp
require_command curl
require_command sha256sum
require_command tar
require_command runuser
require_command install




# Cartella in cui si trova fisicamente questo script.
# In questo caso corrisponde alla cartella principale della chiavetta USB.
SCRIPT_DIR="$(
    cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1
    pwd -P
)"

# Cerca i file ZIP presenti accanto allo script.
log "controllo zip"
mapfile -d '' ZIP_FILES < <(
    find "$SCRIPT_DIR" \
        -maxdepth 1 \
        -type f \
        -iname '*.zip' \
        -print0
)

if (( ${#ZIP_FILES[@]} == 0 )); then
    echo "ERRORE: nessun file ZIP trovato in: $SCRIPT_DIR" >&2
    exit 1
fi

if (( ${#ZIP_FILES[@]} > 1 )); then
    echo "ERRORE: trovati più file ZIP nella chiavetta:" >&2

    for zip_file in "${ZIP_FILES[@]}"; do
        echo "  - $(basename "$zip_file")" >&2
    done

    echo "Deve essere presente un solo pacchetto installer." >&2
    exit 1
fi

INSTALLER_ZIP="${ZIP_FILES[0]}"

echo "Pacchetto Installazione: $INSTALLER_ZIP"



# Verifica preliminare dell'integrità dello ZIP.
echo "Verifica integrità del pacchetto..."

if ! unzip -tq "$INSTALLER_ZIP" >/dev/null; then
    echo "ERRORE: il file ZIP è danneggiato o non è valido." >&2
    exit 1
fi




TMP_DIR="/tmp/liparios-installer"


# eliminazione cartella temporanea
rm -rf "$TMP_DIR"

# creazione cartella temporanea
mkdir "$TMP_DIR"


# estrazione zip
echo "Estrazione in: $TMP_DIR"

unzip -q \
    "$INSTALLER_ZIP" \
    -d "$TMP_DIR"

# Rende l'utente corrente proprietario dei file estratti.
sudo chown -R "$(id -u):$(id -g)" "$TMP_DIR"

echo "Estrazione completata correttamente."



# impostazione utente ---------------------------------------------------------------------
# I servizi systemd lavorano lì e non ti interessa chi è loggato.
# creo l'utenza in caso non esista
if ! id "house" >/dev/null 2>&1; then
    useradd \
        --system \
        --create-home \
        --home-dir /home/house \
        --shell /usr/sbin/nologin \
        house
fi
# eliminazione dei service vecchi
OLD_SERVICES=(
    "liparios-core"
    "liparios-monitor"
    "liparios-vision"
)

for service_name in "${OLD_SERVICES[@]}"; do
    systemctl stop "$service_name" 2>/dev/null || true
    systemctl disable "$service_name" 2>/dev/null || true
    rm -f "/etc/systemd/system/${service_name}.service"
done

systemctl daemon-reload



# lettura manifest
# Valori della precedente installazione, alla prima installazione rimangono vuoti.
mainPath=""
old_version=""
db_path=""
env_path=""
cron_file=""
old_log_path=""
OLD_DB_NAME=""
OLD_DB_PATH=""
RECOVERY_DB_PATH=""
MANIFEST_FILE="$LIPARI_OS/manifest.info"
if [ -f "$MANIFEST_FILE" ]; then
    # il file esiste
    echo "reading last installation manifest"


    # Carica tutte le variabili del manifest
    # set -a
    # source "$MANIFEST_FILE"
    # set +a

    mainPath=$(get_manifest_value "LIPARI_OS")
    old_version=$(get_manifest_value "VERSION")
    db_path=$(get_manifest_value "DB_PATH")
    env_path=$(get_manifest_value "ENV_PATH")
    cron_file=$(get_manifest_value "LIPARIOS_CRON")
    old_log_path=$(get_manifest_value "LOG_FILE_PATH")
    previous_installation_status=$(get_manifest_value "INSTALLATION_STATUS")
    previous_core_service=$(get_manifest_value "LIPARIOS_CORE_SERVICE")

    if [[ "$previous_installation_status" == "IN_PROGRESS" || \
        ( -z "$previous_installation_status" && -z "$previous_core_service" ) ]]; then
        RECOVERY_DB_PATH="$(find_latest_completed_backup_database || true)"

        if [[ -n "$RECOVERY_DB_PATH" ]]; then
            log "Installazione precedente incompleta: il ripristino userà il database completato $RECOVERY_DB_PATH"
        else
            log "Installazione precedente incompleta: nessun database completato disponibile nei backup"
        fi
    fi

    old_log_path="$(normalize_log_path "${old_log_path:-$HOUSE_HOME/logs}")"
    validate_log_path "$old_log_path"
    validate_distinct_log_paths "$old_log_path" "$LOG_FILE_PATH"
    

    if [[ -z "$old_version" ]]; then
        old_version="unknown-$(date '+%Y%m%d%H%M%S')"
    fi

    # spostamento file di sistema
    mkdir -p "/opt/liparios_older/$old_version/scripts"
    mkdir -p "/opt/liparios_older/$old_version/database"
    mkdir -p "/opt/liparios_older/$old_version/data"
    mkdir -p "/opt/liparios_older/$old_version/config"


    if [[ -d "$mainPath/scripts" ]]; then
        cp -a "$mainPath/scripts/." "/opt/liparios_older/$old_version/scripts/"
        rm -rf "$mainPath/scripts"
    fi

    if [[ -d "$mainPath/database" ]]; then
        cp -a "$mainPath/database/." "/opt/liparios_older/$old_version/database/"
        rm -rf "$mainPath/database"
    fi    
    if [[ -n "$db_path" && -f "$db_path" ]]; then
        # ".backup" include anche le scritture rimaste nel file -wal
        sqlite3 -bail "$db_path" ".backup '/opt/liparios_older/$old_version/data/$(basename "$db_path")'" \
            || fail "impossibile salvare il database precedente: $db_path"
        # rm -rf "$db_path"   # viene eliminato dopo
    fi
    if [[ -n "${env_path:-}" && -f "$env_path" ]]; then
        cp -a "$env_path" "/opt/liparios_older/$old_version/config/liparios.env"
        rm -rf "$env_path"
    fi
    # copia della fabric Matter (controller e Bridge): resta al suo posto, ma senza copia
    # perderla vorrebbe dire ricommissionare tutti i dispositivi e gli ecosistemi
    if [[ -d "$mainPath/data/matter" ]]; then
        cp -a "$mainPath/data/matter" "/opt/liparios_older/$old_version/data/"
    fi
    

    mkdir -p \
      "/opt/liparios_older/$old_version/apps/core" \
      "/opt/liparios_older/$old_version/apps/vision" \
      "/opt/liparios_older/$old_version/apps/dashboard" \
      "/opt/liparios_older/$old_version/apps/pwa" \
      "/opt/liparios_older/$old_version/apps/monitor"

    
    # backup cartelle 
    if [[ -d "$HOUSE_HOME/core" ]]; then
        cp -a "$HOUSE_HOME/core/." \
            "/opt/liparios_older/$old_version/apps/core/"
    fi

    if [[ -d "$HOUSE_HOME/vision" ]]; then
        cp -a "$HOUSE_HOME/vision/." \
            "/opt/liparios_older/$old_version/apps/vision/"
    fi

    if [[ -d "$HOUSE_HOME/dashboard" ]]; then
        cp -a "$HOUSE_HOME/dashboard/." \
            "/opt/liparios_older/$old_version/apps/dashboard/"
    fi

    if [[ -d "$HOUSE_HOME/pwa" ]]; then
        cp -a "$HOUSE_HOME/pwa/." \
            "/opt/liparios_older/$old_version/apps/pwa/"
    fi

    if [[ -d "$HOUSE_HOME/monitor" ]]; then
        cp -a "$HOUSE_HOME/monitor/." \
            "/opt/liparios_older/$old_version/apps/monitor/"
    fi

    if [[ -L "$old_log_path" ]]; then
        fail "il vecchio percorso dei log non può essere un collegamento simbolico: $old_log_path"
    fi

    if [[ -d "$old_log_path" ]]; then
        if [[ "$old_log_path" != "$HOUSE_HOME/logs" && \
            ( ! -f "$old_log_path/$LOG_DIRECTORY_MARKER" || \
              -L "$old_log_path/$LOG_DIRECTORY_MARKER" ) ]]; then
            fail "il vecchio percorso personalizzato non risulta gestito da LipariOS: $old_log_path"
        fi

        mkdir -p "/opt/liparios_older/$old_version/logs"

        cp -a "$old_log_path/." "/opt/liparios_older/$old_version/logs/"
        rm -rf -- "$old_log_path"
        log "Log precedenti archiviati in /opt/liparios_older/$old_version/logs"
    elif [[ -e "$old_log_path" ]]; then
        fail "il vecchio percorso dei log esiste ma non è una directory: $old_log_path"
    fi



    rm -rf "$HOUSE_HOME/core" 
    rm -rf "$HOUSE_HOME/vision" 
    rm -rf "$HOUSE_HOME/dashboard" 
    rm -rf "$HOUSE_HOME/pwa"
    rm -rf "$HOUSE_HOME/monitor"
  


    # spostamento manifest
    mv "$MANIFEST_FILE" /opt/liparios_older/$old_version/manifest.info


    # eliminazione service  TODO
    # eliminazione cronjob  TODO


fi

echo "new manifest"
mkdir -p "$LIPARI_OS"
touch "$MANIFEST_FILE"

chown root:house "$MANIFEST_FILE"
chmod 640 "$MANIFEST_FILE"

# contenuto del file
# VERSION: versione ultima installazione
# INSTALLING_TIME:  timestamp in formato YYYYMMDDHHmmSS dellínstallazione
# INSTALLING_TIME_ISO: versione ISO
# DB_PATH: path del database
# ENV_PATH: file di configurazioni per tutti i processi
# INSTALL_SOURCE: path dove vengono messi i file temporanei che vengono lanciati
# LIPARI_OS: path di LipariOS
# HOUSE_HOME: path utente per LipariOS

set_manifest_value "VERSION" "$VERSION"
set_manifest_value "INSTALLATION_STATUS" "IN_PROGRESS"
set_manifest_value "INSTALLING_TIME" "$(date '+%Y%m%d%H%M%S')"
set_manifest_value "INSTALLING_TIME_ISO" "$(date --iso-8601=seconds)"

set_manifest_value "LIPARI_OS" "$LIPARI_OS"
set_manifest_value "HOUSE_HOME" "$HOUSE_HOME"
set_manifest_value "NODE_VERSION" "$NODE_VERSION"
set_manifest_value "NODE_RUNTIME_HOME" "$NODE_RUNTIME_HOME"
# set_manifest_value "ENV_PATH" "$ENV_PATH"
# set_manifest_value "INSTALL_SOURCE" "$TMP_DIR"


echo "Manifest created: $MANIFEST_FILE"






# scelta path per dati
# read -rp "path database [$LIPARI_OS/data/house.db]: " dataPath
DB_PATH="${dataPath:-$LIPARI_OS/data/house.db}"
MATTER_STORAGE_PATH="$LIPARI_OS/data/matter"
set_manifest_value "DB_PATH" "$DB_PATH"
set_manifest_value "LOG_FILE_PATH" "$LOG_FILE_PATH"


install_node_runtime "$NODE_RUNTIME_HOME" "$NODE_VERSION"


install -d -o house -g house -m 750 \
    "$LOG_FILE_PATH" \
    "$LOG_FILE_PATH/core" \
    "$LOG_FILE_PATH/monitor" \
    "$LOG_FILE_PATH/vision"

printf '%s\n' 'Directory dei log gestita da LipariOS.' \
    > "$LOG_FILE_PATH/$LOG_DIRECTORY_MARKER"
chown root:house "$LOG_FILE_PATH/$LOG_DIRECTORY_MARKER"
chmod 640 "$LOG_FILE_PATH/$LOG_DIRECTORY_MARKER"

runuser -u house -- test -w "$LOG_FILE_PATH" \
    || fail "l'utente house non può scrivere nel percorso dei log: $LOG_FILE_PATH"

mkdir -p \
    "$HOUSE_HOME/data/vision/faces" \
    "$HOUSE_HOME/core" \
    "$HOUSE_HOME/vision" \
    "$HOUSE_HOME/vision/data/known_faces" \
    "$HOUSE_HOME/dashboard" \
    "$HOUSE_HOME/pwa" \
    "$HOUSE_HOME/monitor" \
    "$LIPARI_OS/scripts" \
    "$LIPARI_OS/systemd" \
    "$LIPARI_OS/config" \
    "$LIPARI_OS/data" \
    "$MATTER_STORAGE_PATH"


require_directory "$TMP_DIR/apps/core"
require_file "$TMP_DIR/apps/core/package.json"
require_file "$TMP_DIR/apps/core/package-lock.json"
require_file \
    "$TMP_DIR/apps/core/src/modules/user/sql/get-user-by-access-token.sql"
require_file \
	"$TMP_DIR/apps/core/src/modules/device/sql/ensure-device-persistence.sql"
require_directory "$TMP_DIR/apps/vision"
require_directory "$TMP_DIR/apps/dashboard"
require_directory "$TMP_DIR/apps/pwa"
require_file "$TMP_DIR/apps/pwa/index.html"
require_file "$TMP_DIR/apps/pwa/manifest.webmanifest"
require_file "$TMP_DIR/apps/pwa/ngsw-worker.js"
require_file "$TMP_DIR/apps/pwa/ngsw.json"
require_file "$TMP_DIR/apps/pwa/pwa-version.json"
require_file "$TMP_DIR/apps/pwa/icons/icon-192x192.png"
require_file "$TMP_DIR/apps/pwa/icons/icon-512x512.png"
require_directory "$TMP_DIR/apps/monitor"
require_directory "$TMP_DIR/config/systemd"
require_directory "$TMP_DIR/config/nginx"
require_directory "$TMP_DIR/database/schema"
require_directory "$TMP_DIR/database/data"
require_directory "$TMP_DIR/script"

PWA_PACKAGE_VERSION="$(
    jq -er '.version | select(type == "string" and length > 0)' \
        "$TMP_DIR/apps/pwa/pwa-version.json"
)" || fail "versione PWA non valida nel pacchetto"

[[ "$PWA_PACKAGE_VERSION" == "$VERSION" ]] \
    || fail "versione PWA $PWA_PACKAGE_VERSION diversa dalla versione installer $VERSION"

cp -a "$TMP_DIR/apps/core/." "$HOUSE_HOME/core/"
CORE_HOME="$HOUSE_HOME/core"
CORE_ENTRYPOINT="$CORE_HOME/dist/index.js"

chown -R house:house "$CORE_HOME"

log "Installazione dipendenze runtime del Core"

(
    cd "$CORE_HOME"

    runuser -u house -- \
        env \
        HOME="$HOUSE_HOME" \
        PATH="$NODE_RUNTIME_HOME/bin:/usr/bin:/bin" \
        "$NPM_BINARY" ci \
        --omit=dev \
        --no-audit \
        --no-fund

    runuser -u house -- \
        env \
        HOME="$HOUSE_HOME" \
        PATH="$NODE_RUNTIME_HOME/bin:/usr/bin:/bin" \
        "$NODE_BINARY" -e \
        'const Database = require("better-sqlite3"); const db = new Database(":memory:"); db.close(); require("sharp");'
)

log "Dipendenze runtime del Core verificate correttamente"

HISENSE_CERTS_HOME="$HOUSE_HOME/core/certs/hisense-certs"

require_directory "$HISENSE_CERTS_HOME"

chown -R house:house "$HISENSE_CERTS_HOME"

chmod 750 "$HISENSE_CERTS_HOME"
chmod 640 "$HISENSE_CERTS_HOME/rcm_certchain_pem.cer"
chmod 600 "$HISENSE_CERTS_HOME/rcm_pem_privkey.pkcs8"
chmod 640 "$HISENSE_CERTS_HOME/remote-ca.crt"


if [[ ! -f "$CORE_ENTRYPOINT" ]]; then
    echo "ERRORE: bundle Core non trovato: $CORE_ENTRYPOINT" >&2
    exit 1
fi

if [[ ! -x "$NODE_BINARY" ]]; then
    echo "ERRORE: runtime Node.js LipariOS non trovato: $NODE_BINARY" >&2
    exit 1
fi

echo "Bundle LipariOS Core verificato correttamente."

cp -a "$TMP_DIR/apps/vision/." "$HOUSE_HOME/vision/"
cp -a "$TMP_DIR/apps/dashboard/." "$HOUSE_HOME/dashboard/"
cp -a "$TMP_DIR/apps/pwa/." "$HOUSE_HOME/pwa/"
cp -a "$TMP_DIR/apps/monitor/." "$HOUSE_HOME/monitor/"

set_manifest_value "PWA_VERSION" "$PWA_PACKAGE_VERSION"

COMELIT_CONFIG_PATH="$HOUSE_HOME/vision/config/comelit-config.json"
COMELIT_DEVICE_ID="main-intercom"

require_file "$COMELIT_CONFIG_PATH"


# copia dei file dall'installer-pack
cp -a "$TMP_DIR/script/." "$LIPARI_OS/scripts/"
cp -a "$TMP_DIR/config/systemd/." "$LIPARI_OS/systemd/"

chown -R house:house "$HOUSE_HOME"



chown -R house:house \
    "$HOUSE_HOME/dashboard" \
    "$HOUSE_HOME/pwa"

find "$HOUSE_HOME/dashboard" \
    -type d \
    -exec chmod 755 {} \;

find "$HOUSE_HOME/dashboard" \
    -type f \
    -exec chmod 644 {} \;

find "$HOUSE_HOME/pwa" \
    -type d \
    -exec chmod 755 {} \;

find "$HOUSE_HOME/pwa" \
    -type f \
    -exec chmod 644 {} \;

chmod 755 "$HOUSE_HOME"



# indizzi IP camere
# read -rp "indirizzo IP citofono: " comelitIp
while [[ -z "$comelitIp" ]]; do
    echo "ERRORE: l'indirizzo IP del citofono è obbligatorio."
    read -rp "indirizzo IP citofono: " comelitIp
done

if ! jq -e \
    --arg device_id "$COMELIT_DEVICE_ID" \
    '.devices[$device_id] | type == "object"' \
    "$COMELIT_CONFIG_PATH" \
    >/dev/null; then
    fail "dispositivo Comelit non trovato nel file: $COMELIT_DEVICE_ID"
fi

COMELIT_CONFIG_TEMP="$(
    mktemp "${TMPDIR:-/tmp}/liparios-comelit-config.XXXXXX"
)"

if ! jq \
    --arg device_id "$COMELIT_DEVICE_ID" \
    --arg host "$comelitIp" \
    '.devices[$device_id].host = $host' \
    "$COMELIT_CONFIG_PATH" \
    > "$COMELIT_CONFIG_TEMP"; then
    rm -f "$COMELIT_CONFIG_TEMP"
    fail "impossibile aggiornare l'indirizzo IP del citofono"
fi

if ! cp "$COMELIT_CONFIG_TEMP" "$COMELIT_CONFIG_PATH"; then
    rm -f "$COMELIT_CONFIG_TEMP"
    fail "impossibile salvare la configurazione Comelit"
fi

rm -f "$COMELIT_CONFIG_TEMP"

chown house:house "$COMELIT_CONFIG_PATH"
chmod 600 "$COMELIT_CONFIG_PATH"

log "Configurazione Comelit aggiornata per il dispositivo $COMELIT_DEVICE_ID"

# indizzi IP TV
# read -rp "indirizzo IP TV: " tvIp
while [[ -z "$tvIp" ]]; do
    echo "ERRORE: l'indirizzo IP della TV è obbligatorio."
    read -rp "indirizzo IP TV: " tvIp
done




###############################################################################
# Credenziali MQTT LipariOS
###############################################################################

MQTT_USERNAME="liparios-runtime"
SHELLY_MQTT_USERNAME="liparios-shelly"
MQTT_PASSWORD_FILE="/etc/mosquitto/passwd"
MQTT_ACL_FILE="/etc/mosquitto/liparios.acl"
MQTT_CONFIG_FILE="/etc/mosquitto/conf.d/liparios.conf"
MQTT_PASSWORD="${previousMqttPassword:-$(openssl rand -hex 32)}"
SHELLY_MQTT_PASSWORD="${previousShellyMqttPassword:-$(openssl rand -hex 32)}"
MQTT_DISABLED_CONFIG_DIRECTORY=""
MQTT_PASSWORD_TEMP="$TMP_DIR/mosquitto-passwd"
MQTT_ACL_TEMP="$TMP_DIR/liparios-mosquitto.acl"
MQTT_CONFIG_TEMP="$TMP_DIR/liparios-mosquitto.conf"
MQTT_CONFIG_TEST_LOG="$TMP_DIR/mosquitto-config-test.log"

disable_conflicting_mosquitto_configs() {
    local candidate_config

    for candidate_config in /etc/mosquitto/conf.d/*.conf; do
        [[ -f "$candidate_config" ]] || continue
        [[ "$candidate_config" == "$MQTT_CONFIG_FILE" ]] && continue

        if ! awk '
            /^[[:space:]]*#/ {
                next
            }

            {
                line = $0
                sub(/#.*/, "", line)
                gsub(/^[[:space:]]+|[[:space:]]+$/, "", line)
                field_count = split(line, fields, /[[:space:]]+/)

                if (fields[1] == "password_file" ||
                    fields[1] == "acl_file" ||
                    fields[1] == "allow_anonymous" ||
                    (fields[1] == "listener" && fields[2] == "1883") ||
                    (fields[1] == "port" && fields[2] == "1883")) {
                    found = 1
                }
            }

            END {
                exit(found ? 0 : 1)
            }
        ' "$candidate_config"; then
            continue
        fi

        if [[ -z "$MQTT_DISABLED_CONFIG_DIRECTORY" ]]; then
            MQTT_DISABLED_CONFIG_DIRECTORY="/etc/mosquitto/conf-disabled/liparios-$(date '+%Y%m%d%H%M%S')"
            install -d -o root -g root -m 750 "$MQTT_DISABLED_CONFIG_DIRECTORY"
        fi

        mv "$candidate_config" "$MQTT_DISABLED_CONFIG_DIRECTORY/"
        log "Configurazione Mosquitto concorrente archiviata: $candidate_config"
    done

    if [[ -n "$MQTT_DISABLED_CONFIG_DIRECTORY" ]]; then
        set_manifest_value \
            "MOSQUITTO_DISABLED_CONFIG_DIR" \
            "$MQTT_DISABLED_CONFIG_DIRECTORY"
    fi
}

restore_previous_mosquitto_configs() {
    local archived_config

    rm -f "$MQTT_CONFIG_FILE"

    if [[ -n "$MQTT_DISABLED_CONFIG_DIRECTORY" &&
          -d "$MQTT_DISABLED_CONFIG_DIRECTORY" ]]; then
        for archived_config in "$MQTT_DISABLED_CONFIG_DIRECTORY"/*.conf; do
            [[ -f "$archived_config" ]] || continue
            mv "$archived_config" /etc/mosquitto/conf.d/
        done
    fi

    systemctl reset-failed mosquitto || true
    systemctl restart mosquitto || true
}

validate_and_restart_mosquitto() {
    local test_status

    systemctl stop mosquitto || true

    if timeout \
        --signal=TERM \
        3 \
        mosquitto \
        -c /etc/mosquitto/mosquitto.conf \
        -v \
        > "$MQTT_CONFIG_TEST_LOG" \
        2>&1; then
        test_status=0
    else
        test_status=$?
    fi

    if [[ "$test_status" -ne 0 && "$test_status" -ne 124 ]]; then
        sed -n '1,120p' "$MQTT_CONFIG_TEST_LOG" >&2
        restore_previous_mosquitto_configs
        fail "configurazione Mosquitto LipariOS non valida; configurazione precedente ripristinata"
    fi

    systemctl reset-failed mosquitto || true

    if ! systemctl restart mosquitto; then
        restore_previous_mosquitto_configs
        fail "riavvio Mosquitto fallito; configurazione precedente ripristinata"
    fi

    systemctl is-active --quiet mosquitto \
        || fail "Mosquitto non è attivo dopo la configurazione LipariOS"
}

if [[ -f "$MQTT_PASSWORD_FILE" ]]; then
    cp "$MQTT_PASSWORD_FILE" "$MQTT_PASSWORD_TEMP"
else
    install -o root -g root -m 600 /dev/null "$MQTT_PASSWORD_TEMP"
fi

install -d -o root -g mosquitto -m 750 /etc/mosquitto/conf.d
chown root:root "$MQTT_PASSWORD_TEMP"
chmod 600 "$MQTT_PASSWORD_TEMP"

mosquitto_passwd \
    -b \
    "$MQTT_PASSWORD_TEMP" \
    "$MQTT_USERNAME" \
    "$MQTT_PASSWORD"

mosquitto_passwd \
    -b \
    "$MQTT_PASSWORD_TEMP" \
    "$SHELLY_MQTT_USERNAME" \
    "$SHELLY_MQTT_PASSWORD"

install \
    -o root \
    -g mosquitto \
    -m 640 \
    "$MQTT_PASSWORD_TEMP" \
    "$MQTT_PASSWORD_FILE"


##########################################################################
cat > "$MQTT_ACL_TEMP" <<EOF
user $MQTT_USERNAME
topic readwrite $MQTT_USERNAME/#
topic read liparios/devices/#
# Shelly di prima generazione: radice fissa shellies/<id>/...
topic read shellies/#

user $SHELLY_MQTT_USERNAME
# nessun topic generico: valgono solo i pattern

# ogni client scrive solo sotto il proprio client ID (per gli Shelly è l'ID del dispositivo)
pattern write liparios/devices/+/+/%c/#
# Shelly di prima generazione: il firmware pubblica sempre sotto shellies/<client ID>/...
pattern write shellies/%c/#
EOF

install -o root -g mosquitto -m 640 "$MQTT_ACL_TEMP" "$MQTT_ACL_FILE"

cat > "$MQTT_CONFIG_TEMP" <<EOF
# Core sulla stessa macchina
listener 1883 127.0.0.1
# dispositivi nella rete domestica, sull'indirizzo statico del server
listener 1883 $mqttAdvertisedHost
allow_anonymous false
password_file $MQTT_PASSWORD_FILE
acl_file $MQTT_ACL_FILE
EOF
#########################################################################






install -o root -g root -m 644 "$MQTT_CONFIG_TEMP" "$MQTT_CONFIG_FILE"

disable_conflicting_mosquitto_configs

systemctl enable mosquitto
validate_and_restart_mosquitto

log "Account MQTT Core e Shelly, listener LAN e ACL configurati"



# creazione file di configurazione
ENV_PATH="$LIPARI_OS/config/liparios.env"
mkdir -p "$(dirname "$ENV_PATH")"
set_manifest_value "ENV_PATH" "$ENV_PATH"


NODE_PORT=9099
# FLASK_PORT=5000
DOOR_BELL_VIDEO_STREAMING_PORT=8000
JAVA_MONITOR_PORT=9098


cat > "$ENV_PATH" <<EOF
HOUSE_HOME=$HOUSE_HOME
LIPARIOS_DB=$DB_PATH
LIPARIOS_ENV_FILE=$ENV_PATH


NODE_PORT=$NODE_PORT
DOOR_BELL_VIDEO_STREAMING_PORT=$DOOR_BELL_VIDEO_STREAMING_PORT
JAVA_MONITOR_PORT=$JAVA_MONITOR_PORT


LOG_FILE_PATH=$LOG_FILE_PATH

SECURITY_ENABLED=true

FREE_PATHS=/,/session/handshake,/health,/favicon.ico
NOT_AUTHORIZED_PATHS=/,/profile/signup,/profile/signin,/session/handshake,/health


LIPARIOS_HOME=$HOUSE_HOME
PYTHONPATH=$HOUSE_HOME/vision

LIPARIOS_CORE_HOST=127.0.0.1
LIPARIOS_CORE_PORT=$NODE_PORT
LIPARIOS_CORE_URL=http://127.0.0.1:$NODE_PORT
LIPARIOS_CORE_PWA_PATH=$HOUSE_HOME/pwa
LIPARIOS_ALEXA_SKILL_ID=$alexaSkillId

# posizione e fuso della casa, per alba e tramonto (coordinate vuote = non configurate)
LIPARIOS_HOUSE_LATITUDE=$houseLatitude
LIPARIOS_HOUSE_LONGITUDE=$houseLongitude
LIPARIOS_TIME_ZONE=$timeZone

LIPARIOS_MATTER_ENABLED=true
LIPARIOS_MATTER_STORAGE_PATH=$MATTER_STORAGE_PATH
LIPARIOS_MATTER_FABRIC_LABEL=LipariOS Home
LIPARIOS_MATTER_COUNTRY_CODE=IT
# porte UDP del controller (dispositivi Matter nativi) e del Bridge (dispositivi LipariOS verso Apple, Google, Alexa)
LIPARIOS_MATTER_PORT=5540
LIPARIOS_MATTER_BRIDGE_ENABLED=true
LIPARIOS_MATTER_BRIDGE_PORT=5541

LIPARIOS_MONITOR_HOST=127.0.0.1
LIPARIOS_MONITOR_PORT=$JAVA_MONITOR_PORT
# percorsi del Monitor senza sessione SecureCon (gli altri chiedono il token nell'header session)
LIPARIOS_MONITOR_FREE_PATHS=/session/handshake,/actuator/health

LIPARIOS_VISION_HOST=127.0.0.1
LIPARIOS_VISION_PORT=$DOOR_BELL_VIDEO_STREAMING_PORT
LIPARIOS_FACE_ASSETS_PATH=$HOUSE_HOME/data/vision/faces
LIPARIOS_KNOWN_FACES_PATH=$HOUSE_HOME/vision/data/known_faces


LIPARIOS_MQTT_HOST=127.0.0.1
LIPARIOS_MQTT_ADVERTISED_HOST=$mqttAdvertisedHost
LIPARIOS_MQTT_PORT=1883
LIPARIOS_MQTT_USERNAME=$MQTT_USERNAME
LIPARIOS_MQTT_PASSWORD=$MQTT_PASSWORD
LIPARIOS_MQTT_BASE_TOPIC=$MQTT_USERNAME
LIPARIOS_MQTT_CLIENT_ID=liparios-core-production
LIPARIOS_VISION_MQTT_CLIENT_ID=liparios-vision-production
LIPARIOS_MQTT_DEVICE_BASE_TOPIC=liparios/devices
LIPARIOS_SHELLY_MQTT_USERNAME=$SHELLY_MQTT_USERNAME
LIPARIOS_SHELLY_MQTT_PASSWORD=$SHELLY_MQTT_PASSWORD
LIPARIOS_SHELLY_MQTT_BASE_TOPIC=liparios/devices

LIPARIOS_COMELIT_CONFIG=$HOUSE_HOME/vision/config/comelit-config.json
LIPARIOS_COMELIT_DEVICE_ID=$COMELIT_DEVICE_ID

LIPARIOS_TV_IP=$tvIp
LIPARIOS_COMELIT_IP=$comelitIp
LIPARIOS_TV_MQTT_PORT=36669
LIPARIOS_TV_DEFAULT_SOURCE=HDMI1

LIPARIOS_TV_CERT_CHAIN=$HOUSE_HOME/core/certs/hisense-certs/rcm_certchain_pem.cer
LIPARIOS_TV_PRIVATE_KEY=$HOUSE_HOME/core/certs/hisense-certs/rcm_pem_privkey.pkcs8
LIPARIOS_TV_CA_CERT=$HOUSE_HOME/core/certs/hisense-certs/remote-ca.crt


TEST_LIPARIOS_CORE_REACHABLE_VARIABLE=150099


LIPARIOS_TUYA_ENABLED=true
LIPARIOS_TUYA_REGION=eu
LIPARIOS_TUYA_ACCESS_ID=$tuyaCliendID
LIPARIOS_TUYA_ACCESS_SECRET=$tuyaSECRET
# lettura periodica dei dispositivi Tuya esclusi dal servizio messaggi (Device ID separati da virgola): il climatizzatore
LIPARIOS_TUYA_POLL_DEVICES=bf5efb8346f5a1a1aajrf5
LIPARIOS_TUYA_POLL_SECONDS=300
# servizio messaggi Tuya: event è il canale dell'ambiente di produzione del portale (event-test resta al Core di
# sviluppo); con le stesse credenziali e la sottoscrizione Failover un solo Core riceve i messaggi di un canale
LIPARIOS_TUYA_MQ_TOPIC=event

# inverter Solis via Modbus TCP, solo lettura: porta e unit id del dongle, intervallo della lettura periodica
LIPARIOS_SOLIS_MODBUS_PORT=502
LIPARIOS_SOLIS_UNIT_ID=1
LIPARIOS_SOLIS_POLL_SECONDS=10

LIPARIOS_SECURECON_TOKEN_MAX_AGE_SECONDS=120
LIPARIOS_SECURECON_IDLE_MINUTES=720
LIPARIOS_SECURECON_MAX_SESSIONS=200
LIPARIOS_SECURECON_HANDSHAKES_PER_HOUR=20
LIPARIOS_ACCESS_TOKEN_DAYS=30


EOF
chown root:house "$ENV_PATH"
chmod 640 "$ENV_PATH"



###############################################################################
# Configurazione Nginx
###############################################################################

NGINX_TEMPLATE="$TMP_DIR/config/nginx/liparios.conf"

NGINX_SITE_NAME="liparios.conf"
NGINX_SITE_AVAILABLE="/etc/nginx/sites-available/$NGINX_SITE_NAME"
NGINX_SITE_ENABLED="/etc/nginx/sites-enabled/$NGINX_SITE_NAME"

# processi aggiuntivi inclusi nel blocco HTTPS, non gestiti dall'installer
NGINX_EXTRA_DIRECTORY="/etc/nginx/liparios-extra"

SERVER_NAME="${SERVER_NAME:-liparios.example.org}"

CORE_PORT="${CORE_PORT:-$NODE_PORT}"
MONITOR_PORT="${MONITOR_PORT:-$JAVA_MONITOR_PORT}"
VISION_PORT="${VISION_PORT:-$DOOR_BELL_VIDEO_STREAMING_PORT}"

# HOUSE_HOME="${HOUSE_HOME:-$HOUSE_OS}"

SSL_DIRECTORY="/etc/ssl/liparios"
SSL_CERTIFICATE="$SSL_DIRECTORY/liparios.crt"
SSL_CERTIFICATE_KEY="$SSL_DIRECTORY/liparios.key"




# parte relativa a vision -----------------------------------------------------------------------------
VISION_HOME="$HOUSE_HOME/vision"
VISION_VENV="$VISION_HOME/.venv"

if [[ ! -f "$VISION_HOME/requirements.txt" ]]; then
    echo "ERRORE: requirements.txt di Vision non trovato." >&2
    exit 1
fi

rm -rf "$VISION_VENV"

python3.12 -m venv "$VISION_VENV"

"$VISION_VENV/bin/python" -m pip install --upgrade \
    pip \
    "setuptools<82" \
    wheel

"$VISION_VENV/bin/python" -m pip install \
    -r "$VISION_HOME/requirements.txt"

echo "Installazione dipendenze LipariOS Vision..."





PYTHONPATH="$VISION_HOME" \
    "$VISION_VENV/bin/python" - <<'PY'
import cv2
import dlib
import face_recognition
import liparios.comelit
import mediapipe
import paho.mqtt.client

print("Dipendenze LipariOS Vision verificate correttamente")
PY

#  --------------------------------------------------------------------- parte relativa a vision ------




chown -R house:house "$VISION_HOME"



# Configura il reverse proxy pubblico dopo avere installato i file statici.
configure_nginx


OLD_DB_PATH=""
if [[ -n "$RECOVERY_DB_PATH" ]]; then
    OLD_DB_PATH="$RECOVERY_DB_PATH"
elif [[ -n "$db_path" ]]; then
    OLD_DB_NAME="$(basename "$db_path")"
    OLD_DB_PATH="/opt/liparios_older/$old_version/data/$OLD_DB_NAME"
fi

if [[ -n "$db_path" ]]; then
    # senza i file -wal e -shm del vecchio database, che SQLite applicherebbe al nuovo
    rm -f "$db_path" "$db_path-wal" "$db_path-shm"
fi
mkdir -p "$(dirname "$DB_PATH")"
# touch "$DB_PATH"  il file lo crea SQLite

if [[ -z "$OLD_DB_PATH" || ! -f "$OLD_DB_PATH" ]]; then
    answerRestoreDatabase="n"
fi

case $answerRestoreDatabase in
[yYsSiIeE]*)
  RESTORE_DATA_SQL="$TMP_DIR/restore-data.sql"

  validate_database "$OLD_DB_PATH"

  rm -f "$DB_PATH"

  run_database_scripts \
      "$DB_PATH" \
      "$TMP_DIR/database/schema" \
      "creazione"

  run_database_scripts \
      "$DB_PATH" \
      "$TMP_DIR/database/data" \
      "popolamento"

  validate_device_taxonomy_restore \
      "$OLD_DB_PATH" \
      "$DB_PATH"

  generate_restore_data_sql \
      "$OLD_DB_PATH" \
      "$DB_PATH" \
      "$RESTORE_DATA_SQL"

  sqlite3 -bail "$DB_PATH" < "$RESTORE_DATA_SQL" \
      || fail "impossibile recuperare i dati del database precedente"

	# Riesegue gli script idempotenti dopo il recupero dei dati. Lo schema della
	# persistenza dispositivi ricostruisce hardware e binding eventualmente
	# mancanti nelle installazioni precedenti.
  run_database_scripts \
      "$DB_PATH" \
      "$TMP_DIR/database/schema" \
      "post-ripristino"

  echo "database ricreato e dati precedenti ripristinati"
  ;;
[nNOo]*)
  read -rp "ricostruzione da file di dump esterno? [y/n]: " answerDumpFromFileDatabase
  case $answerDumpFromFileDatabase in
  [yYsSiIeE]*)
    # inserimento file di dump
    read -rp "path del dump: " dumpFilePath

    if [[ ! -f "$dumpFilePath" ]]; then
      echo "ERRORE: file di dump non trovato: $dumpFilePath" >&2
      exit 1
    fi

    rm -f "$DB_PATH"
    sqlite3 "$DB_PATH" < "$dumpFilePath" 
    echo "database generato dal dump $DB_PATH"
    ;;
  [nNOo]*)
    # lancio script di generazione
    rm -f "$DB_PATH"

    run_database_scripts \
        "$DB_PATH" \
        "$TMP_DIR/database/schema" \
        "creazione"

    # lancio script di popolamento
    run_database_scripts \
        "$DB_PATH" \
        "$TMP_DIR/database/data" \
        "popolamento"
  ;;
  esac
;;
esac

validate_database "$DB_PATH"

chown house:house "$DB_PATH"
chmod 660 "$DB_PATH"

chown house:house "$(dirname "$DB_PATH")"
chmod 750 "$(dirname "$DB_PATH")"

chown -R house:house "$MATTER_STORAGE_PATH"
chmod 750 "$MATTER_STORAGE_PATH"




# creazione dei service

require_file "$LIPARI_OS/systemd/liparios-core.service"
require_file "$LIPARI_OS/systemd/liparios-monitor.service"
require_file "$LIPARI_OS/systemd/liparios-vision.service"


# service core 
sed \
  -e "s#__LIPARIOS_HOME__#$HOUSE_HOME#g" \
  -e "s#__ENV_PATH__#$ENV_PATH#g" \
  -e "s#__NODE_BINARY__#$NODE_BINARY#g" \
  -e "s#__LOG_PATH__#$LOG_FILE_PATH#g" \
  "$LIPARI_OS/systemd/liparios-core.service" \
  > /etc/systemd/system/liparios-core.service

systemctl daemon-reload
systemctl enable liparios-core
systemctl restart liparios-core

log "Attesa disponibilità LipariOS Core (timeout 60 secondi)"

if ! wait_for_service_http \
    "liparios-core" \
    "http://127.0.0.1:$NODE_PORT/" \
    60 \
    2; then
    tail -n 80 "$LOG_FILE_PATH/core/house.log" >&2 || true

    if ! systemctl is-active --quiet liparios-core; then
        fail "il servizio LipariOS Core non è rimasto attivo dopo l'avvio"
    fi

    fail "l'endpoint radice del Core non risponde con stato HTTP 2xx entro 60 secondi"
fi

set_manifest_value "LIPARIOS_CORE_SERVICE" "liparios-core"



# service monitoring 
sed \
  -e "s#__LIPARIOS_HOME__#$HOUSE_HOME#g" \
  -e "s#__ENV_PATH__#$ENV_PATH#g" \
  -e "s#__LOG_PATH__#$LOG_FILE_PATH#g" \
  "$LIPARI_OS/systemd/liparios-monitor.service" \
  > /etc/systemd/system/liparios-monitor.service

systemctl daemon-reload
systemctl enable liparios-monitor
systemctl restart liparios-monitor

set_manifest_value "LIPARIOS_MONITOR_SERVICE" "liparios-monitor"




# servire video_streaming
sed \
  -e "s#__LIPARIOS_HOME__#$HOUSE_HOME#g" \
  -e "s#__ENV_PATH__#$ENV_PATH#g" \
  -e "s#__LOG_PATH__#$LOG_FILE_PATH#g" \
  "$LIPARI_OS/systemd/liparios-vision.service" \
  > /etc/systemd/system/liparios-vision.service

systemctl daemon-reload
systemctl enable liparios-vision
systemctl restart liparios-vision

set_manifest_value "LIPARIOS_VISION_SERVICE" "liparios-vision"







# creazione dei cronjob
echo "Eliminazione vecchi cronjob..."
if [[ -n "${cron_file:-}" ]]; then
    rm -f "$cron_file"
fi

echo "Installing cronjob..."

# crea i cronjob
mkdir -p /etc/cron.d
LIPARIOS_CRON="/etc/cron.d/liparios"
set_manifest_value "LIPARIOS_CRON" "$LIPARIOS_CRON"

cat > "$LIPARIOS_CRON" <<EOF
* * * * * root $LIPARI_OS/scripts/check-services.sh >> $LOG_FILE_PATH/check-services.log 2>&1
0 4 * * * root $LIPARI_OS/scripts/check-updates.sh >> $LOG_FILE_PATH/check-updates.log 2>&1
EOF

chmod 644 "$LIPARIOS_CRON"
systemctl restart cron || service cron restart


# eliminazione cartella temporanea
rm -rf "$TMP_DIR"

set_manifest_value "INSTALLATION_STATUS" "COMPLETE"


log "Installazione LipariOS completata correttamente"

# fine

echo ''
echo ''
echo ''
liparios_header
echo ''
echo 'version '$VERSION



#############################################################################################################################################################################################################################
