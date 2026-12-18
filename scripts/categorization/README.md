# Лемматизация и кластеризация запросов

В папке находятся два скрипта для обработки запросов в PostgreSQL и две автономные Python-утилиты для CSV. Все команды запускаются из корня проекта.

## lemmatize-requests.js

Лемматизирует запросы из `common.requests` и объединяет разные словоформы в группы.

Скрипт:

1. разбивает новые запросы на слова;
2. получает нормальные формы через HTTP-сервис `services/lemmatizer/app.py` на базе `pymorphy3`;
3. заполняет справочник `common.request_words` и связи `common.requests_words`;
4. строит для каждого запроса отсортированный набор уникальных лемм;
5. создаёт группы в `common.request_groups` и проставляет `common.requests.group_id`;
6. выбирает самый короткий запрос группы как `canonical_request`.

Перед запуском нужны PostgreSQL и запущенный лемматизатор:

```bash
python services/lemmatizer/app.py
npm run lemmatize
```

Адрес сервиса задаётся через `LEMMATIZER_API_URL`, по умолчанию — `http://localhost:5001`. Скрипт применяет `services/lemmatizer/schema.sql`, обрабатывает только запросы без разбора и новые слова, поэтому подходит для регулярного повторного запуска после пополнения ядра.

Используется, в частности, перед `scripts/add-wordstat-candidates.js`: канонические представители групп позволяют не собирать Wordstat для каждой словоформы отдельно.

## lemmatize-gsc-queries.js

Группирует уникальные значения `query` из `gsc.top_queries_by_page` по тому же принципу, что и `lemmatize-requests.js`.

Скрипт переиспользует `common.request_words` и `common.request_groups`. Если запрос GSC уже встречался в `common.requests`, он получает ту же группу. Затем `group_id` проставляется во все строки `gsc.top_queries_by_page` с совпадающим текстом запроса, независимо от URL и периода.

```bash
python services/lemmatizer/app.py
npm run lemmatize:gsc-queries
```

Требуются PostgreSQL, запущенный лемматизатор и таблица `gsc.top_queries_by_page`. Повторный запуск обрабатывает только запросы с `group_id IS NULL`.

## lemmatize_file.py

Автономно лемматизирует фразы из CSV без БД, Flask-сервиса и сети. Использует `pandas`, `pymorphy3` и русские словари `pymorphy3-dicts-ru`.

Входной файл по умолчанию должен содержать колонку `request`. Другое имя колонки задаётся через `--col`, разделитель — через `--sep`.

```bash
python scripts/categorization/lemmatize_file.py файл.csv
python scripts/categorization/lemmatize_file.py файл.csv --col query --sep ";"
```

Результат сохраняется рядом как `<файл>_lemmas.csv`. К исходным колонкам добавляются:

- `lemmas` — слова фразы в нормальной форме в исходном порядке;
- `lemma_key` — отсортированные уникальные леммы для поиска дублей с разным порядком и формой слов.

Латиница и цифры не изменяются. Кириллические слова приводятся к нижнему регистру, а `ё` — к `е`.

При использовании окружения лемматизатора:

```bash
services/lemmatizer/venv/bin/pip install pandas
services/lemmatizer/venv/bin/python scripts/categorization/lemmatize_file.py файл.csv
```

## cluster_requests_local.py

Выполняет локальную кластеризацию фраз из CSV методами TF-IDF и KMeans, без БД и сети. Требуются `pandas` и `scikit-learn`.

Входной CSV должен содержать колонку `request`. Если есть числовая колонка `impressions`, она используется для суммарных показов кластеров и сортировки фраз внутри них.

```bash
python scripts/categorization/cluster_requests_local.py файл.csv --k 12
python scripts/categorization/cluster_requests_local.py файл.csv --auto
```

- `--k N` задаёт число кластеров, по умолчанию — 12.
- `--auto` подбирает число кластеров от 5 до 25 по метрике silhouette.

Векторизация использует слова и биграммы; признаки, встречающиеся только один раз, отбрасываются. В консоль выводятся размеры кластеров, основные термины и примеры фраз. Результат сохраняется рядом как `<файл>_clusters.csv` с дополнительной колонкой `cluster`.

Дополнительная документация сервиса лемматизации и описание таблиц: `services/lemmatizer/README.md`.
