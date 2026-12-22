# GSC-дашборды в DataLens

Документация того, что живёт **только в DataLens** (QL-чарты, датасеты, RichText-формулы) —
это не хранится в БД/репозитории, поэтому легко забыть логику. SQL-вью, на которых всё
строится, — в [schema.sql](schema.sql).

Несмотря на название файла, в [schema.sql](schema.sql) заодно лежит и `analytics.v_ga4_web_vitals_daily`
(Core Web Vitals из GA4, не GSC) — см. раздел «Web Vitals (Wizard-чарты)» ниже.

## Паспорт дашборда и как получать живое состояние

Основной дашборд — **«Маркетинг DDG»**:

- `dashboardId` = `z338f37snufsk`, воркбук `quup5u811twmb`, `orgId` = `bpfgjuqo1guku40crb91`.
- В этом воркбуке ровно **1 дашборд** и **4 вкладки** (проверено живым запросом
  `getDashboard` к `https://api.datalens.tech/rpc` 2026-12-22; на момент выгрузки
  `savedId == publishedId` — черновиков чартов/дашборда, отличающихся от публикации, нет).

Метаданные воркбука синхронизируются сервисом `services/datalens/` в PostgreSQL (схема
`datalens.*`) и отдаются через read-only HTTP API на VDS (`127.0.0.1:3080`, см.
[services/datalens/README.md](../datalens/README.md)). ⚠️ Полная синхронизация по cron —
только раз в неделю (понедельник 03:17), инкрементальной в cron сейчас нет. Поэтому
для сверки с правками «прямо сегодня» БД метаданных отстаёт — надо либо запустить
`DATALENS_FULL_SYNC=true node scripts/run-service.js datalens`, либо читать напрямую
через `services/datalens/DatalensApiClient.js` (`getWorkbookEntries`, `getDashboard`,
`getWizardChart`/`getQLChart`, `getDataset`, `getEntriesRelations`). Сервисный аккаунт
имеет роли `datalens.metaReader` и `datalens.visitor` — **только чтение** (создавать,
править или удалять чарты/дашборд он не может).

Актуальный состав вкладок дашборда «Маркетинг DDG» (живой API, 2026-12-22):

| Вкладка (`tabId`) | Виджетов чартов / уникальных `chartId` | Статус / комментарий |
|---|---|---|
| Детальная статистика кластеров (`PW`) | 45 / 44 | Большой набор QL и Wizard-чартов (TopVisor, GSC, SERP, WordStat, WebVitals, KPI-блоки, лонг-тейлы). Сводная WebVitals `4zet2mjuocsan` вставлена **дважды** одним и тем же чартом (`lgb` «Сводная» и `Yxx` «WebVitals — Сводная таблица»). 25 локальных селекторов. В этом файле расписаны только GSC-чарты из спецификации ниже. |
| Семантическое ядро (`j8x`) | 17 / 17 (16 живых + 1 мёртвая ссылка) | 15 локальных селекторов. Ссылка `chartId = lbgo4jpni7a25` (виджет `Nn2` «Тренд запросов») ведёт на **удалённый чарт** (`getWizardChart` → 404 `NOT_EXIST_ENTRY`) — сломанный виджет, согласовано к удалению с вкладки. Остальные чарты вкладки (WordStat/dynamics, доли хабов/кластеров/интентов и т.д.) спецификацией этого файла не покрываются. |
| Блог (`ARA`) | 10 / 10 | 3 параметрических селектора: `date_from` (дефолт `__relative_-3M`), `date_to` (`__relative_-0d`), `site` (`['ru']`). Полная спецификация ниже. |
| База Зананий (`gw2`) | 0 / 0 | Пустая вкладка (0 виджетов, локальных селекторов тоже нет — общие параметры берутся со стороны дашборда/других вкладок). Оставлена намеренно под будущий раздел по решению от 2026-12-22. ⚠️ В названии опечатка: «Зананий» вместо «Знаний». |

## Источник данных

`gsc.search_console` — сырые данные Google Search Console (event_date, request, target_url → id
из `common.site_map`, clicks, impressions, ctr, position). Коллектор: `services/gsc/GSCCollector.js`.

⚠️ Ежедневный сбор был нестабилен с октября 2025 по конец апреля 2026 (сбои cron).
Полноценная непрерывная история есть примерно с конца апреля 2026 — из-за этого сравнение
«год к году» на некоторых страницах/кластерах может показывать пусто за `previous`,
это не баг чарта.

## Цепочка вью (services/analytics/schema.sql)

Все перечисленные ниже вью и функция `analytics.web_vitals_rating` проверены на боевой БД
(существуют на 2026-12-22).

```
topvisor.dim_keywords/dim_groups/dim_projects
      │
      ├──▶ v_topvisor_keyword_cluster_map  — request → project_name/cluster_topvisor_name
      │                                       (по тексту, не по target)
      └──▶ v_topvisor_group_target_urls    — project_name/cluster_topvisor_name → url_norm
                                            (только там, где target проставлен; в схеме
                                            analytics.*)

Обе переиспользуются и в v_gsc_requests_daily ниже, и напрямую в QL-чартах
(параметризация через внешний WHERE — см. комментарий над ними в schema.sql).

gsc.search_console
      │
      ▼
v_gsc_requests_daily   — + url, project_name/cluster_topvisor_name: COALESCE, target-URL страницы
      │                    (v_topvisor_group_target_urls) ПРИОРИТЕТНЕЕ текста запроса
      │                    (v_topvisor_keyword_cluster_map) — текст только фолбэк для страниц
      │                    без известного target. Обратный порядок ломает данные, см.
      │                    "Известные грабли". is_cluster_keyword остаётся строго текстовым
      │                    (отдельное понятие — "заведена ли именно эта фраза как ключевая",
      │                    не атрибуция страницы). is_brand (common.brand_keywords),
      │                    site (RU/EN/other по домену common.site_map.url). Без ограничения
      │                    по периоду — фильтруй event_date снаружи, индексы на нём есть.
      ▼
v_gsc_requests_agg     — current/prev (скользящие 30 дней), БЕЗ бренда (NOT is_brand),
      │                    группировка request × project_name × cluster_topvisor_name
      ▼
v_gsc_requests_kpi     — готовые ТОП3/5/10/все (bucket) × режим all/keywords_only (mode) ×
                           project_name/cluster_topvisor_name, current/prev + %-динамика

v_gsc_requests_daily (is_brand) ──▶ v_gsc_requests_kpi_brand — та же bucket-логика,
                                      но только site (RU/EN), без project/cluster/mode

v_gsc_requests_daily ──▶ v_gsc_longtail_requests — current/prev (60/60 дней скользящих,
                            шире, чем в v_gsc_requests_agg) пивот на уровне request × url
                            (не агрегирует по url — один запрос может ранжироваться сразу
                            по нескольким страницам), is_long_tail (только word_count >= 3,
                            без условия по объёму показов — эксперимент, см. schema.sql),
                            dyn_ctr_pct/dyn_clicks_pct/position_delta_abs для поиска
                            аномалий (просадка CTR/кликов при стабильной позиции)

gsc.search_console + TopVisor ──▶ v_gsc_monthly / v_gsc_yearly — сводка по месяцам/годам
                                      (не часть основной цепочки, строится напрямую из
                                      gsc.search_console)
```

`product_name`/`common.products` в цепочке больше нет — таблица содержала дубли по `url_id`,
JOIN на неё размножал строки `gsc.search_console` и искажал средние. Дропнута
(`DROP TABLE common.products CASCADE`). "Продуктом"/меткой страницы служит связка
`project_name`/`cluster_topvisor_name` через TopVisor.

Брендовые запросы определяются через `common.brand_keywords`:
```sql
EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
```

## Параметры дашборда и правило кавычек (QL-чарт vs SQL-датасет)

**Глобальные параметры на вкладке «Блог»** — три селектора (параметрических, `sourceType: manual`):
- `date_from` (Date, дефолт селектора `__relative_-3M` — 3 месяца назад);
- `date_to` (Date, дефолт селектора `__relative_-0d` — текущая дата; учитывайте, что текущие
  сутки GSC неполные);
- `site` (String, дефолт селектора `["ru"]`; допустимые значения в SQL: `all` / `ru` / `en`).

Внутри самих QL-чартов и SQL-датасетов объявлены те же параметры, но со своими дефолтами
(в QL-чартах сейчас `site` по умолчанию `"ru"`, у датасетов `site` тоже `"ru"`). Селектор на
вкладке перекрывает дефолты чартов. **Параметр обязан и быть объявлен в параметрах чарта/датасета
с дефолтом, и быть вызван в SQL:**
- объявлен в датасете, но **не вызван в SQL** → селектор сайта молча игнорируется (так сейчас
  в датасете матрицы П1);
- вызван в SQL (`{{engine}}`), но **не объявлен в параметрах** QL-чарта → параметр не имеет
  значения по умолчанию/обработки (так сейчас в Б2 — см. блок Б2).

⚠️ **Кавычки вокруг параметров: QL-чарт vs SQL-источник датасета.**
- В **QL-чартах** параметр подставляется строковым литералом (`'2026-11-01'`), поэтому в SQL
  пишем `{{date_from}}::date` и `{{site}}` **без кавычек**.
- В SQL-источнике (`subsql`, тип `PG_SUBSELECT`) **датасета** подстановка текстовая — нужны
  кавычки самим: `'{{date_from}}'::date` и `'{{site}}'`. Без кавычек `2026-11-01` читается как
  арифметика (`2026-11-1 = 2014`) и падает с `cannot cast type integer to date`.

У всех параметров в датасете должны быть **дефолты** — иначе валидация отправит в БД
`{{date_from}}` как есть и упадёт с `syntax error at or near "{"`. Имена параметров должны
посимвольно совпадать с плейсхолдерами (`site`, а не `Site` и без пробелов), иначе ошибка
`ERR.DS_API.SOURCE_CONFIG.TEMPLATE_INVALID` (`Key site not found`).

## Вкладка «Блог»

Всё строится на колонке `common.site_map.section` (миграция
`services/gsc/migrations/2026-12-18_site_map_section.sql`) и функции `common.url_section(url)` —
классифицирует URL по пути для обоих доменов (`.ru`/`.net`) и `www`. Для `traffic_organic_landing.page`
используем функцию напрямую, а не JOIN на `site_map`: свежие страницы (дайджесты) могут быть
в трафике, но ещё не попасть в `site_map` (~1% сессий).

⚠️ **Трафик — только RU, только органика, помесячно.** Источник `reports.traffic_organic_landing`
(source × engine × page × month, с 2024-10) не содержит `ddos-guard.net` — у страниц англ. домена
колонки трафика 0. `traffic_daily` (дневной, оба источника) на уровне хоста, без страниц —
для раздела блога не подходит.

Состав вкладки «Блог» по живому API (2026-12-22): 10 виджетов чартов + 3 селектора выше.

| Блок | `chartId` / `widgetId` | Название чарта (live) | Тип чарта | Датасет / источник |
|---|---|---|---|---|
| Б1 KPI | `7pn35clwgdoqp` (`eqx`) | Клики Блог — GSC | QL, `metric2_ql_node` | QL SQL (Б1), поле `clicks` |
| Б1 KPI | `i0yei12pss480` (`xBD`) | Индикатор — Показы Блог — GSC | QL, `metric2_ql_node` | QL SQL (Б1), поле `impressions` |
| Б1 KPI | `ucaqxs9mwjeoc` (`53D`) | Индикатор — CTR Блог — GSC | QL, `metric2_ql_node` | QL SQL (Б1), поле `ctr` |
| Б1 KPI | `i0yenabzudik0` (`Wkz`) | Индикатор — Ср.Поз Блог — GSC | QL, `metric2_ql_node` | QL SQL (Б1), поле `avg_position` |
| Б2 трафик | `ygexlvzybtx4g` (`yBl`) | График — Трафик Блог — GA и Метрика | QL, `d3_ql_node` (линейный) | QL SQL (Б2) |
| Б3 таблица страниц | `m42lnpsvg75w4` (`qBj`) | Таблица — Страницы Блог (KPI & Trafic) — GA и Метрика | QL, `table_ql_node` | QL SQL (Б3) |
| П1 матрица | `i0yy0mza8e5k0` (`mlz`) | Тепловая матрица пересечений (обзор) — Сводная таблица | Wizard, `pivotTable` | Датасет `l310o8ld31663` |
| Каннибалы | `q879kiy4kdfk8` (`53p`) | Запросы-канибалы(детальный) — Таблица (на дашборде подпись «Страницы-канибалы(детальный)») | Wizard, `flatTable` с полем-деревом | Датасет `ewuukrarf0jcw` |
| Н1 нестабильность | `sb01nz97m0tga` (`mlD`) | Точечная диаграмма — Карта нестабильности запросов | Wizard, `scatter` | Датасет `p8xxn9tr8xau7` |
| Н2 приоритеты | `k3t3218xfff02` (`vBo`) | Таблица — Приоритеты к оптимизации запросов (канибалов) *(название историческое — по данным это стабильность, не каннибалы)* | Wizard, `flatTable` | Датасет `p8xxn9tr8xau7` |

### Б1: KPI-плитки GSC блога (4 QL-чарта)

Четыре QL-чарта (`metric2_ql_node`) с **одинаковым SQL** (проверено по API 2026-12-22 — у всех
четырёх `queryValue` совпадает с SQL ниже символ в символ), каждый берёт своё поле в `measures`:
`clicks`, `impressions`, `ctr`, `avg_position`. CTR взвешенный (`SUM(clicks)/SUM(impressions)`),
позиция взвешенная по показам. Параметры в каждом QL-чарте объявлены: `date_from` (дефолт
`__relative_-30d`), `date_to` (`__relative_-0d`), `site` (String, дефолт `"ru"`).

```sql
SELECT
    SUM(sc.clicks) AS clicks,
    SUM(sc.impressions) AS impressions,
    SUM(sc.clicks)::float / NULLIF(SUM(sc.impressions), 0) AS ctr,
    SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS avg_position
FROM gsc.search_console sc
JOIN common.site_map sm ON sm.id = sc.target_url
WHERE sm.section = 'blog'
    AND sc.event_date >= {{date_from}}::date
    AND sc.event_date <= {{date_to}}::date
    AND ({{site}} = 'all'
         OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = {{site}})
```

### Б2: Трафик блога — GA4 vs Метрика (`ygexlvzybtx4g`)

Тип: QL-чарт, линейный (`d3_ql_node`). Слоты: ось X = `month`, Y = `sessions`, цвета/легенда
(`data.colors`) = `source` — две линии `ga4` и `metrika` (проверено по живому конфигу).

Фактический SQL в чарте (проверен по API):

```sql
SELECT
    l.month,
    l.source,
    SUM(l.sessions) AS sessions
FROM reports.traffic_organic_landing l
WHERE common.url_section(l.page) = 'blog'
    AND l.month >= date_trunc('month', {{date_from}}::date)::date
    AND l.month <= date_trunc('month', {{date_to}}::date)::date
    AND ({{engine}} = 'all' OR l.engine = {{engine}})
GROUP BY l.month, l.source
ORDER BY l.month
```

Точки — месяцы (`date_from`/`date_to` округляются до границ месяцев `date_trunc`).

⚠️ **Расхождения параметров Б2 в DataLens (зафиксировано аудитом 2026-12-22):**
1. В SQL используется `{{engine}}`, но в списке параметров чарта (`data.params`) объявлены
   только `date_from` (дефолт `__relative_-24M`), `date_to` (`__relative_-0d`) и **`site`**
   (String, дефолт `"ru"`). Параметра **`engine` в параметрах чарта нет**, и селектора
   `engine` на вкладке «Блог» нет (на вкладке только 3 селектора: `date_from`, `date_to`, `site`).
   Чтобы фильтр поисковой системы работал без ошибок — либо добавить в параметры чарта
   `engine` (String, дефолт `all`) и селектор на вкладку, либо убрать `{{engine}}` из SQL.
2. `site` объявлен, но в SQL Б2 **не используется** — источник трафика RU-only, поэтому при
   `site = 'en'` график продолжает рисовать RU-трафик (для остальных чартов блога при `en`
   значения при этом меняются на англ. домен). Это ограничение источника трафика.

### Б3: Таблица страниц блога — KPI + трафик (`m42lnpsvg75w4`)

QL-чарт «Таблица» (`table_ql_node`). Отображаемые колонки (порядок в чарте): `url`, `clicks`,
`impressions`, `ctr`, `position`, `ga4_sessions`, `metrika_sessions`. Параметры в чарте:
`date_from` (дефолт `__relative_-12M`), `date_to` (`__relative_-0d`), `site` (дефолт `"ru"`).
SQL в чарте **полностью совпадает** с блоком ниже (сверено по API 2026-12-22). Строка = страница,
драйвер — GSC (`LEFT JOIN` трафика): страница без GSC-показов за период, но с трафиком, в
таблицу не попадёт.

```sql
WITH gsc AS (
    SELECT
        sm.url,
        SUM(sc.clicks) AS clicks,
        SUM(sc.impressions) AS impressions,
        SUM(sc.clicks)::float / NULLIF(SUM(sc.impressions), 0) AS ctr,
        SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS position
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    WHERE sm.section = 'blog'
        AND sc.event_date >= {{date_from}}::date
        AND sc.event_date <= {{date_to}}::date
        AND ({{site}} = 'all'
             OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = {{site}})
    GROUP BY sm.url
),
ga4 AS (
    SELECT l.page AS url, SUM(l.sessions) AS sessions
    FROM reports.traffic_organic_landing l
    WHERE common.url_section(l.page) = 'blog' AND l.source = 'ga4'
        AND l.month BETWEEN date_trunc('month', {{date_from}}::date)::date
                        AND date_trunc('month', {{date_to}}::date)::date
    GROUP BY l.page
),
metrika AS (
    SELECT l.page AS url, SUM(l.sessions) AS sessions
    FROM reports.traffic_organic_landing l
    WHERE common.url_section(l.page) = 'blog' AND l.source = 'metrika'
        AND l.month BETWEEN date_trunc('month', {{date_from}}::date)::date
                        AND date_trunc('month', {{date_to}}::date)::date
    GROUP BY l.page
)
SELECT
    g.url,
    g.clicks,
    g.impressions,
    g.ctr,
    g.position,
    COALESCE(a.sessions, 0) AS ga4_sessions,
    COALESCE(m.sessions, 0) AS metrika_sessions
FROM gsc g
LEFT JOIN ga4 a ON a.url = g.url
LEFT JOIN metrika m ON m.url = g.url
ORDER BY g.clicks DESC
```

⚠️ При `site = 'en'` колонки `ga4_sessions`/`metrika_sessions` нулевые (трафика `.net` в базе нет)
— ограничение сбора, не баг чарта.

## Пересечения и каннибализация на вкладке «Блог»

Обзор семантики разделов (Блог × База знаний × Основные) и список конкурентных страниц.

История на 2026-12-22 (чтобы не путаться в старых записях): чарт «Сегменты Венна» (П2) полностью
удалён из DataLens — его нет ни на дашборде, ни среди живых объектов воркбука. Старая таблица
П3 с колонками `blog_page`/`kb_page`/`segment` и отдельный чарт-дерево (П4) **в текущем составе
воркбука не существуют**: вместо них согласовано оставить **одну спецификацию каннибалов** —
существующий чарт `q879kiy4kdfk8` на датасете `ewuukrarf0jcw` (см. ниже). Также не нужны поля
`segment` и связки двух датасетов (`site (1)`/`site (2)` больше нет, связей между датасетами в
этом разделе нет).

### П1: Тепловая матрица пересечений (сводная таблица `i0yy0mza8e5k0`)

Датасет `l310o8ld31663` (название «Тепловая матрица пересечений (обзор)», источник `PG_SUBSELECT`).
Параметры датасета (`calc_mode = parameter`): `date_from` (Дата, дефолт `2026-11-01`), `date_to`
(Дата, дефолт `2026-12-18`), **`site` (String, дефолт `"ru"`)** — но `{{site}}` **не вызван в SQL**!
Поэтому селектор `site` на матрицу **не действует** — она считается по страницам обоих доменов
при любом значении `site`. По живым связям датасет используется только чартом `i0yy0mza8e5k0`.

Фактический SQL датасета (`subsql`, сверен с API — совпадает с этим блоком):

```sql
WITH req_sections AS (
    SELECT DISTINCT sc.request, sm.section
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    WHERE sc.event_date >= '{{date_from}}'::date
      AND sc.event_date <= '{{date_to}}'::date
      AND sm.section IN ('blog', 'kb', 'other')
),
flags AS (
    SELECT request,
           bool_or(section = 'blog')  AS b,
           bool_or(section = 'kb')    AS k,
           bool_or(section = 'other') AS o
    FROM req_sections GROUP BY request
),
cells AS (
    SELECT 'Блог' AS s1, 'Блог' AS s2, count(*) FILTER (WHERE b) AS n FROM flags
    UNION ALL SELECT 'Блог', 'База знаний', count(*) FILTER (WHERE b AND k) FROM flags
    UNION ALL SELECT 'Блог', 'Основные', count(*) FILTER (WHERE b AND o) FROM flags
    UNION ALL SELECT 'База знаний', 'Блог', count(*) FILTER (WHERE b AND k) FROM flags
    UNION ALL SELECT 'База знаний', 'База знаний', count(*) FILTER (WHERE k) FROM flags
    UNION ALL SELECT 'База знаний', 'Основные', count(*) FILTER (WHERE k AND o) FROM flags
    UNION ALL SELECT 'Основные', 'Блог', count(*) FILTER (WHERE b AND o) FROM flags
    UNION ALL SELECT 'Основные', 'База знаний', count(*) FILTER (WHERE k AND o) FROM flags
    UNION ALL SELECT 'Основные', 'Основные', count(*) FILTER (WHERE o) FROM flags
)
SELECT s1 AS section_row, s2 AS section_col, n::int AS requests
FROM cells
```

Если матрица должна фильтроваться селектором `site` (сейчас — нет) — добавить в `WHERE` CTE
`req_sections` строки `AND ('{{site}}' = 'all' OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')`
(тогда значение `site = 'ru'` оставит пересечения только внутри RU-домена).

Чарт `i0yy0mza8e5k0` (тип **Сводная таблица**, `pivotTable`): строки — `section_row`, колонки —
`section_col`, мера — `SUM(requests)`, цветовой градиент по `requests` (2-точечный `blue`,
режим порогов `auto`). Фильтров на уровне чарта нет. На вкладке:
- **описание виджета** (`description`) хранится, но **не отображается** (`enableDescription: false`).
  Текст описания: «**Диагональ** (яркие ячейки) — объём семантики раздела: сколько уникальных
  запросов вообще ранжируется по страницам раздела, *включая* те, что пересекаются с другими.
  **Внедиагональные ячейки** — общие запросы пары разделов: запрос, по которому в выдаче
  присутствуют страницы *обоих* разделов.» — по смыслу согласуется с логикой матрицы;
- **подсказка** (`hint`, `enableHint: true` — видна при наведении): только первый абзац про
  диагональ (слов про внедиагональные ячейки в hint нет).

Как читать: диагональ — все уникальные запросы раздела (включая пересекающиеся с другими);
вне диагонали — запросы, присутствующие хотя бы в одном разделе пары (включая попадающие сразу
во все три — поэтому ячейки пересечений не складываются в 7 сегментов без двойного счёта).
Почему матрица отдельным датасетом: ячейка «Блог × БЗ» — пересечение множеств; сводная таблица
раскладывает каждую строку ровно в одну ячейку и одну строку запроса по двум парам разделов
самостоятельно не дублирует, поэтому SQL готовит 9 строк-ячеек заранее.

### Датасет `ewuukrarf0jcw` и чарт каннибалов `q879kiy4kdfk8` (единая согласованная спека)

**Датасет `ewuukrarf0jcw`:** в DataLens назван «Пересечения — запросы» (название осталось от
старой редакции — **рекомендуется переименовать**, например в «Каннибализация — страницы (≥2 стр.
с ≥100 пок.)», потому что зерно сейчас `request × url`, а не запрос). SQL перезаписан под отбор
страниц-конкурентов (не прежняя сводка по запросам — полей `segment`, `blog_page` и т.д. в этом
датасете больше нет).

Параметры датасета (с дефолтами): `date_from` (Дата, дефолт `2026-11-01`), `date_to` (Дата,
дефолт `2026-12-18`), `site` (String, дефолт `"ru"`). Все три используются в SQL.

Фактический SQL источника (`subsql`, сверен с API 2026-12-22 — совпадает):

```sql
WITH ranked AS (
    SELECT sc.request, sm.section, sm.url,
           SUM(sc.impressions) AS impr,
           SUM(sc.clicks) AS clicks,
           SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS pos
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    WHERE sc.event_date >= '{{date_from}}'::date
      AND sc.event_date <= '{{date_to}}'::date
      AND sm.section IN ('blog', 'kb', 'other')
      AND ('{{site}}' = 'all'
           OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
    GROUP BY sc.request, sm.section, sm.url
),
qual_reqs AS (
    SELECT request
    FROM ranked
    WHERE impr >= 100
    GROUP BY request
    HAVING count(DISTINCT url) >= 2
),
filtered AS (
    SELECT r.*,
           count(*) OVER (PARTITION BY r.request)::int AS urls_cnt
    FROM ranked r
    JOIN qual_reqs q ON q.request = r.request
    WHERE r.impr >= 100
),
traffic AS (
    SELECT l.page AS url,
           SUM(l.sessions) FILTER (WHERE l.source = 'ga4')::int     AS ga4_sessions,
           SUM(l.sessions) FILTER (WHERE l.source = 'metrika')::int AS metrika_sessions
    FROM reports.traffic_organic_landing l
    WHERE l.month BETWEEN date_trunc('month', '{{date_from}}'::date)::date
                      AND date_trunc('month', '{{date_to}}'::date)::date
    GROUP BY l.page
)
SELECT f.request,
       f.section,
       f.url,
       f.impr::int   AS impressions,
       f.clicks::int AS clicks,
       f.pos         AS position,
       COALESCE(t.ga4_sessions, 0)     AS ga4_sessions,
       COALESCE(t.metrika_sessions, 0) AS metrika_sessions,
       f.urls_cnt
FROM filtered f
LEFT JOIN traffic t ON t.url = f.url
```

Логика SQL: сначала суммируем показы по паре `request × section × url` за период (и домен `site`),
затем **на уровне запроса** отбираем только те `request`, у которых ≥ 2 разных `url` имеют
`impr >= 100` (`qual_reqs`), и выводим только строки страниц с `impr >= 100`. Поле `urls_cnt` —
число страниц запроса, прошедших порог (константа для всех строк этого запроса). Пороги `100` и
`>= 2` зашиты в SQL. Датасет также отдаёт `ga4_sessions`/`metrika_sessions` по `url` (трафик
помесячный, полные месяцы по `date_trunc`, только RU; на одной странице под разными запросами
сессии повторяются, поэтому суммировать сессии на узлах запроса некорректно).

Вычисляемое поле в датасете (одно, кастомное): **«Запрос → раздел → страница»**
(`guid` начинается с `b58f9610`, тип «Дерево строк» / `tree_str`):
```
TREE(ARRAY([request], [section], [url]))
```

**Чарт `q879kiy4kdfk8`** (живое имя «Запросы-канибалы(детальный) — Таблица», подпись на дашборде
«Страницы-канибалы(детальный)»): тип **«Таблица» (`flatTable`)**, первым столбцом стоит поле-дерево
«Запрос → раздел → страница» — DataLens рисует древовидную раскрывающуюся таблицу внутри обычного
типа «Таблица». Других измерений (не показателей) в «Столбцах» нет — только это поле дерева.

Фактический состав «Столбцов» и их агрегаций на 2026-12-22 (сверено через `sources.updates`):

| # | Колонка | Поле / формула | Агрегация в чарте сейчас | Рекомендуемая агрегация |
|---|---|---|---|---|
| 0 | Запрос → раздел → страница | `TREE(ARRAY([request], [section], [url]))` | — | — (поле дерева) |
| 1 | `urls_cnt` | `urls_cnt` | **`COUNT`** (`count`) | **`MAX`** (значение константно на запрос; `COUNT` считает строки) |
| 2 | `clicks` | `clicks` | **`AVG`** (`avg`) | **`SUM`** ⚠️ (сейчас берётся среднее кликов — на узлах с несколькими URL значение искажается!) |
| 3 | `ctr` (локальное поле чарта `guid 2a0b3a30…`) | `AVG([clicks]/[impressions])` | `none` (формула агрегирует сама) | Лучше `SUM([clicks]) / NULLIF(SUM([impressions]), 0)` (взвешенный CTR) |
| 4 | `impressions` | `impressions` | `SUM` | `SUM` — ок |
| 5 | `position` | `position` | `AVG` | `AVG` приемлем (на листе 1 строка; взвешеннее — `SUM([position]*[impressions])/SUM([impressions])` — не применено, отмечено как опция) |

- **Сортировка чарта**: `impressions` (`SUM`) по убыванию (`DESC`). Фильтров уровня чарта нет
  (`sources.filters` пусто), сегментных селекторов нет — работают глобальные `date_from`, `date_to`, `site`.
- **Трафик** (`ga4_sessions`, `metrika_sessions`) есть в датасете, но в колонки этого чарта
  **сейчас не выведен**.
- **Описание виджета на дашборде** включено (`enableDescription: true`) и содержит текст:
  «Список запросов у которых есть более чем одна релевантная страница, где по каждой странице
  было минимум 100 показов **за 60 дней**.» ⚠️ Словосочетание «за 60 дней» расходится с реальным
  поведением чарта: период не зашит (в SQL только `{{date_from}}`/`{{date_to}}`, а глобальный
  селектор периода по умолчанию `-3M` и переключается пользователем). Рекомендуется заменить
  «за 60 дней» на «за выбранный период».

Как читать и на что ориентироваться по объёму (проверено на боевых при фиксированном окне 60
дней, `site = 'all'` — 92 запроса / 292 строки-страницы, из них с участием блога 54 запроса):
примеры `dos-атака` (статья `/ddos-ataka` + `/dos-i-ddos-ataki` + БЗ), `ddos` (3 статьи блога +
главная + БЗ). При `site = 'ru'` отбор ведётся только по RU-страницам. На коротких периодах
(7–14 дней) запросов, проходящих порог ≥100 показов на 2+ страницах, заметно меньше — это
свойство порога в SQL, а не фильтра чарта. Не ставьте фильтр чарта по `section` поверх готового
датасета, если хотите сохранять правило «≥2 страниц» (иначе запрос, прошедший по паре «Блог + БЗ»,
останется с одной видимой строкой блога).

## Стабильность запросов блога (волатильность позиций)

Датасет **`p8xxn9tr8xau7`** (название «Блог: Стабильность запросов блога (волатильность позиций)»,
источник `PG_SUBSELECT`, `subsql` совпадает с SQL ниже на 2026-12-22). Параметры датасета:
`date_from` (Дата, дефолт `2026-01-01`), `date_to` (Дата, дефолт `2026-12-22`), `site` (String,
дефолт `"ru"`) — все используются в SQL. Датасет обслуживает **два чарта** на вкладке «Блог»:
Н1 `sb01nz97m0tga` и Н2 `k3t3218xfff02`.

Метрики по дням за период:
- `pos_stddev` — стандартное отклонение дневной взвешенной позиции (`STDDEV_SAMP`) — мера «качки»;
- `pos_trend_30d` — наклон линейной регрессии `REGR_SLOPE` дневной позиции, пересчитанный на 30
  дней (`+3` = за 30 дней позиция ухудшилась на 3 позиции, `-3` = улучшилась);
- `priority_score` = показы × `pos_stddev` × вес зоны позиции (`1.0` при `pos_avg` 3–25, `0.2` при
  `< 3`, `0.4` при `> 25`).
Пороги отсечения шума в SQL: `days_with_data >= 7` и `impressions >= 100` за выбранный период
(не 60 дней — за меньший период чарт тоже считает, если проходят эти пороги). `page` — лучшая по
показам страница блога по запросу (`rn = 1`).

⚠️ Касты `round(x::numeric, 1)` обязательны — `STDDEV_SAMP`/`REGR_SLOPE` возвращают `double precision`.

```sql
WITH daily AS (
    SELECT sc.request, sc.event_date,
           SUM(sc.impressions) AS impr, SUM(sc.clicks) AS clicks,
           SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS pos
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    WHERE sm.section = 'blog'
      AND sc.event_date >= '{{date_from}}'::date
      AND sc.event_date <= '{{date_to}}'::date
      AND ('{{site}}' = 'all'
           OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
    GROUP BY sc.request, sc.event_date
),
pages AS (
    SELECT sc.request, sm.url,
           row_number() OVER (PARTITION BY sc.request ORDER BY SUM(sc.impressions) DESC) AS rn
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    WHERE sm.section = 'blog'
      AND sc.event_date >= '{{date_from}}'::date
      AND sc.event_date <= '{{date_to}}'::date
      AND ('{{site}}' = 'all'
           OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
    GROUP BY sc.request, sm.url
),
best_page AS (SELECT request, url FROM pages WHERE rn = 1),
stats AS (
    SELECT request,
           SUM(impr)::int AS impressions, SUM(clicks)::int AS clicks,
           count(*)::int AS days_with_data,
           SUM(pos * impr) / NULLIF(SUM(impr), 0) AS pos_avg,
           STDDEV_SAMP(pos) AS pos_stddev,
           REGR_SLOPE(pos, event_date - '{{date_from}}'::date) * 30 AS pos_trend_30d
    FROM daily GROUP BY request
    HAVING count(*) >= 7 AND SUM(impr) >= 100
)
SELECT s.request, bp.url AS page, s.impressions, s.clicks, s.days_with_data,
       round(s.pos_avg::numeric, 1) AS pos_avg,
       round(s.pos_stddev::numeric, 1) AS pos_stddev,
       round(s.pos_trend_30d::numeric, 1) AS pos_trend_30d,
       round((s.impressions * COALESCE(s.pos_stddev, 0) *
         CASE WHEN s.pos_avg BETWEEN 3 AND 25 THEN 1.0
              WHEN s.pos_avg < 3 THEN 0.2 ELSE 0.4 END)::numeric, 0) AS priority_score
FROM stats s JOIN best_page bp ON bp.request = s.request
ORDER BY priority_score DESC
```

### Н1: Карта нестабильности запросов (`sb01nz97m0tga`, Точечная диаграмма)

Тип: Wizard `scatter`. Фактическая конфигурация из живого API (2026-12-22):

- **X** (`x`): поле «Разброс позиции» = `pos_stddev` (агрегация `none`; в датасете 1 строка на запрос).
- **Y** (`y`): поле «Ср. поз» = `pos_avg` (агрегация `none`).
- **Размер точек** (`size`): `impressions` (`SUM`); радиус задан узким диапазоном `minRadius: 2`,
  `maxRadius: 4` — размер точек между запросами различается слабо, основную роль играет цвет.
- **Цвета** (`colors`): `impressions` (агрегация `none`), градиент **3-точечный `blue-yellow-red`**,
  пороги ручные: `leftThreshold = 100`, `middleThreshold = 1000`, `rightThreshold = 5000`
  (голубой ≈ 100 показов → жёлтый 1000 → красный 5000; пороги заданы явно, не авто — поэтому
  выбросы вроде 22k не сжимают шкалу).
- **Подпись точек** (`points`): вычисляемое поле чарта «Подпись» = `[request]+' → '+[page]`.
- ⚠️ **Фильтр уровня чарта**: `pos_stddev <= 12` (`operation: LTE`, значение `["12"]`).
  В шпаргалке речь идёт и о сильно нестабильных точках — но фактический фильтр чарта **обрезает
  все запросы с разбросом больше 12** (по реальному распределению блога это примерно верхние
  15–20% по волатильности, включая `osi layers` stddev 16.6 и `dns server` stddev 21.7 из примеров
  ниже). Намеренный ли это отсев «неподъёмных» запросов или остаток отладки — стоит проверить
  владельцу дашборда; здесь зафиксирован факт, что фильтр есть.
- **Описание виджета/чарта**: сохранён текст с первой частью шпаргалки (про оси X/Y и цвет,
  сокращённый — без приоритетов №1/№2 и гипотез, с опечатками «ткплые»/«с левом нижнем»/«стаблиные»),
  но **`enableDescription: false` и `enableHint: false`** — на дашборде этот текст сейчас **не виден**.

#### Шпаргалка Н1 (канонический текст — для описания на дашборде и для этого файла)

Карта показывает, насколько позиция запроса нестабильна и насколько этот запрос важен для нас.
Важность = объём показов (цвет точки). Сейчас на чарте действует дополнительный фильтр
`pos_stddev <= 12` (если его снимут — крайняя правая часть графика расширится).

- **Ось X** — разброс позиции (`pos_stddev`): чем правее точка, тем сильнее «скачет» дневная позиция.
- **Ось Y** — средняя позиция (`pos_avg`): ближе к низу графика = **выше** позиция в выдаче (топ-3,
  топ-10), выше на графике = глубже в выдаче (11–20, 21+).
- **Цвет** — показы (`impressions`): красный ≈ 5000 и больше (много показов), жёлтый ≈ 1000,
  голубой ≈ 100 (минимум, порог датасета).
- **Левый нижний угол** — стабильный топ (маленький разброс и высокая позиция). Тёплые точки в
  этом углу — самые трафиковые и стабильные: их **не трогаем** (зона удержания). Холодные точки
  у левого края — стабильная мелочь, тоже низкий приоритет.
- **Главное правило:** смотрим на **тёплые точки далеко от левого нижнего угла** (вправо и/или
  вверх) — это трафиковые запросы с нестабильной позицией:
  - **Приоритет №1 — тёплые отдалённые в коридоре позиций 4–10** (низ графика): много показов,
    позиция плавает, но запрос уже на 1-й странице выдачи — быстрый эффект от доработки.
  - **Приоритет №2 — тёплые отдалённые в коридоре 11–20** (середина по вертикали): запрос с
    трафиком нестабилен и держится на 2-й странице — большой потенциал рывка в топ-10.
- **Дальние холодные (голубые, справа)** — низкий приоритет: разброс есть, но показов мало,
  вклад в трафик минимален.
- **Две гипотезы по тёплым отдалённым** (что проверять): (1) **каннибализация / несколько
  релевантных страниц** — поисковик переключается между страницами, позиция прыгает (проверить в
  таблице каннибалов `q879kiy4kdfk8` или по страницам в GSC); (2) **контент страницы слабо
  покрывает интент запроса** — сравнить содержание `page` с форматом топа выдачи и доработать.

Ориентир по реальным данным блога (60 дней, 540 запросов с ≥100 показами и ≥7 днями): медиана
`pos_stddev` = 2.81 (p75 = 11.76, p90 = 18.68), медиана `pos_trend_30d` = **+1.26** (p75 = 5.25) —
81% запросов имеют тренд ≥ 0 (фоновый дрейф по блогу, поэтому `+1` — не повод для тревоги, а
сильное ухудшение — от `+5`). Примеры запросов: `кибербезопасность` (stddev 5.6, trend +3.5),
`ddos` (4.1, +3.3), `osi layers` (stddev 16.6, trend +17.8), `dns server` (21.7, +20.6); для
контраста `хакер` (22k показов, stddev 0.7) — стабилен.

### Н2: Таблица приоритетов нестабильности (`k3t3218xfff02`)

В DataLens чарт и виджет называются «Приоритеты к оптимизации запросов **(канибалов)**» — но
источник у него датасет стабильности `p8xxn9tr8xau7`, и это **таблица приоритетов по нестабильности
блога**, а не таблица каннибалов (та — `q879kiy4kdfk8` выше). Чтобы не путать чарты, название
стоит поправить (рекомендация владельцу).

Тип: Wizard **Таблица** (`flatTable`) на датасете `p8xxn9tr8xau7`. Фильтров уровня чарта нет.

**Фактические колонки чарта (ровно 5, в таком порядке)** и настройки:

| # | Колонка | Агрегация | Линейный индикатор (`barsSettings`) — НЕ заливка фона |
|---|---|---|---|
| 0 | `request` | без агрегации (`none`) | нет |
| 1 | `pos_trend_30d` | `SUM` | Включён: 3-точечный градиент, палитра `red-orange-green`, **`reversed: true`**, ручные `min = -3`, `max = 10` (заливка фона `backgroundSettings` выключена). Подсказка поля: «Мера изменения позиции за 30 дней. Отрицательное значение — хорошо.» |
| 2 | `pos_stddev` | `SUM` | Включён: 2-точечный градиент, палитра `red`, **`reversed: true`**, пороги **авто** (`auto`). Подсказка поля: «Стабильность позиции запроса. Меньшее значение — хорошо…» (в тексте подсказки есть тег разметки `{red}…`). |
| 3 | `pos_avg` | `none` | нет |
| 4 | `page` | `none` | нет |

- **Сортировка чарта:** по полю **`priority_score` (`DESC`)** — но сама колонка `priority_score`
  **не выведена в «Столбцы»**, поэтому читатель видит сортировку, но не видит значения балла.
  Не выведены также `impressions`, `clicks`, `days_with_data` (хотя есть в датасете и упомянуты в описании).
- **`priority_score` в данных датасета уже готовый целочисленный** (`round(...)::numeric`), при
  гранулярности 1 строка = 1 запрос агрегация `none`/`SUM`/`MAX` на одной строке одинакова.
- **Описание виджета на дашборде**: хранится, но **не отображается** (`enableDescription: false`).
  Текст начинается с «Показывает какие запросы позиции блога неустойчивы… сортировка по умолчанию
  priority_score», далее содержит **незаполненный шаблон DataLens**
  `{% note warning "Короткие недельные срезы дают случайную «нестабильность»" %} Добавьте содержание
  для примечания {% endnote %}` и легенду полей `days_with_data` и `priority_score` (которых нет
  среди видимых колонок чарта).
- **Подсказка виджета** (`hint`, `enableHint: true` — видна на дашборде): «Минимальный период
  чарта 60-90 дней. Не показывает ситуацию по запросам за меньший период, так как меньший период
  зачастую шум, а не устойчивый тренд.» ⚠️ Формулировка неточная относительно SQL: чарт **показывает**
  данные и за период меньше 60 дней (в SQL минимум только 7 дней с данными и 100 показов) — 60–90
  дней это рекомендованное аналитическое окно, а не жёсткое ограничение. Рекомендуется переписать
  hint как «Рекомендуемый период 60–90 дней: на меньших срезах разброс и тренд чаще отражают шум».

Справочно (как читать значения): `pos_stddev` до ~3 — стабильно (медиана блога 2.8), 5–12 — заметная
качка, >12 — сильная (с учётом фильтра Н1 `<=12` в таблице Н2 такие строки **видны** — на Н2 фильтра
`pos_stddev <= 12` нет); `pos_trend_30d` положительный = позиция ухудшается (`+` плохо, красный
тон логичен), отрицательный = улучшается. Для сортировки и фильтров по приоритету полезно вывести
колонку `priority_score` (и `impressions`).

## Вкладка «Детальная статистика кластеров» — GSC QL-чарты

Ниже задокументированы только GSC-чарты этой вкладки, актуальность которых подтверждена владельцем
дашборда 2026-12-22. Прочие чарты на вкладках «Детальная статистика кластеров» и «Семантическое
ядро» (Апометр, % релевантности, доли показов, SERP `yandex.serp_results`, WordStat / `tmp_dynamics`
/ `dynamics_range`, Notes и др.) в спецификацию этого файла не входят — но и не признаны
неактуальными (присутствуют на живом дашборде и работают).

Общие параметры кластерных QL-чартов: `event_date_from` / `event_date_to` (Date; на вкладке есть
селекторы «Дата начала (Общий)» / «Дата конец (Общий)» с именами `event_date_from`/`event_date_to`
и дефолтами `__relative_-30d` / `__relative_-0d`, а также отдельный селектор «Дата начала» с именем
`date_from` — у него имя параметра другое, в SQL блоков ниже `date_from` не используется, это два
разных набора фильтров дат!). Кластерные параметры: `project_name`, `cluster_topvisor_name`
(на вкладке селекторы «Проект» и «Группа/Кластер» — сверять, к каким именам полей/параметров
привязан каждый селектор). Бакеты фильтра позиции: `position_filter` = `all`/`top3`/`top5`/`top10`/`custom`,
`position_custom_min`/`position_custom_max` (Float; **в живых чартах у обоих дефолт `0`**, не `0/100`
— при `position_filter = 'custom'` без изменения min/max на селекторе диапазон будет `0…0` и вернёт пусто).
Пороги бакетов в базовых SQL: `top3` — `<= 3.5`, `top5` — `> 3.5 и <= 5.5`, `top10` — `> 5.5 и <= 10.5`
(фильтр по `AVG(position)` за период, не по сырой дневной позиции). Исключение по порогам — вариант
`4yt8f5bi25ken` ниже, там пороги расходятся.

### QL-динамика кластера: 4 линейных QL-чарта (бывший «QL-чарт 1»)

По решению владельца дашборда (2026-12-22) **все 4 чарта актуальны**, а в документации фиксируется
**целевой SQL** (см. ниже) — с явной пометкой о текущем расхождении в самих чартах.

Живые чарты на вкладке — поле `queryValue` (SQL) у всех четырёх **побайтово одинаковое**
(проверено сравнением строк по API), различаются только выбранным полем в слоте Y:

| `chartId` | Название чарта | Поле в слоте Y | Ось X сейчас | Легенда (`colors`) сейчас |
|---|---|---|---|---|
| `6wqapzc8itgmp` | График — GSC: Клики (url) — QL-чарт | `clicks_sum` | `event_date` | `period` |
| `4uo940dwt5eyn` | График — GSC: CTR (url) — QL-чарт | `ctr_avg` | `event_date` | `period` |
| `j93olkgi1c202` | График — GSC: Показы (url) — QL-чарт | `impressions_sum` | `event_date` | `period` |
| `0qk54r8vcmrmj` | График — GSC: Позиция (url) — QL-чарт | `position_avg` | `event_date` | `period` |

Параметры в каждом из 4 чартов (`data.params`, с дефолтами): `event_date_from` (`2026-04-22`),
`event_date_to` (`2026-07-20`), `project_name` (`"DDG-RU"`), `cluster_topvisor_name` (`"L7"`),
`mode` (`"all"` / `"keywords_only"`), `compare_mode` (`"pop"` — период к периоду / `"yoy"` — год к году).

Источник — `gsc.search_console` напрямую с резолвом целевых URL кластера через
`topvisor.dim_keywords → dim_groups → dim_projects → common.dim_projects_engines` (до вью
`v_gsc_requests_*`). Логика периодов: `pop` — предыдущий период равной длины непосредственно перед
`cur_from`; `yoy` — минус 1 год.

**Целевой SQL (эталон из этой документации)** — X в чарте должен быть `day_offset`, `period` —
легенда (`colors`), метрика на Y у каждого из 4 чартов — своё поле (`clicks_sum`, `ctr_avg`,
`impressions_sum`, `position_avg`). CTR и позиция **взвешенные** по показам, группировка только по
`day_offset` (без `event_date`), чтобы `current` и `previous` ложились на одни и те же смещения оси X:

```sql
WITH params AS (
    SELECT
        {{event_date_from}}::date AS cur_from,
        {{event_date_to}}::date   AS cur_to,
        CASE
            WHEN {{compare_mode}} = 'yoy' THEN ({{event_date_from}}::date - INTERVAL '1 year')::date
            ELSE ({{event_date_from}}::date - ({{event_date_to}}::date - {{event_date_from}}::date + 1))::date
        END AS prev_from,
        CASE
            WHEN {{compare_mode}} = 'yoy' THEN ({{event_date_to}}::date - INTERVAL '1 year')::date
            ELSE ({{event_date_from}}::date - 1)::date
        END AS prev_to
),
cluster_keywords AS (
    SELECT DISTINCT
        rtrim(k.target, '/') AS target_url,
        k.name AS request
    FROM topvisor.dim_keywords k
    JOIN topvisor.dim_groups g ON g.id = k.group_id
    JOIN topvisor.dim_projects tp ON tp.id = k.project_id
    JOIN common.dim_projects_engines dpe ON dpe.topvisor_project_id = tp.id::text
    WHERE dpe.project_name = {{project_name}}
      AND g.name = {{cluster_topvisor_name}}
      AND k.target IS NOT NULL
),
target_urls AS (
    SELECT DISTINCT target_url FROM cluster_keywords
),
scoped AS (
    SELECT
        sc.event_date,
        sc.clicks,
        sc.impressions,
        sc.position
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    JOIN target_urls tu ON rtrim(sm.url, '/') = tu.target_url
    CROSS JOIN params p
    WHERE sc.event_date BETWEEN LEAST(p.cur_from, p.prev_from) AND GREATEST(p.cur_to, p.prev_to)
      AND (
            {{mode}} = 'all'
            OR EXISTS (
                SELECT 1 FROM cluster_keywords ck
                WHERE ck.target_url = rtrim(sm.url, '/')
                  AND ck.request = sc.request
            )
      )
),
current_period AS (
    SELECT
        (s.event_date - p.cur_from) AS day_offset,
        s.clicks, s.impressions, s.position
    FROM scoped s CROSS JOIN params p
    WHERE s.event_date BETWEEN p.cur_from AND p.cur_to
),
prev_period AS (
    SELECT
        (s.event_date - p.prev_from) AS day_offset,
        s.clicks, s.impressions, s.position
    FROM scoped s CROSS JOIN params p
    WHERE s.event_date BETWEEN p.prev_from AND p.prev_to
)
SELECT 'current' AS period, day_offset,
       SUM(clicks) AS clicks_sum,
       SUM(clicks)::float / NULLIF(SUM(impressions), 0) AS ctr_avg,
       SUM(impressions) AS impressions_sum,
       SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS position_avg
FROM current_period
GROUP BY day_offset

UNION ALL

SELECT 'previous' AS period, day_offset,
       SUM(clicks) AS clicks_sum,
       SUM(clicks)::float / NULLIF(SUM(impressions), 0) AS ctr_avg,
       SUM(impressions) AS impressions_sum,
       SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS position_avg
FROM prev_period
GROUP BY day_offset

ORDER BY day_offset, period;
```

⚠️ **Текущее расхождение в самих чартах DataLens (не поправлено — указано по согласованию владельца):**
сейчас в `queryValue` этих 4 чартов стоит старый `SELECT`, который считает `AVG(ctr)` (не взвешенный
CTR), `AVG(position)` (невзвешенная позиция), группирует по `day_offset, event_date` и выводит
`event_date` в `SELECT`; и в слоте **X выбрано поле `event_date` вместо `day_offset`** (при этом
`period` в `colors` уже настроен правильно — две серии current/previous). Чтобы чарты соответствовали
целевому SQL выше, нужно обновить `queryValue` в каждом из 4 чартов и переключить ось X с
`event_date` на `day_offset`.

### Базовая таблица запросов по кластеру (`8yxzf36rl7per`)

Актуальна (выбрана владельцем). Живое имя чарта «Таблица — GSC: Запросы и статистика —
gsc.search_console», подпись виджета на вкладке — «GSC». Тип QL `table_ql_node`.

⚠️ **Источник в документе ранее описывался неверно.** В старой редакции было «резолв URL кластера
через TopVisor напрямую» — в реальном SQL чарта чтение идёт **из вью `analytics.v_gsc_requests_daily`**
(где атрибуция target-URL и текста уже посчитана один раз централизованно, см. «Цепочка вью»).
`ctr_avg` в этом SQL — в **процентах** (`* 100.0`, округление до 2 знаков), позиция `AVG(position)`
— невзвешенная (см. также пункт про взвешенный CTR в «Известных граблях»). В SQL считаются 7 колонок
(включая `is_cluster_keyword` и `is_brand`), но **в таблицу выведены только 5**: `request`, `ctr_avg`,
`clicks_sum`, `impressions_sum`, `position_avg`.

Параметры чарта и их дефолты в `data.params`: `event_date_from` (`__relative_-30d`),
`event_date_to` (`2026-07-21`), `project_name` (`"DDG-RU"`), `cluster_topvisor_name` (`"L7"`),
`mode` (`"all"` — все запросы по кластеру / иначе — только по кластеру и `is_cluster_keyword`),
`brand_filter` (`"non_brand"`; `all`/`brand`/`non_brand`), `position_filter` (`"all"`),
`position_custom_min` (`0`), `position_custom_max` (`0`).

Фактический SQL (сверен с API 2026-12-22 — совпадает):

```sql
SELECT
    request,
    SUM(clicks) AS clicks_sum,
    SUM(impressions) AS impressions_sum,
    ROUND(SUM(clicks)::numeric * 100.0 / NULLIF(SUM(impressions), 0), 2) AS ctr_avg,
    ROUND(AVG(position)::numeric, 2) AS position_avg,
    bool_or(is_cluster_keyword) AS is_cluster_keyword,
    bool_or(is_brand) AS is_brand
FROM analytics.v_gsc_requests_daily
WHERE event_date BETWEEN {{event_date_from}}::date AND {{event_date_to}}::date
  AND project_name = {{project_name}}
  AND (
        {{mode}} = 'all'
        OR (cluster_topvisor_name = {{cluster_topvisor_name}} AND is_cluster_keyword)
      )
  AND (
        {{brand_filter}} = 'all'
        OR ({{brand_filter}} = 'brand' AND is_brand)
        OR ({{brand_filter}} = 'non_brand' AND NOT is_brand)
      )
GROUP BY request
HAVING
    {{position_filter}} = 'all'
    OR ({{position_filter}} = 'top3'   AND AVG(position) <= 3.5)
    OR ({{position_filter}} = 'top5'   AND AVG(position) > 3.5  AND AVG(position) <= 5.5)
    OR ({{position_filter}} = 'top10'  AND AVG(position) > 5.5  AND AVG(position) <= 10.5)
    OR ({{position_filter}} = 'custom' AND AVG(position) >= {{position_custom_min}} AND AVG(position) <= {{position_custom_max}})
ORDER BY clicks_sum DESC
```

### Пара cur & pre таблиц запросов/бренда: `mdpfd2281cxq5` и `hruchi28y81g0`

Обе таблицы признаны актуальными владельцем (одна в группе «cur & pre / NEW / копия запросов», вторая —
в брендовой группе). **`queryValue` (SQL) у них побайтово идентичен** (проверено сравнением строк
по API) — различаются только названия и дефолты параметров:

| `chartId` | Название чарта (live) | Подпись виджета | Дефолт `brand_filter` |
|---|---|---|---|
| `mdpfd2281cxq5` | Таблица — GSC: Запросы и статистика (cur & pre) — gsc.search_console | «cur & pre» | `"non_brand"` |
| `hruchi28y81g0` | Таблица — GSC: Запросы  Бренд и статистика (cur & pre) — gsc.search_console | «GSC: Бренд cur & pre» | `"brand"` |

То есть `hruchi28y81g0` — не отдельный «только бренд» SQL: это параметризованная таблица cur & pre,
в которой параметр `brand_filter` по умолчанию стоит в `"brand"`, но на дашборде его можно переключить
(там же стоят те же фильтры `mode` и `project_name`/`cluster_topvisor_name` — брендовый фильтр здесь
не «без кластера», в отличие от чистой брендовой `vllebf86g20we` ниже).

Общие параметры и дефолты этой пары: `project_name` (`"ddos-guard.ru"` — строка домена, не
`"DDG-RU"` как у QL-динамики!), `cluster_topvisor_name` (`"L7"`), `mode` (`"all"`),
`brand_filter` (`"non_brand"` или `"brand"`), `position_filter` (`"all"`), `position_custom_min` (`0`),
`position_custom_max` (`0`), `event_date_from` (`2026-07-01`), `event_date_to` (`2026-07-27`), плюс
три специфических параметра справочников `hub_filter`, `category_filter`, `type_request_filter`
(все дефолт `"all"`).

Особенности логики SQL (проверено по тексту):
- Источник — `gsc.search_console` + целевые URL/ключевые слова кластера из вью
  `analytics.v_topvisor_group_target_urls` (`group_urls`) и `analytics.v_topvisor_keyword_cluster_map`
  (`keyword_cluster_map`). В `mode = 'all'` фильтрация идёт **по `rtrim(lower(sm.url), '/') IN group_urls`**
  (URL страницы в target группы), при `mode != 'all'` — **по вхождению `request` в `keyword_cluster_map`**
  (текст запроса, без условия `is_cluster_keyword` из вью).
- `current` — выбранный диапазон `[event_date_from, event_date_to]`; `previous` — непосредственно
  предшествующий диапазон той же длины (как `pop`).
- Бренд-фильтр — `EXISTS` по `common.brand_keywords` (`ILIKE '%keyword%'`).
- Доп. фильтры `hub_filter`/`category_filter`/`type_request_filter` — через `LEFT JOIN` на справочники
  `common.requests` → `common.hubs`/`common.clusters`/`common.type_request` (там `category_filter`
  сравнивается с `cl.cluster_name`, а `type_request_filter` — с `tr.name_type`).
- Метрики: `ctr_avg = SUM(clicks)*100.0/SUM(impressions)` (в %, но без `ROUND` — сырой числовой,
  округляется только в финальном SELECT динамики до 0.1); `position_avg = AVG(position)` (невзвешенная).
  `dyn_position_pct` считается как `(previous - current)/previous * 100` — **положительный знак
  означает улучшение позиции** (позиция стала меньше числом).
- Фильтр позиции — `WHERE` в самом внешнем `SELECT` по `p.position_current` (после агрегации по
  запросу, не по дневным строкам). Отображаются 13 колонок: `request`, `clicks_current`/`previous`/
  `dyn_clicks_pct`, `impressions_current`/`previous`/`dyn_impressions_pct`, `ctr_current`/`previous`/
  `dyn_ctr_pct`, `position_current`/`previous`/`dyn_position_pct` (`is_cluster_keyword`/`is_brand`
  в SELECT есть, в колонках таблицы не выведены).

Полный общий SQL обоих чартов (сверен по API):

```sql
WITH keyword_cluster_map AS (
    SELECT request FROM analytics.v_topvisor_keyword_cluster_map
    WHERE project_name = {{project_name}} AND cluster_topvisor_name = {{cluster_topvisor_name}}
),
group_urls AS (
    SELECT url_norm FROM analytics.v_topvisor_group_target_urls
    WHERE project_name = {{project_name}} AND cluster_topvisor_name = {{cluster_topvisor_name}}
),
period_bounds AS (
    SELECT
        {{event_date_from}}::date AS cur_from,
        {{event_date_to}}::date   AS cur_to,
        ({{event_date_from}}::date - ({{event_date_to}}::date - {{event_date_from}}::date + 1)) AS prev_from,
        ({{event_date_from}}::date - 1) AS prev_to
),
request_meta AS (
    SELECT
        cr.request,
        h.hub_name,
        cl.cluster_name,
        tr.name_type
    FROM common.requests cr
    LEFT JOIN common.hubs h ON h.hub_id = cr.hub_id
    LEFT JOIN common.clusters cl ON cl.cluster_id = cr.cluster_id
    LEFT JOIN common.type_request tr ON tr.type_request_id = cr.type_request_id
),
scoped AS (
    SELECT
        sc.request,
        sc.clicks,
        sc.impressions,
        sc.position,
        CASE
            WHEN sc.event_date BETWEEN pb.cur_from AND pb.cur_to THEN 'current'
            WHEN sc.event_date BETWEEN pb.prev_from AND pb.prev_to THEN 'previous'
        END AS period
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN period_bounds pb
    LEFT JOIN request_meta rm ON rm.request = sc.request
    WHERE sc.event_date BETWEEN pb.prev_from AND pb.cur_to
      AND (
            ({{mode}} = 'all' AND rtrim(lower(sm.url), '/') IN (SELECT url_norm FROM group_urls))
            OR
            ({{mode}} != 'all' AND sc.request IN (SELECT request FROM keyword_cluster_map))
          )
      AND (
            {{brand_filter}} = 'all'
            OR (
                {{brand_filter}} = 'brand'
                AND EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
            )
            OR (
                {{brand_filter}} = 'non_brand'
                AND NOT EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
            )
          )
      AND ({{hub_filter}} = 'all' OR rm.hub_name = {{hub_filter}})
      AND ({{category_filter}} = 'all' OR rm.cluster_name = {{category_filter}})
      AND ({{type_request_filter}} = 'all' OR rm.name_type = {{type_request_filter}})
),
agg AS (
    SELECT
        request,
        period,
        SUM(clicks)      AS clicks_sum,
        SUM(impressions) AS impressions_sum,
        SUM(clicks)::numeric * 100.0 / NULLIF(SUM(impressions), 0) AS ctr_avg,
        AVG(position)    AS position_avg
    FROM scoped
    WHERE period IS NOT NULL
    GROUP BY request, period
),
pivoted AS (
    SELECT
        request,
        MAX(clicks_sum)      FILTER (WHERE period = 'current')  AS clicks_current,
        MAX(clicks_sum)      FILTER (WHERE period = 'previous') AS clicks_previous,
        MAX(impressions_sum) FILTER (WHERE period = 'current')  AS impressions_current,
        MAX(impressions_sum) FILTER (WHERE period = 'previous') AS impressions_previous,
        MAX(ctr_avg)         FILTER (WHERE period = 'current')  AS ctr_current,
        MAX(ctr_avg)         FILTER (WHERE period = 'previous') AS ctr_previous,
        MAX(position_avg)    FILTER (WHERE period = 'current')  AS position_current,
        MAX(position_avg)    FILTER (WHERE period = 'previous') AS position_previous
    FROM agg
    GROUP BY request
)
SELECT
    p.request,
    ROUND(p.clicks_current) AS clicks_current, ROUND(p.clicks_previous) AS clicks_previous,
    ROUND((p.clicks_current - p.clicks_previous) * 100.0 / NULLIF(p.clicks_previous, 0), 1) AS dyn_clicks_pct,
    ROUND(p.impressions_current) AS impressions_current, ROUND(p.impressions_previous) AS impressions_previous,
    ROUND((p.impressions_current - p.impressions_previous) * 100.0 / NULLIF(p.impressions_previous, 0), 1) AS dyn_impressions_pct,
    p.ctr_current, p.ctr_previous,
    ROUND((p.ctr_current - p.ctr_previous) * 100.0 / NULLIF(p.ctr_previous, 0), 1) AS dyn_ctr_pct,
    p.position_current, p.position_previous,
    ROUND((p.position_previous - p.position_current) * 100.0 / NULLIF(p.position_previous, 0), 1) AS dyn_position_pct,
    CASE WHEN p.request IN (SELECT request FROM keyword_cluster_map) THEN 1 ELSE 0 END AS is_cluster_keyword,
    CASE WHEN EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE p.request ILIKE '%' || bk.keyword || '%') THEN 1 ELSE 0 END AS is_brand
FROM pivoted p
WHERE
    {{position_filter}} = 'all'
    OR ({{position_filter}} = 'top3'   AND p.position_current <= 3.5)
    OR ({{position_filter}} = 'top5'   AND p.position_current > 3.5  AND p.position_current <= 5.5)
    OR ({{position_filter}} = 'top10'  AND p.position_current > 5.5  AND p.position_current <= 10.5)
    OR ({{position_filter}} = 'custom' AND p.position_current >= {{position_custom_min}} AND p.position_current <= {{position_custom_max}})
ORDER BY p.clicks_current DESC
```

### Вариант «новые запросы по кластеру»: `pgsogo9g28bg8`

Признан актуальным владельцем (в группе cur & pre / NEW / копия). Живое имя чарта — «Таблица — GSC:
Запросы и статистика (NEW) — gsc.search_console - копия», на вкладке подпись виджета «NEW».
Параметры — те же, что у `mdpfd2281cxq5`, **без** `hub_filter`/`category_filter`/`type_request_filter`.

⚠️ Несмотря на слово `NEW` и `- копия` в имени файла, это **не просто дубль таблицы**: в SQL стоит
фильтр `WHERE p.impressions_previous IS NULL AND p.impressions_current IS NOT NULL` — то есть
таблица отбирает **новые запросы периода** (есть показы в текущем периоде, не было показов в
предыдущем периоде той же длины). Выводятся 6 колонок: `request`, `clicks_current`,
`ctr_current`, `impressions_current`, `position_current`, `is_cluster_keyword` (пороги позиции —
`WHERE` по `p.position_current` с границами `3.5 / 5.5 / 10.5`, как в базовой таблице).

Фактический SQL (сверен по API):

```sql
WITH keyword_cluster_map AS (
    SELECT request FROM analytics.v_topvisor_keyword_cluster_map
    WHERE project_name = {{project_name}} AND cluster_topvisor_name = {{cluster_topvisor_name}}
),
group_urls AS (
    SELECT url_norm FROM analytics.v_topvisor_group_target_urls
    WHERE project_name = {{project_name}} AND cluster_topvisor_name = {{cluster_topvisor_name}}
),
period_bounds AS (
    SELECT
        {{event_date_from}}::date AS cur_from,
        {{event_date_to}}::date   AS cur_to,
        ({{event_date_from}}::date - ({{event_date_to}}::date - {{event_date_from}}::date + 1)) AS prev_from,
        ({{event_date_from}}::date - 1) AS prev_to
),
scoped AS (
    SELECT
        sc.request,
        sc.clicks,
        sc.impressions,
        sc.position,
        CASE
            WHEN sc.event_date BETWEEN pb.cur_from AND pb.cur_to THEN 'current'
            WHEN sc.event_date BETWEEN pb.prev_from AND pb.prev_to THEN 'previous'
        END AS period
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN period_bounds pb
    WHERE sc.event_date BETWEEN pb.prev_from AND pb.cur_to
      AND (
            ({{mode}} = 'all' AND rtrim(lower(sm.url), '/') IN (SELECT url_norm FROM group_urls))
            OR
            ({{mode}} != 'all' AND sc.request IN (SELECT request FROM keyword_cluster_map))
          )
      AND (
            {{brand_filter}} = 'all'
            OR (
                {{brand_filter}} = 'brand'
                AND EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
            )
            OR (
                {{brand_filter}} = 'non_brand'
                AND NOT EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
            )
          )
),
agg AS (
    SELECT
        request,
        period,
        SUM(clicks)      AS clicks_sum,
        SUM(impressions) AS impressions_sum,
        SUM(clicks)::numeric * 100.0 / NULLIF(SUM(impressions), 0) AS ctr_avg,
        AVG(position)    AS position_avg
    FROM scoped
    WHERE period IS NOT NULL
    GROUP BY request, period
),
pivoted AS (
    SELECT
        request,
        MAX(clicks_sum)      FILTER (WHERE period = 'current')  AS clicks_current,
        MAX(impressions_sum) FILTER (WHERE period = 'current')  AS impressions_current,
        MAX(impressions_sum) FILTER (WHERE period = 'previous') AS impressions_previous,
        MAX(ctr_avg)         FILTER (WHERE period = 'current')  AS ctr_current,
        MAX(position_avg)    FILTER (WHERE period = 'current')  AS position_current
    FROM agg
    GROUP BY request
)
SELECT
    p.request,
    p.clicks_current,
    p.impressions_current,
    p.ctr_current,
    p.position_current,
    CASE WHEN p.request IN (SELECT request FROM keyword_cluster_map) THEN 1 ELSE 0 END AS is_cluster_keyword,
    CASE WHEN EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE p.request ILIKE '%' || bk.keyword || '%') THEN 1 ELSE 0 END AS is_brand
FROM pivoted p
WHERE p.impressions_previous IS NULL
  AND p.impressions_current IS NOT NULL
  AND (
        {{position_filter}} = 'all'
        OR ({{position_filter}} = 'top3'   AND p.position_current <= 3.5)
        OR ({{position_filter}} = 'top5'   AND p.position_current > 3.5  AND p.position_current <= 5.5)
        OR ({{position_filter}} = 'top10'  AND p.position_current > 5.5  AND p.position_current <= 10.5)
        OR ({{position_filter}} = 'custom' AND p.position_current >= {{position_custom_min}} AND p.position_current <= {{position_custom_max}})
      )
ORDER BY p.clicks_current DESC
```

### Вариант «Запросы и Группы»: `4yt8f5bi25ken`

Признан актуальным владельцем (в группе cur & pre / NEW / копия). Живое имя чарта «Таблица — GSC:
Запросы и Группы — gsc.search_console - копия», на вкладке подпись виджета «Группы».

Фактические особенности:
- Параметры как у базовой таблицы (`event_date_from` дефолт `__relative_-30d`, `event_date_to` —
  фиксированная дата в дефолте чарта `2026-07-21`, `project_name` `"ddos-guard.ru"`, остальные как у
  `mdpfd`), без доп. фильтров хаб/категория/тип (сами поля хаба/категории/темы выводятся в SQL).
- Группировка не только по `request`, но и по справочным атрибутам запроса из `common.requests`:
  `h.hub_name`, `cl.cluster_name` (псевдоним `category`), `ctv.cluster_topvisor_name` (`dict_topvisor_group`),
  `tr.name_type` (`type_request`), `tp2.topic_name` (`topic`).
- ⚠️ **В отображаемых колонках чарта сейчас только 5 измерений**: `request`, `hub_name`, `category`,
  `topic`, `type_request` — **ни одного показателя** (`clicks_sum`/`impressions_sum`/`ctr_avg` в
  «Столбцы» чарта не перенесены, хотя считаются в SQL). Если это таблица показателей, колонки мер
  нужно добавить в чарт вручную.
- ⚠️ В SQL чарта: `ctr_avg = AVG(sc.ctr)` (невзвешенный средний CTR, ещё и в долях, а не в % — не
  приводится к `*100`), и **сдвинутые границы бакетов позиции**: для `top5` стоит `> 3.6`, для
  `top10` — `> 5.6` (вместо `> 3.5` и `> 5.5` — запросы с `AVG(position)` в узких щелях между `3.5` и
  `3.6` и `5.5` и `5.6` выпадают из бакетов). Это зафиксировано как факт текущего чарта, а не эталон.

Фактический SQL (сверен по API):

```sql
WITH keyword_cluster_map AS (
    SELECT request FROM analytics.v_topvisor_keyword_cluster_map
    WHERE project_name = {{project_name}} AND cluster_topvisor_name = {{cluster_topvisor_name}}
),
group_urls AS (
    SELECT url_norm FROM analytics.v_topvisor_group_target_urls
    WHERE project_name = {{project_name}} AND cluster_topvisor_name = {{cluster_topvisor_name}}
)
SELECT
    sc.request,
    SUM(sc.clicks)      AS clicks_sum,
    SUM(sc.impressions) AS impressions_sum,
    AVG(sc.ctr)          AS ctr_avg,
    AVG(sc.position)     AS position_avg,
    CASE WHEN sc.request IN (SELECT request FROM keyword_cluster_map)
         THEN 1 ELSE 0 END AS is_cluster_keyword,
    CASE WHEN EXISTS (
        SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%'
    ) THEN 1 ELSE 0 END AS is_brand,
    h.hub_name              AS hub_name,
    cl.cluster_name         AS category,
    ctv.cluster_topvisor_name AS dict_topvisor_group,
    tr.name_type            AS type_request,
    tp2.topic_name          AS topic
FROM gsc.search_console sc
JOIN common.site_map sm ON sm.id = sc.target_url
LEFT JOIN common.requests cr ON cr.request = sc.request
LEFT JOIN common.hubs h ON h.hub_id = cr.hub_id
LEFT JOIN common.clusters cl ON cl.cluster_id = cr.cluster_id
LEFT JOIN common.clusters_topvisor ctv ON ctv.cluster_topvisor_id = cr.cluster_topvisor_id
LEFT JOIN common.type_request tr ON tr.type_request_id = cr.type_request_id
LEFT JOIN common.topics tp2 ON tp2.topic_id = cr.topic_id
WHERE sc.event_date BETWEEN {{event_date_from}}::date AND {{event_date_to}}::date
  AND (
        ({{mode}} = 'all' AND rtrim(lower(sm.url), '/') IN (SELECT url_norm FROM group_urls))
        OR
        ({{mode}} != 'all' AND sc.request IN (SELECT request FROM keyword_cluster_map))
      )
  AND (
        {{brand_filter}} = 'all'
        OR (
            {{brand_filter}} = 'brand'
            AND EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
        )
        OR (
            {{brand_filter}} = 'non_brand'
            AND NOT EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
        )
      )
GROUP BY sc.request, h.hub_name, cl.cluster_name, ctv.cluster_topvisor_name, tr.name_type, tp2.topic_name
HAVING
    {{position_filter}} = 'all'
    OR ({{position_filter}} = 'top3'   AND AVG(sc.position) <= 3.5)
    OR ({{position_filter}} = 'top5'   AND AVG(sc.position) > 3.6  AND AVG(sc.position) <= 5.5)
    OR ({{position_filter}} = 'top10'  AND AVG(sc.position) > 5.6  AND AVG(sc.position) <= 10.5)
    OR ({{position_filter}} = 'custom' AND AVG(sc.position) >= {{position_custom_min}} AND AVG(sc.position) <= {{position_custom_max}})
ORDER BY clicks_sum DESC
```

### Брендовые таблицы (`vllebf86g20we` и варианты)

Актуальность всех трёх подтверждена владельцем.

**1. `vllebf86g20we` — чистая брендовая таблица одним периодом** (соответствует прежнему «QL-чарт 3»
по составу параметров). Живое имя «Таблица — GSC: Запросы и статистика Бренд — gsc.search_console»,
подпись виджета «GSC: Бренд». Без `JOIN` на структуру TopVisor — только `gsc.search_console` +
`EXISTS` по `common.brand_keywords`. Параметры: `event_date_from` (`__relative_-30d`), `event_date_to`
(`2026-07-21`), `position_filter` (`"all"`), `position_custom_min` (`0`), `position_custom_max` (`0`).
`project_name`/`cluster_topvisor_name`/`mode`/`brand_filter` в чарте не объявлены.
Отображаемые колонки: `request`, `ctr_avg`, `clicks_sum`, `impressions_sum`, `position_avg`.
⚠️ `ctr_avg = AVG(sc.ctr)` — невзвешенный CTR в долях (в отличие от правила взвешенного CTR; на одном
запросе `AVG(sc.ctr)` по дням также отличается от `SUM(clicks)/SUM(impressions)`).

Фактический SQL (сверен по API):

```sql
SELECT
    sc.request,
    SUM(sc.clicks)      AS clicks_sum,
    SUM(sc.impressions) AS impressions_sum,
    AVG(sc.ctr)          AS ctr_avg,
    AVG(sc.position)     AS position_avg
FROM gsc.search_console sc
JOIN common.site_map sm ON sm.id = sc.target_url
WHERE sc.event_date BETWEEN {{event_date_from}}::date AND {{event_date_to}}::date
  AND EXISTS (
      SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%'
  )
GROUP BY sc.request
HAVING
    {{position_filter}} = 'all'
    OR ({{position_filter}} = 'top3'   AND AVG(sc.position) <= 3.5)
    OR ({{position_filter}} = 'top5'   AND AVG(sc.position) > 3.5  AND AVG(sc.position) <= 5.5)
    OR ({{position_filter}} = 'top10'  AND AVG(sc.position) > 5.5  AND AVG(sc.position) <= 10.5)
    OR ({{position_filter}} = 'custom' AND AVG(sc.position) >= {{position_custom_min}} AND AVG(sc.position) <= {{position_custom_max}})
ORDER BY clicks_sum DESC
```

**2. `3u64ms50pe0om` — «бренд (NEW)» = новые брендовые запросы периода.** Живое имя «Таблица — GSC:
Запросы и статистика Бренд (NEW) — gsc.search_console - копия», подпись виджета «GSC: Бренд NEW».
Параметры и их дефолты — те же, что у `vllebf86g20we`.
⚠️ Несмотря на то что в общем описании брендовой группы упоминались редакции cur/pre, **фактический
SQL этого чарта не сводит current и previous в дельту, а отбирает новые брендовые запросы**
(`WHERE p.impressions_previous IS NULL AND p.impressions_current IS NOT NULL` — брендовые запросы,
появившиеся в текущем периоде и отсутствовавшие в предыдущем). Здесь CTR считается уже взвешенно
(`SUM(clicks)*100.0/SUM(impressions)`), позиция `AVG(position)`. Выводятся 5 колонок: `request`,
`clicks_current`, `ctr_current`, `impressions_current`, `position_current`.

Фактический SQL (сверен по API):

```sql
WITH period_bounds AS (
    SELECT
        {{event_date_from}}::date AS cur_from,
        {{event_date_to}}::date   AS cur_to,
        ({{event_date_from}}::date - ({{event_date_to}}::date - {{event_date_from}}::date + 1)) AS prev_from,
        ({{event_date_from}}::date - 1) AS prev_to
),
scoped AS (
    SELECT
        sc.request,
        sc.clicks,
        sc.impressions,
        sc.position,
        CASE
            WHEN sc.event_date BETWEEN pb.cur_from AND pb.cur_to THEN 'current'
            WHEN sc.event_date BETWEEN pb.prev_from AND pb.prev_to THEN 'previous'
        END AS period
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN period_bounds pb
    WHERE sc.event_date BETWEEN pb.prev_from AND pb.cur_to
      AND EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
),
agg AS (
    SELECT
        request,
        period,
        SUM(clicks)      AS clicks_sum,
        SUM(impressions) AS impressions_sum,
        SUM(clicks)::numeric * 100.0 / NULLIF(SUM(impressions), 0) AS ctr_avg,
        AVG(position)    AS position_avg
    FROM scoped
    WHERE period IS NOT NULL
    GROUP BY request, period
),
pivoted AS (
    SELECT
        request,
        MAX(clicks_sum)      FILTER (WHERE period = 'current')  AS clicks_current,
        MAX(impressions_sum) FILTER (WHERE period = 'current')  AS impressions_current,
        MAX(impressions_sum) FILTER (WHERE period = 'previous') AS impressions_previous,
        MAX(ctr_avg)         FILTER (WHERE period = 'current')  AS ctr_current,
        MAX(position_avg)    FILTER (WHERE period = 'current')  AS position_current
    FROM agg
    GROUP BY request
)
SELECT
    p.request,
    p.clicks_current,
    p.impressions_current,
    p.ctr_current,
    p.position_current
FROM pivoted p
WHERE p.impressions_previous IS NULL
  AND p.impressions_current IS NOT NULL
  AND (
        {{position_filter}} = 'all'
        OR ({{position_filter}} = 'top3'   AND p.position_current <= 3.5)
        OR ({{position_filter}} = 'top5'   AND p.position_current > 3.5  AND p.position_current <= 5.5)
        OR ({{position_filter}} = 'top10'  AND p.position_current > 5.5  AND p.position_current <= 10.5)
        OR ({{position_filter}} = 'custom' AND p.position_current >= {{position_custom_min}} AND p.position_current <= {{position_custom_max}})
      )
ORDER BY p.clicks_current DESC
```

**3. `hruchi28y81g0` — брендовая cur & pre (по умолчанию `brand_filter = 'brand'`).** Её полный SQL
побайтово совпадает с блоком cur & pre выше (см. «Пара cur & pre таблиц»), с той разницей, что в
параметрах чарта дефолт `brand_filter` = `"brand"` (у `mdpfd` — `"non_brand"`), а параметры
`project_name` (`"ddos-guard.ru"`), `mode`, `hub_filter` и т.д. у неё также присутствуют и выведены
в селекторах. Поэтому повторно SQL не дублируем — он в блоке выше.

Примечание: на вкладке также есть близкие таблицы агрегаций, которые не вошли в выбранные владельцем
группы спецификации: `93ynu4dgg0ios` («Группы KPI (cur & pre)»), `f95bs9svwwi8y` («Леммы (cur & pre)»),
`ic7nq04fylam1` (диаграмма «Запросы и Группы»). Они **не признаны неактуальными** — просто в этот
раздел документации не включены.

## Датасет-чарт: Лонг-тейл — KPI и аномалии (`v_gsc_longtail_requests`)

Датасет **`tqntbuhd1390c`** (название `v_gsc_longtail_requests`, источник типа `PG_TABLE` —
`analytics.v_gsc_longtail_requests`). Чарт — **`741aqien86bkq`** «Лонг-тейлы — Таблица»
(Wizard `flatTable`) на вкладке «Детальная статистика кластеров». Источник данных — вью
`analytics.v_gsc_longtail_requests` (одна строка = `request × url`, готовые `current`/`prev` и
дельты, брендовые запросы в вью исключены `NOT is_brand`). Порог просадки не зашит в SQL вью —
см. [schema.sql](schema.sql).

⚠️ **`current`/`prev` — 60/60 дней скользящих**, `prev` уходит на 61–120 дней назад. Если окно
`prev` попадает на период нестабильного сбора GSC (окт 2025 — конец апр 2026), `prev`-показатели
будут занижены из-за дыр в сборе, а не из-за реальной просадки. Резкий одновременный рост числа
аномалий среди несвязанных запросов — сначала проверять полноту сбора.

⚠️ `is_long_tail` в вью определяется только через `word_count >= 3`, без условия по объёму показов.
При маленьком знаменателе CTR шум выше — пороговые параметры ниже служат для отсева этого шума.

Фактическое устройство датасета и чарта (сверено с живым API 2026-12-22):

- В датасете **24 поля**: 19 колонок вью (`request`, `url`, `project_name`, `cluster_topvisor_name`,
  `site`, `is_cluster_keyword`, `word_count`, `is_long_tail`, `clicks_current`/`clicks_prev`/`dyn_clicks_pct`,
  `impressions_current`/`impressions_prev`/`dyn_impressions_pct`, `ctr_current`/`ctr_prev`/`dyn_ctr_pct`,
  `position_current`/`position_prev`/`position_delta_abs`) + **3 параметра датасета** (все Float,
  `calc_mode = parameter`) + 1 вычисляемое поле `Аномалия`.
- **Параметры датасета и их фактические дефолты** (ранее в доке стояло `-30` — исправлено на факт):
  - `ctr_drop_threshold_pct` — дефолт **`-20`** (порог падения CTR в % — `dyn_ctr_pct` в вью считается
    в процентах, поэтому `-20` означает падение на 20%);
  - `clicks_drop_threshold_pct` — дефолт **`-20`**;
  - `position_stability_range` — дефолт **`1.5`** (допустимое изменение позиции `position_delta_abs`).
- Вычисляемое поле **`Аномалия`** (формула датасета, `calc_mode = formula`):
  ```
  [is_long_tail] AND (
      [dyn_ctr_pct] <= [ctr_drop_threshold_pct]
      OR [dyn_clicks_pct] <= [clicks_drop_threshold_pct]
  )
  AND [position_delta_abs] <= [position_stability_range]
  ```
  То есть аномалия = лонг-тейл И (просадка CTR **ИЛИ** просадка кликов сильнее порога) И позиция
  изменилась не больше чем на `position_stability_range`. Пороги меняются параметрами (на дашборде
  сейчас селекторов под эти три параметра нет — значения берутся из дефолтов датасета `-20/-20/1.5`,
  если не заданы параметрами в самом чарте/датасете).
- **Фильтры чарта (2 фильтра, а не один)**:
  1. `is_long_tail = TRUE` (`EQ` `"true"`);
  2. **`Аномалия = TRUE`** (`EQ` `"true"`).
  Это значит, таблица показывает **только строки-аномалии**, а не все лонг-тейлы (в прежней версии
  документа упоминался только фильтр `is_long_tail = TRUE` — это было неполно).
- **Отображаемые колонки чарта (14, по порядку)**: `url`, `request`, `clicks_current`, `clicks_prev`,
  `dyn_clicks_pct`, `ctr_current`, `ctr_prev`, `dyn_ctr_pct`, `impressions_current`,
  `impressions_prev`, `dyn_impressions_pct`, `position_current`, `position_prev`,
  `position_delta_abs`. У всех показателей стоит агрегация **`none`** — как и требуется для уже
  готовых дельт (поверх `SUM`/`AVG` не накручиваются). Колонки `project_name`,
  `cluster_topvisor_name`, `site`, `word_count`, `is_cluster_keyword` в чарт не выведены, но есть
  в датасете и доступны для фильтров/селекторов.
- **Фактическая сортировка чарта:** `url` `ASC`, затем `impressions_prev` `DESC`. (В прежнем тексте
  документа была рекомендация `dyn_ctr_pct ASC` — в текущем чарте она не стоит; если цель —
  отсмотр самых сильных падений CTR сверху, сортировку по `dyn_ctr_pct ASC` можно вернуть в чарте.)

⚠️ `dyn_clicks_pct`/`dyn_ctr_pct`/`dyn_impressions_pct` могут быть `NULL` при нулевом `*_prev`
(новый запрос) — в `<=` такое условие даёт `NULL`/`false`, поэтому в «аномалию» новые запросы
через этот блок автоматически не попадут. Если нужно отдельно смотреть новые лонг-тейлы — делать
для них отдельный чарт, а не ослаблять условие `Аномалия`.

## Web Vitals (Wizard-чарты на датасете `WebVitals`)

⚠️ **Прежний раздел описывал QL-чарт WebVitals, которого сейчас нет на дашборде** (с SQL
`analytics.web_vitals_rating(...)` и раскраской по полю `rating`). Проверено живым API: на дашборде
стоят **два Wizard-чарта** на датасете `zu9mbtl6dijsi` (название `WebVitals`, тип `PG_TABLE` — таблица/
вью **`analytics.v_ga4_web_vitals_daily`** в схеме `analytics`). Поля `rating` в вью и функция
`analytics.web_vitals_rating` в базе существуют, но **текущими чартами не используются**.
По решению владельца дашборда (2026-12-22) ниже задокументированы фактические чарты с отметками
об их проблемах (не как целевой эталон).

Общие данные датасета `WebVitals` (`zu9mbtl6dijsi`):
- Колонки вью (10 базовых в датасете + вычисляемые): `event_date`, `metric_name`, `url`,
  `event_count`, `metric_value` (среднее по источнику), `project_name`, `cluster_topvisor_name`,
  `rating` (поле вью).
- В датасете созданы вычисляемые поля (формулы проверены по API):
  - **`avg_value_weighted`** (тип Float):
    ```
    SUM([metric_value] * [event_count]) / SUM([event_count])
    ```
    Взвешенное по числу измерений среднее — аналог `SUM(metric_value*event_count)/SUM(event_count)`
    из старого SQL; в отличие от `metric_value`, корректно агрегируется за длинный период.
  - **`Визуал`** (тип Markup) — отформатированная строка значения с цветом по порогам Google,
    считается по `MAX([metric_name])` и `avg_value_weighted` (агрегация `none` у самого markup-поля):
    ```text
    SIZE(
        IF MAX([metric_name]) = 'LCP' THEN
            IF [avg_value_weighted] <= 2500 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#54A520')
            ELSEIF [avg_value_weighted] <= 4000 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#E6B800')
            ELSE COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#E06666')
            END
        ELSEIF MAX([metric_name]) = 'INP' THEN
            IF [avg_value_weighted] <= 200 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#54A520')
            ELSEIF [avg_value_weighted] <= 500 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#E6B800')
            ELSE COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#E06666')
            END
        ELSEIF MAX([metric_name]) = 'CLS' THEN
            IF [avg_value_weighted] <= 0.1 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted] * 100) / 100)), '#54A520')
            ELSEIF [avg_value_weighted] <= 0.25 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted] * 100) / 100)), '#E6B800')
            ELSE COLOR(BOLD(STR(ROUND([avg_value_weighted] * 100) / 100)), '#E06666')
            END
        ELSEIF MAX([metric_name]) = 'FCP' THEN
            IF [avg_value_weighted] <= 1800 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#54A520')
            ELSEIF [avg_value_weighted] <= 3000 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#E6B800')
            ELSE COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#E06666')
            END
        ELSEIF MAX([metric_name]) = 'TTFB' THEN
            IF [avg_value_weighted] <= 800 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#54A520')
            ELSEIF [avg_value_weighted] <= 1800 THEN COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#E6B800')
            ELSE COLOR(BOLD(STR(ROUND([avg_value_weighted])) + ' мс'), '#E06666')
            END
        END
    , '24px')
    ```
    Пороги цвета (одинаковые с `web_vitals_rating` в `schema.sql` — официальные пороги Google):

    | Метрика | Зелёный (`#54A520`) | Жёлтый (`#E6B800`) | Красный (`#E06666`) |
    |---|---|---|---|
    | LCP | ≤ 2500 мс | 2500–4000 мс | > 4000 мс |
    | INP | ≤ 200 мс | 200–500 мс | > 500 мс |
    | CLS | ≤ 0.1 | 0.1–0.25 | > 0.25 |
    | FCP | ≤ 1800 мс | 1800–3000 мс | > 3000 мс |
    | TTFB | ≤ 800 мс | 800–1800 мс | > 1800 мс |

    Пороги Google рассчитаны на 75-й перцентиль реальных измерений (CrUX), а `avg_value_weighted`
    считается по среднему `metric_value`, взвешенному по `event_count` — это приближение «по среднему»,
    не полноценная методология CrUX.

### WebVitals — График (`72hvtk8kc70cq`, Wizard линейный `line`)

- Слоты: X = `event_date` (`none`), Y = **`metric_value` (`AVG`)**, цвета = `metric_name` (легенда
  по метрикам LCP/INP/CLS/FCP/TTFB).
- ⚠️ **Зашитый фильтр чарта (`sources.filters`)**: `cluster_topvisor_name` `IN` `['Главная']`.
  График всегда показывает только кластер «Главная» (независимо от селекторов кластера для других
  чартов вкладки — на них поля из других датасетов и с именами `cluster_name…` и т.д.).
- ⚠️ **Метрика Y — `AVG(metric_value)`**, а не `avg_value_weighted`: среднее дневных средних без
  веса `event_count` — дни с 10 и с 5000 измерений имеют равный вес (и отличается от «Визуала»
  в сводной таблице ниже, где используется `avg_value_weighted`).
- Описание и hint не заданы (`enableDescription: false`, `enableHint: false`).

### WebVitals — Сводная таблица (`4zet2mjuocsan`, Wizard сводная `pivotTable`)

- Слоты: строки (`rows`) = `cluster_topvisor_name`, колонки (`columns`) = `metric_name`, мера
  (`measures`) = markup-поле **`Визуал`** (агрегация `none`), отображается цветной текст значения
  с порогами из формулы выше. Градиенты/цветовые заливки по фону не используются (`colors` пуст).
- ⚠️ **Зашитый фильтр дат внутри чарта**: `event_date` `BETWEEN`
  `__interval_2026-07-22T00:00:00.000Z_2026-08-18T23:59:59.999Z` — то есть **с 22.07.2026 по
  18.08.2026**, захардкожено в фильтре чарта. Внешний селектор дат вкладки `event_date_from`/
  `event_date_to` не переопределит этот фильтр (фильтр самого чарта пересекается с селектором,
  поэтому при выборе другого периода на дашборде сводная либо останется пустой, либо ограничится
  пересечением дат). Таблица всегда показывает узкое фиксированное окно июль–август 2026.
- ⚠️ **Чарт вставлен на вкладку дважды**: в виджете `lgb` (заголовок «Сводная», `enableDescription: false`)
  и в виджете `Yxx` (заголовок «WebVitals — Сводная таблица», `enableDescription: false`) — один и
  тот же `chartId = 4zet2mjuocsan` в двух местах вкладки «Детальная статистика кластеров». Сам
  `chartId` в воркбуке один; удаление лишнего виджета на дашборде не удаляет сам чарт из каталога.
- По входящим связям датасет `zu9mbtl6dijsi` используется ровно этими двумя чартами (`72hvtk8kc70cq`
  и `4zet2mjuocsan`) — отдельного третьего QL-чарта WebVitals в воркбуке нет.

## Датасет-чарт: KPI-блоки (`v_gsc_requests_kpi` / `v_gsc_requests_kpi_brand`)

Обычные датасеты (не QL) поверх вью, чарты типа RichText/индикатор (`markup_wizard_node`, `metric`,
`isMarkup: true`) на вкладке «Детальная статистика кластеров»:

- **Небрендовый:** датасет `f54hqqbnrso4y` («v_gsc_requests_kpi» → вью `analytics.v_gsc_requests_kpi`),
  чарт `h76lopsr98540` (подпись на дашборде «Запросы по ТОПам KPI», live-имя «Индикатор — GSC:
  Запросы по ТОПам KPI — v_gsc_requests_kpi»). Фильтров у самого чарта нет (`sources.filters` пусто).
- **Брендовый:** датасет `j98xwhqumkn42` (название «v_gsc_requests_kp_brand» — опечатка `kp` вместо
  `kpi` в названии датасета; корневой источник на рабочей области `source_avatars` — вью
  **`analytics.v_gsc_requests_kpi_brand`**), чарт `e43tblce26vax` (live-имя «Индикатор — GSC:
  Запросы Бренд по ТОПам KPI — v_gsc_requests_kp_brand»). Описаний у виджета нет.

  Небольшой гигиенический дефект этого датасета: в списке `sources` у него записаны **два источника**
  — `v_gsc_requests_kpi` и `v_gsc_requests_kpi_brand`, но в `source_avatars` (реально используемая
  схема таблиц) входит **только** `v_gsc_requests_kpi_brand` (`is_root: true`, `avatar_relations`
  пустые, `component_errors` пустые). То есть лишний источник остался от копирования и **в FROM
  не подключается — данные он не дублирует и не искажает**; но в редакторе датасета смущает и его
  можно удалить со вкладки источников для чистоты.

RichText/вычисляемые поля датасетов: `top3_block`, `top5_block`, `top10_block`, `summary_block` и
объединяющее markup-поле **`Метрики`** = `[top3_block] + BR() + BR() + [top5_block] + BR() + BR() +
[top10_block] + BR() + BR() + [summary_block]` (именно `Метрики` стоит в мере `measures` чарта, а не
вью-колонка — полей `*_block` в самой вью БД нет, это поля датасета DataLens). Формулы читают уже
готовые числа вью через `MAX(IF [bucket]='top3' THEN [requests_current] END)` и раскраску/стрелки ▲▼
(`#54A520` зелёный, `#E06666` красный; при `NULL` динамики выводится «н/д»).

**Важно про `NULL`:** DataLens проверяет каждое вхождение `MAX(IF ... END)` независимо — внешний
`IS NULL`-чек не защищает повторное использование того же выражения в `>= 0` или `ABS(...)`. При
доработке таких формул оборачивай в `IFNULL(MAX(IF ...), 0)`, иначе `ERR.DS_API.FORMULA.TRANSLATION:
Invalid comparison with NULL`.

Для `v_gsc_requests_kpi` фильтрация по `mode` (`all`/`keywords_only`) — через селекторы на вкладке
(на вкладке «Детальная статистика кластеров» сейчас **два** селектора с полем `mode`, оба с дефолтом
`["all"]` — один из них параметрический `field: mode` без datasetId, проверяй при настройке связей,
чтобы селектор шёл на нужные чарты). Для `v_gsc_requests_kpi_brand` поля `project_name`/
`cluster_topvisor_name`/`mode` в вью отсутствуют сознательно (бренд не режется кластером), поля —
`site`, `bucket`, метрики.

## Известные грабли (на будущее)

- **`CREATE OR REPLACE VIEW`** в Postgres не даёт убрать/переставить колонки, **ни поменять тип
  существующей колонки** — только дописать новые в конец. Если меняешь состав/порядок полей ИЛИ
  тип — `DROP VIEW ... CASCADE` + `CREATE VIEW` заново.
  ⚠️ Если ошибку `cannot change data type of view column` не заметить в выводе `psql -f` (он
  продолжает выполнять файл дальше и не падает с ненулевым кодом!) — все зависимые `CREATE OR
  REPLACE VIEW` ниже по файлу молча пересоберутся на **старой** версии базовой вью. Всегда смотри
  вывод `psql -f schema.sql` целиком на `ERROR:`. Сейчас `v_gsc_requests_daily` пересоздаётся через
  явный `DROP VIEW IF EXISTS ... CASCADE` перед `CREATE VIEW` в самом файле.
- **`is_cluster_keyword` как `BOOL_OR` поверх уже агрегированного bucket** — не работает (почти
  всегда `TRUE`). Правильно — разводить `mode` как отдельное измерение **до** агрегации (см.
  `buckets` CTE в `v_gsc_requests_kpi`).
- Джойн по `project_name`/`cluster_topvisor_name` — через `IS NOT DISTINCT FROM`, не `=`, потому что
  поля бывают `NULL` (страница вне TopVisor-структуры).
- **`INNER JOIN` на справочник с дублями молча размножает и искажает данные.** Так было с
  `common.products`: дубли по `url_id` заставляли `JOIN` возвращать несколько строк на факт из
  `gsc.search_console`, съезжал `AVG(position)` и bucket. Проверяй `COUNT(*)` до и после джойна.
- **CTR в агрегатах должен быть взвешенным** (`SUM(clicks) / SUM(impressions)`), не `AVG(ctr)` по
  строкам. Во вью (`v_gsc_requests_agg`, `v_gsc_requests_kpi(_brand)`) правило соблюдено, **но в живых
  чартах на 2026-12-22 есть исключения** (зафиксированы в их разделах выше, исправлению в чартах
  они ещё не подвергались): QL-динамика 4 графиков (`AVG(ctr)`), `4yt8f5bi25ken` (`AVG(sc.ctr)`),
  `vllebf86g20we` (`AVG(sc.ctr)`), чарт каннибалов `q879kiy4kdfk8` (`AVG([clicks]/[impressions])`
  и `AVG(clicks)` по кликам). В QL-чартах `ctr` из `gsc.search_console` — доля, в `ctr_avg` части
  чартов домножается на `100` — следи за единицами (доля vs %) при смешивании чартов.
- **Дерево строк (`TREE(ARRAY(...))`) в чарте «Таблица» не суммирует метрики родителям само.**
  Каждая строка узла берёт значения из своей агрегации в SQL/чарте, поэтому все показатели в
  «Столбцах» должны иметь явную агрегацию (`SUM` для кликов/показов, `MAX` для константных на
  родителя счётчиков) — пользователь отдельно подтвердила 2026-12-22, что пересборка с корректными
  агрегациями убирает сбой отображения. В «Столбцах» оставлять только поле дерева из измерений
  (не добавлять рядом `request`/`section`/`url` отдельными колонками).
- **Параметр должен быть и объявлен, и вызван в SQL** — иначе селектор не работает (объявлен `site`
  без `{{site}}` в SQL матрицы) или SQL требует необъявленный параметр (`{{engine}}` в Б2). В QL
  параметры без кавычек (`{{date_from}}`), в `subsql` датасета — с кавычками (`'{{date_from}}'`) и
  обязательно с дефолтами у всех параметров.
- **Описание в чарте может существовать, но не показываться на дашборде.** У виджета есть флаги
  `descriptionEnabled`/`enableDescription` и `hintEnabled`/`enableHint`: по API `description`
  может быть непустым, но при `enableDescription: false` пользователь его не увидит. При проверке
  описаний смотреть и текст, и флаг. Аналогично тексты с «за 60 дней» устаревают при смене селектора
  периода — лучше писать «за выбранный период».
- **«Датасет ни с чем не связан» ≠ «датасет не используется».** Датасеты справочников (`Site_Map`,
  `Поисковые системы`, `ТопВизер`, `Справочник ТопВизер Групп`, `yandex.serp_results`, `Справочник —
  Запросы`) используются **селекторами дашборда** напрямую (`source.datasetId`), хотя потребителей-
  чартов у них по связям 0. Перед удалением любого датасета проверять и `getEntriesRelations`,
  и все `source.datasetId` в селекторах дашборда, и ссылки на датасет из других воркбуков.
- **Битые ссылки на дашборде.** При удалении чарта в каталоге ссылка в `tabs[].items[].data.tabs[]`
  дашборда может остаться (так `lbgo4jpni7a25` на вкладке «Семантическое ядро» — `getWizardChart`
  возвращает 404). Полная сверка состава дашборда — обязательно сопоставление каждого `chartId`
  из `getDashboard` с живым `getWorkbookEntries`.
- **Прежде чем `DROP TABLE/VIEW ... CASCADE`, проверяй ВСЕ зависимые объекты**, не только те, что
  сам трогал в текущей задаче. `common.products` тянула за собой `v_gsc_monthly`/`v_gsc_yearly`.
- **`target`/URL ≠ "запрос отслеживается в TopVisor"**, и **`project_name` нельзя определять по
  домену/URL**: у `ddos-guard.ru`, «Блог DDoS-Guard» и «Термины DDoS-Guard» один корневой `url` в
  TopVisor. Атрибуция в `v_gsc_requests_daily` — приоритет target-URL страницы (`COALESCE(ucm.*,
  kcm.*)`), текст только фолбэк; обратный порядок ломает главную страницу из-за общих фраз вроде
  `anti ddos`, заведённых в проекте `.net`. `is_cluster_keyword` остаётся текстовым.
- **`DISTINCT ON (k.name)` в `keyword_cluster_map`** — подстраховка от фразы, заведённой в
  нескольких группах (берёт меньший `tp.id`).
- **После `DROP VIEW ... CASCADE` датасеты DataLens на этой вью нужно обновлять вручную** («Обновить
  поля» в редакторе датасета) — Postgres даёт вью новый OID, и старые ссылки на поля в датасете
  могут оставаться битыми (`column ... does not exist`) или новое поле не появляться. То же
  касается смены SQL-источника датасета (`subsql`): после замены колонок жми «Обновить поля».

## Приложение: аудит неактуальных объектов воркбука и кандидаты на удаление (2026-12-22)

Проверка выполнена по живому API DataLens (`getWorkbookEntries`, `getDashboard`,
`getWizardChart`/`getQLChart`, `getEntriesRelations(entryId, 'to')`). Сервисный аккаунт имеет
только чтение — **ни один объект ни в DataLens, ни на дашборде в ходе аудита не удалялся**.
Ниже список согласован с владельцем дашборда для ручной чистки.

### 1. Что нужно удалить с самого дашборда «Маркетинг DDG» (ссылка внутри вкладки)

- **Вкладка «Семантическое ядро» (`j8x`)**, элемент `id = Nn2` («Тренд запросов»,
  `chartId = lbgo4jpni7a25`): сам чарт уже удалён в DataLens (API → 404 `NOT_EXIST_ENTRY`), на
  дашборде осталась битая ссылка. Согласовано: удалить этот виджет с вкладки в редакторе дашборда.
- **Лишний дубль сводной WebVitals на вкладке «Детальная статистика кластеров»** (рекомендация,
  не стояла в явном вопросе на удаление — на смотрение владельца): один и тот же чарт `4zet2mjuocsan`
  вставлен дважды (виджеты `lgb` «Сводная» и `Yxx` «WebVitals — Сводная таблица»). Если двойная
  таблица не нужна — удалить один из двух виджетов с дашборда (сам чарт `4zet2mjuocsan` останется).

### 2. Сохранённые несмонтированные чарты-заготовки (НЕ удалять)

Из 57 чартов воркбука, которые не размещены ни на одном дашборде организации, владелец оставила
**только эти 3 заготовки** (их нет на дашборде, но они осознанно сохранены; в основную спецификацию
дашборда не входят):

- `bupl6kybrqe0u` — «Вью, просмотры GSC — Линейная диаграмма» (датасет `m50v7wsk7hlq5` «Вью,
  просмотры GSC» — датасет тоже **не** удалять, нужен этому чарту);
- `ujc285u7lgaid` — «Таблица — Релевантность_Видимость_Ср.Поз — QL-чарт» (QL-чарт, SQL внутри чарта);
- `tp2r8e8paurad` — «Релевантность % — График» (источник — датасет **`9dlc8t79h3n8u` из другого
  воркбука**, поэтому в списке датасетов этого воркбука не фигурирует).

### 3. Кандидаты на удаление: 54 несмонтированных чарта

Признаны неактуальными владельцем. Проверено по `getEntriesRelations(..., 'to')`, что ни один из
этих чартов **не размещён ни на одном дашборде** в организации (не только на «Маркетинге DDG»).
Удалять можно по одному или пакетно в каталоге воркбука (сортировка по алфавиту):

| `entryId` | Название |
|---|---|
| `hokhwtvz8fp42` | Видимость % — Индикатор |
| `qxu5wfzj0s8ub` | Видимость % GSC — Индикатор |
| `lz8zl1kcxo5w6` | Визиты, Визиты по типам устройств и ОС |
| `yclcyewfag4aj` | Визиты, Визиты, просмотры и посетители по браузерам |
| `v9i9vbtc7d14g` | Визиты, Динамика времени на сайте |
| `xbkbxdve9f38i` | Визиты, Динамика глубины просмотров |
| `t7g7t9ra5bz0e` | Визиты, Динамика отказов |
| `1fof1hzidj7gm` | Визиты, Динамика трафика |
| `zdmdzfxgbh5ck` | Визиты, Доля визитов по браузерам |
| `m090m2mhw3p27` | Визиты, Доля источников траффика визитов |
| `s6f6s8sn29wed` | Визиты, Отказы по последнему источнику трафика |
| `6ktk6m66ggzur` | Визиты, Показатели визитов по типам устройств |
| `o2b2o4ojy5r69` | Визиты, Соотношение типов устройств по времени суток |
| `t7gbws0xh3lce` | Все запросы с поиска — Таблица |
| `t0x0lwks66ske` | Всего запросов — Индикатор |
| `xajcpadixig8i` | Доля брендовых запросов — Индикатор |
| `ld3jc1i8d9k44` | Запросы: всего — Индиктор |
| `szucfkrt5k36d` | Клики — Индикатор |
| `v3y7rjvf5du8g` | Клики — Сравнение с прошлым годом — Линейная диаграмма - копия |
| `6doo7tp02mdar` | Клики (-1) — Индикатор |
| `wao9xwin0p6uh` | Метрика Визиты — Индикатор |
| `ft7toakw224c0` | Метрика Визиты (всего)— Индикатор |
| `2gugsv6qnxcan` | Метрика Просмотры — Индикатор |
| `elh87g2k303mz` | Общая статистика по группам — Таблица |
| `kronpvia9abe5` | Позиции — Комбинированный график |
| `2lhuz0gdgprql` | Позиции GSC  (текущий год vs предыдущий) — QL-чарт |
| `u1we2gl6znd6f` | Позиция — Индикатор - копия - копия |
| `krm4v80pp4665` | Показы — Индикатор |
| `8fcb4zi8thdyt` | Показы — Комбинированный график |
| `y5ob9xoipqfej` | Показы по Типу запроса — Круговая диорама |
| `o73fy7gklq3y7` | Показы GSC  (текущий год vs предыдущий) — QL-чарт |
| `j3a0ugo6526m3` | Прогресс выполнения по дням |
| `q4d4q6ql07tab` | Просмотры, Динамика просмотров и посетителей |
| `u8h8uaup4byif` | Просмотры, Доля возрастов по времени суток |
| `cqzqcsepj5wax` | Просмотры, Доля просмотров по ориентации экрана |
| `es1seugrl7yez` | Просмотры, Доля просмотров по полу |
| `hv4vhxjuoa1k2` | Просмотры, Просмотры по браузерам |
| `iw5wiykvpb2m3` | Просмотры, Просмотры по времени суток |
| `ky7yk0mxrd4q5` | Просмотры, Просмотры по разрешению экрана |
| `t0wh6w1ctjv0e` | Релевантность % — Индикатор |
| `oiqr1128zz6s8` | Селектор для  tmp_dynamics - QL-чарт |
| `i05dk4kd05363` | Справочник — Запросы — Таблица |
| `nv3qapz9pt7o8` | Сравнение кликов с предыдщуими периодами — Таблица |
| `ddrwclx6i4vex` | Статистика по поиску (Бренд) — Индикатор |
| `ihpi9edcx9as2` | Текст красивой таблицы - Новый QL-датасет |
| `2iw4p9dvb6wan` | ТопВизер — Средняя позиция — Индикатор |
| `8p0f4xb5i0bqt` | ТопВизер Запросы — Таблица |
| `k1kodp4i5dqq5` | ТопВизор и GSC — Таблица |
| `8mazgnqp3tfat` | CTR —  ТОП 3 —  (Не Бренд) |
| `y50io1bnmnamj` | CTR — Индикатор - копия |
| `5c98w0iq6kbwq` | CTR — Комбинированный график |
| `18qdloqh7ujsm` | CTR по Хабам — Круговая диорама - копия |
| `ydcatkwu4ymuj` | SOV |
| `dssafnes6jowy` | SOV (по CTR) |

⚠️ Одна оговорка по справочным чартам среди них: `i05dk4kd05363` («Справочник — Запросы — Таблица»)
сам по себе чартом нигде не размещён (можно удалять), но **его датасет `2kpw9q6anmsqn` («Справочник —
Запросы») используется селектором дашборда** — датасет удалять нельзя.

### 4. Кандидаты на удаление: 8 датасетов воркбука

Всего в воркбуке 29 живых датасетов. К удалению отобраны только те, которые:
- не используются ни одним чартом на дашборде, **и**
- не используются ни одним селектором дашборда, **и**
- все их живые чарты-потребители (если они есть) уже входят в список 54 кандидатов выше.

**A. Можно удалять сразу — 3 датасета вообще без связей (`totalRel = 0`, нет ни чартов, ни селекторов):**

| `entryId` | Название |
|---|---|
| `78tz2zeyugxir` | GSC по запросам — Бренд — Индикатор |
| `rqzpp9ga3pvyb` | GSC по запросам — Индикатор |
| `mle52ytkxv2s6` | WordStat:Top_Requests |

**B. Удалять ТОЛЬКО ПОСЛЕ удаления их чартов-потребителей из списка выше — 5 датасетов:**

| `entryId` | Название | Связанные чарты (все — в списке 54 кандидатов) |
|---|---|---|
| `oumastxnlooa9` | GSC и Справочники | 18 несмонтированных чартов из списка 54 (старые индикаторы/диаграммы CTR/показов/кликов и др.) |
| `wajawcwr6d0mh` | Метрика Визиты | 5 чартов «Визиты…» из списка 54 |
| `0ene0g2871vyl` | Метрика Просмотры | 3 чарта «Просмотры…» из списка 54 |
| `yycgh3at8da0i` | Статистика по поиску (Бренд) | `ddrwclx6i4vex` («Статистика по поиску (Бренд) — Индикатор») |
| `5m58kxrgnk1kq` | ТопВизор и GSC | `k1kodp4i5dqq5` («ТопВизор и GSC — Таблица») |

Если удалить эти 5 датасетов раньше чартов, DataLens заблокирует удаление из-за связанных объектов.

**Датасеты, которые НЕЛЬЗЯ удалять, хотя у них 0 чартов-потребителей на дашборде** (используются
селекторами дашборда): `5tnbavtlyo28o` (`Site_Map`), `f6birggvi3wwy` (`yandex.serp_results` —
селектор `request`), `8anuivpu4x8yr` (`Поисковые системы`), `smuylvwi5vnwc` (`Справочник ТопВизер
Групп`), `lnyynos76m2c4` (`ТопВизер`), а также `2kpw9q6anmsqn` (`Справочник — Запросы`, 1 селектор +
1 несмонтированный чарт). И датасет `m50v7wsk7hlq5` («Вью, просмотры GSC») оставить — нужен
сохранённому чарту-заготовке `bupl6kybrqe0u`. Остальные датасеты воркбука используются чартами,
размещёнными на дашборде (или этими чартами вместе с другими).
