#!/usr/bin/env bash
# 本地开发用 MySQL（datadir=tmp/mysql-data, port=3307，与 backend/.env 的 DATABASE_URL 对应）
# 用法: scripts/local-mysql.sh start|stop|status
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MYSQLD="${MYSQLD:-/usr/local/mysql/bin/mysqld}"
DATA_DIR="$ROOT/tmp/mysql-data"
RUN_DIR="$ROOT/tmp/mysql-run"
PORT="${MYSQL_PORT:-3307}"
PID_FILE="$RUN_DIR/mysql.pid"

is_up() { nc -z 127.0.0.1 "$PORT" >/dev/null 2>&1; }

case "${1:-start}" in
  start)
    if is_up; then echo "MySQL already listening on 127.0.0.1:$PORT"; exit 0; fi
    if [ ! -d "$DATA_DIR" ]; then
      echo "datadir not found: $DATA_DIR" >&2
      echo "初始化: $MYSQLD --initialize-insecure --datadir=$DATA_DIR" >&2
      exit 1
    fi
    mkdir -p "$RUN_DIR"
    rm -f "$RUN_DIR/mysql.sock" "$RUN_DIR/mysql.sock.lock" "$PID_FILE"
    nohup "$MYSQLD" \
      --datadir="$DATA_DIR" \
      --port="$PORT" \
      --socket="$RUN_DIR/mysql.sock" \
      --pid-file="$PID_FILE" \
      --log-error="$RUN_DIR/mysql.log" \
      --mysqlx=OFF >/dev/null 2>&1 &
    for _ in $(seq 1 30); do
      if is_up; then echo "MySQL started on 127.0.0.1:$PORT (datadir=$DATA_DIR)"; exit 0; fi
      sleep 1
    done
    echo "MySQL failed to start, see $RUN_DIR/mysql.log" >&2
    tail -20 "$RUN_DIR/mysql.log" >&2 || true
    exit 1
    ;;
  stop)
    if [ -f "$PID_FILE" ]; then
      kill "$(cat "$PID_FILE")" 2>/dev/null || true
      sleep 2
    fi
    pkill -f "mysqld.*--datadir=$DATA_DIR" 2>/dev/null || true
    echo "MySQL stopped (port $PORT)"
    ;;
  status)
    if is_up; then echo "MySQL UP on 127.0.0.1:$PORT"; else echo "MySQL DOWN on 127.0.0.1:$PORT"; exit 1; fi
    ;;
  *)
    echo "usage: $0 start|stop|status" >&2
    exit 2
    ;;
esac
