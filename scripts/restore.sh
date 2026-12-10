#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
# Restaura um backup gerado por scripts/backup.sh.
#
#   ./scripts/restore.sh backups/db-AAAAMMDD-HHMM.dump [backups/uploads-AAAAMMDD-HHMM.tar.gz] --sim
#
# ATENÇÃO: substitui TODOS os dados atuais do banco (e, se informado,
# os arquivos enviados) pelos do backup. Por isso exige "--sim" no fim.
#
# Dica: para conferir um backup sem mexer no banco de verdade, restaure
# num banco de teste:  DB_NAME=colegio_cristao_teste ./scripts/restore.sh ... --sim
# (o banco de teste é criado se não existir)
#
# Variáveis: PG_CONTAINER, DB_NAME, DB_USER, BACKEND_CONTAINER, UPLOADS_PATH
# (mesmos padrões do backup.sh)
# ─────────────────────────────────────────────────────────────
set -euo pipefail

PG_CONTAINER="${PG_CONTAINER:-cc_postgres}"
DB_NAME="${DB_NAME:-colegio_cristao}"
DB_USER="${DB_USER:-cc_user}"
BACKEND_CONTAINER="${BACKEND_CONTAINER:-cc_backend}"
UPLOADS_PATH="${UPLOADS_PATH:-}"

DB_FILE="${1:-}"
UP_FILE=""
CONFIRM=""
for arg in "${@:2}"; do
  if [ "$arg" = "--sim" ]; then CONFIRM="sim"; else UP_FILE="$arg"; fi
done

if [ -z "$DB_FILE" ] || [ ! -f "$DB_FILE" ]; then
  echo "Uso: $0 <db-....dump> [uploads-....tar.gz] --sim"; exit 1
fi
if [ "$CONFIRM" != "sim" ]; then
  echo "Isto vai SUBSTITUIR os dados do banco '$DB_NAME'${UP_FILE:+ e os arquivos enviados}."
  echo "Rode de novo com --sim no fim para confirmar."; exit 1
fi

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

# Cria o banco se não existir (útil para restaurar num banco de teste)
if ! docker exec "$PG_CONTAINER" psql -U "$DB_USER" -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1; then
  log "Criando o banco $DB_NAME"
  docker exec "$PG_CONTAINER" createdb -U "$DB_USER" "$DB_NAME"
fi

log "Banco: restaurando $DB_FILE em $DB_NAME"
docker exec -i "$PG_CONTAINER" pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists --no-owner --single-transaction < "$DB_FILE"
log "Banco: ok"

if [ -n "$UP_FILE" ]; then
  [ -f "$UP_FILE" ] || { log "ERRO: $UP_FILE não existe."; exit 1; }
  if [ -n "$UPLOADS_PATH" ]; then
    log "Arquivos: extraindo em $UPLOADS_PATH"
    mkdir -p "$UPLOADS_PATH"
    # Backup feito do container vem dentro de "uploads/"; o de pasta local, não
    if tar -tzf "$UP_FILE" | head -1 | grep -q '^uploads/'; then
      tar -xzf "$UP_FILE" -C "$UPLOADS_PATH" --strip-components=1
    else
      tar -xzf "$UP_FILE" -C "$UPLOADS_PATH"
    fi
  else
    log "Arquivos: copiando para $BACKEND_CONTAINER:/app"
    # O tar do backup contém a pasta "uploads/"
    gunzip -c "$UP_FILE" | docker cp - "$BACKEND_CONTAINER:/app"
  fi
  log "Arquivos: ok"
fi

log "Restauração concluída. Reinicie o backend: docker compose restart backend"
