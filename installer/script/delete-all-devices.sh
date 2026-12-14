#!/bin/bash
#
# Elimina tutti i dispositivi di LipariOS dal database, con backup e controlli.
#
# Uso:
#   delete-all-devices.sh [--db PERCORSO] [--matter] [--yes]
#
#   --db PERCORSO  database da svuotare; senza, LIPARIOS_DB dall'ambiente o da
#                  /opt/liparios/config/liparios.env, poi /opt/liparios/data/house.db
#   --matter       azzera anche lo storage Matter (fabric del controller e del
#                  Bridge), dopo averne fatto una copia
#   --yes          non chiede conferma
#
# Il Core deve essere fermo: con il Core avviato la cache e il Bridge Matter
# continuerebbero a pubblicare i dispositivi eliminati.
#
# Stanze, gruppi e timer restano; perdono solo i riferimenti ai dispositivi.
# Gli id autoincrementali NON ripartono da 1: un nuovo dispositivo con l'id di
# uno vecchio verrebbe scambiato per quello da Apple Casa, Google Home o Alexa.

set -euo pipefail

ENV_FILE="/opt/liparios/config/liparios.env"
DB_PATH=""
RESET_MATTER=false
ASSUME_YES=false

fail() {
    echo "ERRORE: $*" >&2
    exit 1
}

# valore di una variabile di liparios.env, senza caricare il resto del file
env_value() {
    [[ -r "$ENV_FILE" ]] || return 0
    grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2-
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --db) DB_PATH="${2:-}"; shift 2 ;;
        --matter) RESET_MATTER=true; shift ;;
        --yes) ASSUME_YES=true; shift ;;
        -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
        *) fail "opzione sconosciuta: $1 (usa --help)" ;;
    esac
done

command -v sqlite3 >/dev/null || fail "sqlite3 non installato"

DB_PATH="${DB_PATH:-${LIPARIOS_DB:-$(env_value LIPARIOS_DB)}}"
DB_PATH="${DB_PATH:-/opt/liparios/data/house.db}"
[[ -f "$DB_PATH" ]] || fail "database non trovato: $DB_PATH"

MATTER_PATH="${LIPARIOS_MATTER_STORAGE_PATH:-$(env_value LIPARIOS_MATTER_STORAGE_PATH)}"
MATTER_PATH="${MATTER_PATH:-$(dirname "$DB_PATH")/matter}"

# il Core non deve essere avviato -------------------------------------------------------------------------
if command -v systemctl >/dev/null && systemctl is-active --quiet liparios-core 2>/dev/null; then
    fail "il servizio liparios-core è attivo: fermalo con 'sudo systemctl stop liparios-core' e riprova"
fi
if command -v lsof >/dev/null && lsof "$DB_PATH" >/dev/null 2>&1; then
    lsof "$DB_PATH" >&2 || true
    fail "il database è aperto da un altro processo (Core di sviluppo?): fermalo e riprova"
fi

# tabelle presenti: alcune esistono solo nei database più recenti
has_table() {
    [[ "$(sqlite3 "$DB_PATH" "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = '$1';")" == "1" ]]
}

has_table devices || fail "il database non ha la tabella devices: è un database LipariOS?"

DEVICE_COUNT="$(sqlite3 "$DB_PATH" "SELECT count(*) FROM devices;")"

echo "Database:          $DB_PATH"
echo "Dispositivi:       $DEVICE_COUNT"
if [[ "$RESET_MATTER" == true ]]; then
    echo "Storage Matter:    $MATTER_PATH (verrà azzerato)"
else
    echo "Storage Matter:    $MATTER_PATH (resta com'è)"
fi

if [[ "$ASSUME_YES" != true ]]; then
    read -rp "Scrivi ELIMINA per eliminare tutti i dispositivi: " answer
    [[ "$answer" == "ELIMINA" ]] || fail "operazione annullata"
fi

STAMP="$(date '+%Y-%m-%d-%H%M%S')"

# backup del database (comprende le scritture rimaste nel file -wal) ----------------------------------------
BACKUP_PATH="$(dirname "$DB_PATH")/backup-$STAMP-prima-eliminazione-dispositivi.db"
sqlite3 -bail "$DB_PATH" ".backup '$BACKUP_PATH'" || fail "backup non riuscito: $BACKUP_PATH"
if [[ $EUID -eq 0 ]]; then
    chown --reference="$DB_PATH" "$BACKUP_PATH"
    chmod --reference="$DB_PATH" "$BACKUP_PATH"
fi
echo "Backup del database: $BACKUP_PATH"

# eliminazione in una sola transazione --------------------------------------------------------------------
SQL="PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;"

# riferimenti senza foreign key
has_table device_event_timer_action && SQL+="
DELETE FROM device_event_timer_action;"
has_table houses_devices && SQL+="
DELETE FROM houses_devices;"
# stanze e gruppi restano, senza dispositivi
has_table zones && SQL+="
UPDATE zones SET device_list = NULL;"
has_table devices_groups && SQL+="
UPDATE devices_groups SET devicesIds = NULL;"
# persistenza normalizzata (canali, binding e associazione Matter andrebbero via anche in cascata)
has_table device_matter && SQL+="
DELETE FROM device_matter;"
has_table device_channels && SQL+="
DELETE FROM device_channels;"
has_table device_hardware_bindings && SQL+="
DELETE FROM device_hardware_bindings;"
SQL+="
DELETE FROM devices;"
has_table device_hardware && SQL+="
DELETE FROM device_hardware;"
SQL+="
COMMIT;"

sqlite3 -bail "$DB_PATH" "$SQL" || fail "eliminazione non riuscita: il database è invariato, backup in $BACKUP_PATH"

# controlli finali ----------------------------------------------------------------------------------------
INTEGRITY="$(sqlite3 "$DB_PATH" "PRAGMA integrity_check;")"
FOREIGN_KEYS="$(sqlite3 "$DB_PATH" "PRAGMA foreign_key_check;")"
REMAINING="$(sqlite3 "$DB_PATH" "SELECT count(*) FROM devices;")"

[[ "$INTEGRITY" == "ok" ]] || fail "integrity_check: $INTEGRITY (backup in $BACKUP_PATH)"
[[ -z "$FOREIGN_KEYS" ]] || fail "foreign_key_check: $FOREIGN_KEYS (backup in $BACKUP_PATH)"
[[ "$REMAINING" == "0" ]] || fail "restano $REMAINING dispositivi (backup in $BACKUP_PATH)"

echo "Eliminati $DEVICE_COUNT dispositivi; integrity_check ok, nessuna foreign key violata."

# storage Matter ------------------------------------------------------------------------------------------
if [[ "$RESET_MATTER" == true ]]; then
    if [[ -d "$MATTER_PATH" ]]; then
        MATTER_BACKUP="$MATTER_PATH-backup-$STAMP"
        cp -a "$MATTER_PATH" "$MATTER_BACKUP"
        find "$MATTER_PATH" -mindepth 1 -delete
        echo "Storage Matter azzerato; copia in $MATTER_BACKUP"
    else
        echo "Storage Matter non presente: niente da azzerare"
    fi
    echo
    echo "Da fare a mano:"
    echo "  - in Apple Casa / Google Home / Alexa rimuovi «LipariOS Bridge» e, al riavvio del Core,"
    echo "    riaggiungilo con il nuovo codice dalla pagina Matter della PWA;"
    echo "  - riporta ai valori di fabbrica i dispositivi Matter nativi e riaggiungili da LipariOS."
else
    echo
    echo "Lo storage Matter è rimasto: il Bridge resta associato agli ecosistemi e i nodi Matter"
    echo "nativi restano nella fabric LipariOS. Al riavvio il Bridge parte senza dispositivi."
fi

echo
echo "Ora puoi riavviare il Core."
