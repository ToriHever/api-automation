#!/bin/bash

# ВЕЧЕРНИЙ ЗАПУСК КОЛЛЕКТОРОВ
# Может запускать другие сервисы или проверки

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

echo "🌙 Вечерний запуск системы сбора данных API"
echo "📁 Папка проекта: $PROJECT_DIR"
echo "🕐 Время запуска: $(date)"

cd "$PROJECT_DIR" || exit 1

# Дополнительные сервисы можно запускать вечером (например, менее критичные)
# node scripts/run-service.js clarity
# node scripts/run-service.js yandex-metrika