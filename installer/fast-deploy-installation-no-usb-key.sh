#!/bin/bash

set -Eeuo pipefail

if ((EUID == 0)); then
    echo "ERRORE: eseguire questo script senza sudo." >&2
    exit 1
fi

SCRIPT_DIR="$(
    cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1
    pwd -P
)"

SSH_HOST="liparios.example.org"
SSH_USER="casalipari"
SSH_PORT="9999"
SSH_KEY="$HOME/.ssh/lp_house.key"
SSH_TARGET="$SSH_USER@$SSH_HOST"

CORE_PROJECT="$SCRIPT_DIR/../progetto/my-house-server"
PWA_PROJECT="$SCRIPT_DIR/../progetto/my-house-pwa"
REMOTE_DEPLOY_DIR="liparios-deploy"
LOCAL_DEPLOY_DIR="$(
    mktemp -d "${TMPDIR:-/tmp}/liparios-fast-deploy.XXXXXX"
)"

cleanup() {
    rm -rf -- "$LOCAL_DEPLOY_DIR"
}

trap cleanup EXIT

if [[ ! -f "$SSH_KEY" ]]; then
    echo "ERRORE: chiave SSH non trovata: $SSH_KEY" >&2
    exit 1
fi

echo "Verifica connessione SSH a $SSH_TARGET:$SSH_PORT..."
ssh \
    -p "$SSH_PORT" \
    -i "$SSH_KEY" \
    -o ConnectTimeout=10 \
    "$SSH_TARGET" \
    true

local_user="$(id -un)"
local_group_id="$(id -g)"
ownership_repair_paths=()

for artifact_path in \
    "$SCRIPT_DIR/.deploy-build" \
    "$CORE_PROJECT/dist" \
    "$CORE_PROJECT/node_modules" \
    "$PWA_PROJECT/dist" \
    "$PWA_PROJECT/node_modules" \
    "$PWA_PROJECT/.angular"; do
    [[ -e "$artifact_path" ]] || continue

    if [[ -n "$(find "$artifact_path" ! -user "$local_user" -print -quit 2>/dev/null)" ]]; then
        ownership_repair_paths+=("$artifact_path")
    fi
done

if ((${#ownership_repair_paths[@]} > 0)); then
    echo "Sono presenti artefatti creati da precedenti esecuzioni locali con sudo."
    echo "Verrà richiesta una sola volta la password sudo di questo Mac per ripristinarne il proprietario."

    sudo chown \
        -R \
        "$(id -u):$local_group_id" \
        "${ownership_repair_paths[@]}"

    for artifact_path in "${ownership_repair_paths[@]}"; do
        if [[ -n "$(find "$artifact_path" ! -user "$local_user" -print -quit 2>/dev/null)" ]]; then
            echo "ERRORE: impossibile ripristinare il proprietario di $artifact_path" >&2
            exit 1
        fi
    done
fi

cd "$SCRIPT_DIR"

EXPORT_DIR="$LOCAL_DEPLOY_DIR" ./deploy.sh

shopt -s nullglob
installer_packages=("$LOCAL_DEPLOY_DIR"/liparios-installer-pack-*.zip)
shopt -u nullglob

if ((${#installer_packages[@]} != 1)); then
    echo "ERRORE: atteso un solo pacchetto ZIP, trovati ${#installer_packages[@]}." >&2
    exit 1
fi

ssh \
    -p "$SSH_PORT" \
    -i "$SSH_KEY" \
    "$SSH_TARGET" \
    "rm -rf -- '$REMOTE_DEPLOY_DIR' && install -d -m 700 '$REMOTE_DEPLOY_DIR'"

scp \
    -P "$SSH_PORT" \
    -i "$SSH_KEY" \
    "$LOCAL_DEPLOY_DIR/lipari-os-installer.sh" \
    "${installer_packages[0]}" \
    "$LOCAL_DEPLOY_DIR/readme.md" \
    "$SSH_TARGET:$REMOTE_DEPLOY_DIR/"

echo "Avvio installer remoto: può essere richiesta la password sudo del computer Ubuntu."

ssh \
    -tt \
    -p "$SSH_PORT" \
    -i "$SSH_KEY" \
    "$SSH_TARGET" \
    "chmod +x '$REMOTE_DEPLOY_DIR/lipari-os-installer.sh' && sudo '$REMOTE_DEPLOY_DIR/lipari-os-installer.sh'"
