#!/bin/sh
# Cria as tabelas num banco vazio (usado pelo serviço "banco" do docker-compose.aws.yml).
# Roda os mesmos arquivos, na mesma ordem, que o docker-compose.yml usa.
# Tudo numa transação: se um arquivo falhar, nada fica pela metade.
set -eu

if [ "$(psql -tAc "SELECT to_regclass('public.users') IS NOT NULL")" = "t" ]; then
  echo "O banco $PGDATABASE já tem as tabelas. Nada foi alterado."
  exit 1
fi

files=$(grep -o '[a-z_]*\.sql:/docker-entrypoint-initdb' /docker-compose.yml | cut -d: -f1)
[ -n "$files" ] || { echo "Nenhum arquivo .sql encontrado no docker-compose.yml."; exit 1; }

set --
for f in $files; do set -- "$@" -f "/sql/$f"; done
psql -q -1 -v ON_ERROR_STOP=1 "$@"

echo "Tabelas criadas: $(psql -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")"
