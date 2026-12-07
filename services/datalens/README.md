# DataLens Metadata

Сервис синхронизирует метаданные Yandex DataLens в PostgreSQL и предоставляет их через read-only HTTP API. Строки данных чартов не запрашиваются и не сохраняются.

## Что сохраняется

- чарты QL, Wizard и Editor, дашборды, датасеты, подключения и воркбуки;
- названия, описания, типы, ревизии `saved`/`published`, параметры и значения по умолчанию;
- описания виджетов дашбордов в `dashboardDescription` и признак их отображения `descriptionEnabled`; если у самого чарта описание пустое, `description` заполняется из описания виджета;
- поля, формулы и использование полей в чартах;
- зависимости и зависимые объекты через `getEntriesRelations`;
- исходные конфигурации с удалением секретных значений;
- текущее состояние, история версий, мягкие удаления и статусы синхронизаций.

Схема — `services/datalens/schema.sql`, применяется автоматически при каждом запуске.

## Авторизация DataLens

Используется сервисный аккаунт с `datalens.metaReader` и `datalens.visitor`. Для audit-запросов метаданных рабочее место DataLens не требуется. `getChartData` сервис не вызывает.

Положите полный авторизованный ключ, включая `private_key`, в файл на VDS:

```text
/opt/api-automation/tokens/datalens-service-account.json
```

Файл не должен попадать в Git. Права на него должны позволять чтение только пользователю, под которым работает коллектор.

`services/datalens/config.json` содержит несекретные идентификаторы организации и воркбуков. Их можно переопределить:

```bash
DATALENS_ORG_ID=<org-id>
DATALENS_WORKBOOK_IDS=<workbook-id-1>,<workbook-id-2>
DATALENS_SA_KEY_PATH=/opt/api-automation/tokens/datalens-service-account.json
```

## Синхронизация

```bash
npm run collect:datalens
# Принудительная полная сверка:
DATALENS_FULL_SYNC=true node scripts/run-service.js datalens
```

Первый запуск всегда полный. Следующие используют `getAuditEntriesUpdates` с перекрытием интервала 5 минут. Checkpoint передвигается только при отсутствии ошибок объектов.

Cron на VDS:

```cron
*/15 * * * * cd /opt/api-automation && cron/datalens-metadata.sh >> logs/services/datalens/sync_$(date +\%Y\%m\%d).log 2>&1
17 3 * * * cd /opt/api-automation && DATALENS_FULL_SYNC=true cron/datalens-metadata.sh >> logs/services/datalens/full_$(date +\%Y\%m\%d).log 2>&1
```

`flock` предотвращает одновременное выполнение двух синхронизаций. Сервис `enabled: false` в общем `config/services.json`: расписание отдельное, в общий батч он не входит.

## Read-only API

По умолчанию API слушает только `127.0.0.1:3080` и не открыт наружу.

```bash
npm run datalens:api
```

Установка как пользовательского systemd-сервиса на VDS:

```bash
mkdir -p ~/.config/systemd/user
cp services/datalens/datalens-api.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now datalens-api.service
systemctl --user status datalens-api.service
```

Для доступа с локального компьютера:

```bash
ssh -L 3080:127.0.0.1:3080 <ssh-host>
```

Endpoints:

```text
GET /api/datalens/v1/charts?workbookId=<id>&updatedSince=<date-time>&page=1&pageSize=50
GET /api/datalens/v1/charts/{entryId}
GET /api/datalens/v1/charts/{entryId}/fields
GET /api/datalens/v1/charts/{entryId}/relations
GET /api/datalens/v1/datasets/{entryId}
GET /api/datalens/v1/sync/status
GET /api/datalens/v1/openapi.json
GET /health
```

Для внешнего bind задайте `DATALENS_API_HOST` и обязательный `DATALENS_API_TOKEN`. Тогда все запросы, кроме `/health`, требуют `Authorization: Bearer <token>`. Публичный bind без токена приложение запрещает.

## Проверки

```bash
npm run test:datalens
```

Интеграционная проверка реального чарта использует идентификатор из `DATALENS_TEST_CHART_ID` и не выводит строки данных:

```bash
DATALENS_TEST_CHART_ID=<entry-id> \
DATALENS_SA_KEY_PATH=<local-key-path> \
node tests/test-datalens.js
```
