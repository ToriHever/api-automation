#!/bin/bash

# ПОЧАСОВЫЕ ПРОВЕРКИ СОСТОЯНИЯ СИСТЕМЫ

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

cd "$PROJECT_DIR" || exit 1

# Активных почасовых проверок нет.