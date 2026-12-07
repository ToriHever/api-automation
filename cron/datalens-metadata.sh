#!/bin/bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"
mkdir -p logs/services/datalens

exec flock -n /tmp/datalens-metadata.lock node scripts/run-service.js datalens
