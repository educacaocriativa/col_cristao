#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
# Backup do Colégio Cristão: banco de dados + arquivos enviados.
#
# Gera, em $BACKUP_DIR:
#   db-AAAAMMDD-HHMM.dump          (pg_dump, formato custom)
#   uploads-AAAAMMDD-HHMM.tar.gz   (materiais, livros e provas)
# e apaga os backups com mais de $KEEP_DAYS dias.
#
# Uso (na pasta do projeto, no servidor):
#   ./scripts/backup.sh
#
# Agendar todo dia às 2h (crontab -e):
#   0 2 * * * cd /caminho/col_cristao && ./scripts/backup.sh >> backups/backup.log 2>&1
#
# Variáveis (todas opcionais):
#   BACKUP_DIR         pasta de destino            (padrão: ./backups)
#   KEEP_DAYS          dias de retenção            (padrão: 14)
#   PG_CONTAINER       container do Postgres       (padrão: cc_postgres)
#   DB_NAME / DB_USER  banco e usuário             (padrão: colegio_cristao / cc_user)
#   BACKEND_CONTAINER  container do backend        (padrão: cc_backend)
#   UPLOADS_PATH       pasta local dos uploads; se informada, é usada
#                      no lugar do container do backend
#
# IMPORTANTE: copie a pasta de backups para fora do servidor também
# (outro servidor, Google Drive, S3...). Backup no mesmo disco não
# protege contra perda do servidor.
# ─────────────────────────────────────────────────────────────
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
PG_CONTAINER="${PG_CONTAINER:-cc_postgres}"
DB_NAME="${DB_NAME:-colegio_cristao}"
DB_USER="${DB_USER:-cc_user}"
BACKEND_CONTAINER="${BACKEND_CONTAINER:-cc_backend}"
UPLOADS_PATH="${UPLOADS_PATH:-}"

STAMP="$(date +%Y%m%d-%H%M)"
mkdir -p "$BACKUP_DIR"
DB_FILE="$BACKUP_DIR/db-$STAMP.dump"
UP_FILE="$BACKUP_DIR/uploads-$STAMP.tar.gz"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

# ── Banco ──
log "Banco: gerando $DB_FILE"
docker exec "$PG_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$DB_FILE.tmp"
# Confere se o arquivo é um dump válido antes de aceitar
if ! docker exec -i "$PG_CONTAINER" pg_restore --list < "$DB_FILE.tmp" > /dev/null; then
  rm -f "$DB_FILE.tmp"
  log "ERRO: o dump do banco saiu inválido."
  exit 1
fi
mv "$DB_FILE.tmp" "$DB_FILE"
log "Banco: ok ($(du -h "$DB_FILE" | cut -f1))"

# ── Arquivos enviados ──
if [ -n "$UPLOADS_PATH" ]; then
  if [ -d "$UPLOADS_PATH" ]; then
    log "Arquivos: compactando $UPLOADS_PATH"
    tar -czf "$UP_FILE" -C "$UPLOADS_PATH" .
  else
    log "AVISO: UPLOADS_PATH=$UPLOADS_PATH não existe; arquivos não copiados."
  fi
elif docker ps --format '{{.Names}}' | grep -qx "$BACKEND_CONTAINER"; then
  log "Arquivos: copiando /app/uploads de $BACKEND_CONTAINER"
  docker cp "$BACKEND_CONTAINER:/app/uploads" - | gzip > "$UP_FILE"
else
  log "AVISO: container $BACKEND_CONTAINER não está rodando e UPLOADS_PATH não foi informado; arquivos não copiados."
fi
[ -f "$UP_FILE" ] && log "Arquivos: ok ($(du -h "$UP_FILE" | cut -f1))"

# ── Retenção ──
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'uploads-*.tar.gz' \) -mtime +"$KEEP_DAYS" -print -delete \
  | sed 's/^/  removido (antigo): /'

log "Backup concluído."
