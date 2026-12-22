# GSC-дашборды в DataLens

Документация того, что живёт **только в DataLens** (QL-чарты, датасеты, RichText-формулы) —
это не хранится в БД/репозитории, поэтому легко забыть логику. SQL-вью, на которых всё
строится, — в [schema.sql](schema.sql).

Несмотря на название файла, в [schema.sql](schema.sql) заодно лежит и `analytics.v_ga4_web_vitals_daily`
(Core Web Vitals из GA4, не GSC) — см. раздел "QL-чарт: Web Vitals" ниже, отдельный файл заводить не стали.

## Источник данных

`gsc.search_console` — сырые данные Google Search Console (event_date, request, target_url → id
из `common.site_map`, clicks, impressions, ctr, position). Коллектор: `services/gsc/GSCCollector.js`.

⚠️ Ежедневный сбор был нестабилен с октября 2025 по конец апреля 2026 (сбои cron —
см. историю в этом чате от 2026-07-21). Полноценная непрерывная история есть примерно
с конца апреля 2026 — из-за этого сравнение "год к году" на некоторых страницах/кластерах
может показывать пусто за `previous`, это не баг.

## Цепочка вью (services/analytics/schema.sql)

```
topvisor.dim_keywords/dim_groups/dim_projects
      │
      ├──▶ v_topvisor_keyword_cluster_map  — request → project_name/cluster_topvisor_name
      │                                       (по тексту, не по target)
      └──▶ v_topvisor_group_target_urls    — project_name/cluster_topvisor_name → url_norm
                                              (только там, где target проставлен)

Обе переиспользуются и в v_gsc_requests_daily ниже, и напрямую в QL-чартах
(параметризация через внешний WHERE — см. комментарий над ними в schema.sql).

gsc.search_console
      │
      ▼
v_gsc_requests_daily   — + project_name/cluster_topvisor_name: COALESCE, target-URL страницы
      │                    (v_topvisor_group_target_urls) ПРИОРИТЕТНЕЕ текста запроса
      │                    (v_topvisor_keyword_cluster_map) — текст только фолбэк для страниц
      │                    без известного target. Обратный порядок ломает данные, см.
      │                    "Известные грабли". is_cluster_keyword остаётся строго текстовым
      │                    (отдельное понятие — "заведена ли именно эта фраза как ключевая",
      │                    не атрибуция страницы). is_brand (common.brand_keywords),
      │                    site (RU/EN/other по домену common.site_map.url). Без ограничения
      │                    по периоду (снято 2026-09-28, раньше было "последние 6 месяцев" —
      │                    фильтруй event_date снаружи, индексы на нём есть).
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
                                      для отдельной большой таблицы (не часть основной цепочки,
                                      строится напрямую из gsc.search_console)
```

`product_name`/`common.products` в цепочке больше нет — таблица содержала дубли по `url_id`,
JOIN на неё размножал строки `gsc.search_console` и искажал средние (см. "Известные грабли").
Дропнута (`DROP TABLE common.products CASCADE`). "Продуктом"/меткой страницы теперь везде
служит связка `project_name`/`cluster_topvisor_name` через TopVisor.

Брендовые запросы определяются в `v_gsc_requests_daily`:
```sql
EXISTS (SELECT 1 FROM common.brand_keywords bk WHERE sc.request ILIKE '%' || bk.keyword || '%')
```
Список брендовых слов — таблица `common.brand_keywords`.

## Вкладка «Блог» (раздел сайта `section = 'blog'`)

Отдельная вкладка дашборда, v1: KPI-плитки GSC, график трафика (GA4 vs Метрика),
таблица страниц с KPI и трафиком. Всё строится на колонке `common.site_map.section`
(миграция `services/gsc/migrations/2026-12-18_site_map_section.sql`) и функции
`common.url_section(url)` — она классифицирует URL по пути, оба домена (.ru/.net) и www.
Для `traffic_organic_landing.page` используем функцию напрямую, а не JOIN на `site_map`:
часть страниц (свежие дайджесты) есть в трафике, но ещё не попала в `site_map` через
GSC — при JOIN они потеряются (~1% сессий, но это самые новые страницы блога).

**Общие параметры QL:** `date_from`/`date_to` (Date, общие фильтры даты дашборда),
`site` (String: `all`/`ru`/`en`, дефолт `all`).

⚠️ **Трафик — только RU, только органика, помесячно.** Источник
`reports.traffic_organic_landing` (source × engine × page × month, собирается с
2024-10) не содержит `ddos-guard.net` — у страниц англ. блога колонки трафика будут 0.
Если вкладка должна показывать трафик и по .net — это отдельная задача на сбор.
`traffic_daily` (дневной, оба источника) не подходит: он на уровне хоста, без страниц,
раздел из него не выделить.

### QL-чарт Б1: KPI-плитки GSC блога

Четыре Indicator-чарта с одинаковым SQL, каждый берёт своё поле
(`clicks` / `impressions` / `ctr` / `avg_position`). CTR — взвешенный
(`SUM(clicks)/SUM(impressions)`), позиция — взвешенная по показам, как везде в этом файле.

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

### QL-чарт Б2: Трафик блога — две линии (GA4 vs Метрика)

Линейный график: ось X — `month`, линии — `source`, значение — `sessions`.
Опциональный параметр `engine` (String: `all`/`Google`/`Yandex`/`Other`, дефолт `all`)
— селектором на дашборде.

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

Точки — месяцы (дневных данных по страницам нет, см. предупреждение выше), поэтому
`date_from`/`date_to` округляются до границ месяцев. Фильтр `site` тут не нужен —
в таблице только RU.

### QL-чарт Б3: Таблица страниц блога — KPI + трафик обеих аналитик

Строка = страница. GSC суммируется за выбранный период, трафик — за полные месяцы,
покрывающие период (та же логика `date_trunc`, что в Б2). Драйвер таблицы — GSC
(`LEFT JOIN` трафика): страница без GSC-показов, но с трафиком (редкий хвост свежих
дайджестов) в таблицу не попадёт — осознанное упрощение v1.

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

⚠️ При `site = 'en'` колонки `ga4_sessions`/`metrika_sessions` будут нулями (трафика
.net в базе нет) — это ограничение сбора, не баг чарта.

Все три SQL проверены на боевых данных (2026-12-18): KPI блога за сен–ноя 2026 —
2386 кликов / 734k показов / CTR 0.33% / позиция 13.16; помесячный трафик GA4 и
Метрики сходятся по порядку величины (±10%); топ страниц таблицы соответствует
ожиданиям (статьи про модель OSI, UDP, кибербезопасность).

## Пересечение семантики разделов (Блог × База знаний × Основные)

Обзор объёма семантики разделов и их общих запросов + детальная таблица
конкурирующих страниц. Нативных Venn/пузырьковых чартов в DataLens нет, поэтому
«общий вид» собирается из тепловой матрицы (П1) и деревьев/таблиц пересечений
(П4, П3) — этого достаточно, потому что разделов ровно три. (Чарт сегментов
Венна П2 удалён как избыточный 2026-12-22; поля `segment` и `is_*` остаются в
датасете для фильтрации.)

Почему не страницы одного раздела: пересечения внутри раздела нулевые
(проверено 2026-12-18: максимум 61 общий запрос на пару страниц блога из сотен) —
это признак здоровой структуры, визуализировать нечего. Между разделами
пересечения содержательные (90 дней): Блог×БЗ — 1045, Блог×Основные — 1101,
БЗ×Основные — 475, во всех трёх — 757 запросов.

**Общие параметры дашборда (глобальные):** `date_from`/`date_to` (Date) и
`site` (String: `all`/`ru`/`en`, дефолт `all`). Все они должны быть объявлены
в **каждом** датасете с дефолтами и **вызываться в SQL** — объявленный, но
не вызванный в SQL параметр ничего не фильтрует.

⚠️ **Кавычки вокруг параметров: QL-чарт vs датасет.** В QL-чартах Date- и
String-параметр подставляется строковым литералом (`'2026-11-01'`), поэтому там
пишем `{{date_from}}::date` и `{{site}}` без кавычек. В SQL-источнике **датасета**
подстановка текстовая, без кавычек — параметр нужно оборачивать самим:
`'{{date_from}}'::date` и `'{{site}}'`. Иначе Postgres посчитает `2026-11-01`
арифметикой (2026−11−1=2014) и упадёт с `cannot cast type integer to date`.
В SQL ниже датасетный вариант (с кавычками); для QL-чарта кавычки вокруг `{{...}}`
уберите. Имена параметров в датасете должны посимвольно совпадать с
плейсхолдерами, а у каждого параметра должно быть значение по умолчанию —
иначе валидация отправит `{{date_from}}` в базу как есть (`syntax error at or
near "{"`).

### Чарт П1: Тепловая матрица пересечений (обзор)

Только как **датасет** (сводная таблица недоступна для QL-чартов): SQL-источник
с параметрами `date_from`/`date_to` (тип «Дата») и `site` (тип «Строка»,
дефолт `all`) — с дефолтами у всех; далее чарт «Сводная таблица» поверх него.

Pivot table: строки — `section_row`, колонки — `section_col`, мера — `SUM(requests)`,
цветовая шкала по значению (тепловая заливка ячеек). Диагональ — все запросы
раздела (включая пересечённые), вне диагонали — запросы, присутствующие в обоих
разделах пары (включая попадающие во все три — поэтому сумма строки больше
диагонали, это не ошибка, а свойство пересечений множеств).

```sql
WITH req_sections AS (
    SELECT DISTINCT sc.request, sm.section
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    WHERE sc.event_date >= '{{date_from}}'::date
      AND sc.event_date <= '{{date_to}}'::date
      AND sm.section IN ('blog', 'kb', 'other')
      AND ('{{site}}' = 'all'
           OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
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

### Датасет «Пересечения» (единый — дерево П4 и таблица П3)

Один датасет на все чарты пересечений, кроме матрицы П1 (ей нужны 9 готовых
строк-ячеек, поэтому она отдельная — см. примечание в конце раздела).
До 2026-12-22 было два связанных датасета («Пересечения — запросы» + «(дерево)»,
связь LEFT по `request`) — это давало дубли полей (`site (1)`/`site (2)`) и
путаницу в связях селекторов, поэтому всё собрано в один широкий датасет.

Зерно: `request × section` — по каждой паре лучшая страница (`rn = 1` по
показам). Реквест-уровневые поля (`segment`, `req_*`, `is_*`, `*_page`/`*_pos`/
`*_impressions`/`*_clicks` по разделам) повторяются константой на всех строках
запроса.

SQL-источник (параметры `date_from`/`date_to` типа «Дата» и `site` типа
«Строка», дефолт `all` — у всех с дефолтами):

```sql
WITH ranked AS (
    SELECT sc.request, sm.section, sm.url,
           SUM(sc.impressions) AS impr,
           SUM(sc.clicks) AS clicks,
           SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS pos,
           row_number() OVER (PARTITION BY sc.request, sm.section
                              ORDER BY SUM(sc.impressions) DESC) AS rn
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    WHERE sc.event_date >= '{{date_from}}'::date
      AND sc.event_date <= '{{date_to}}'::date
      AND sm.section IN ('blog', 'kb', 'other')
      AND ('{{site}}' = 'all'
           OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
    GROUP BY sc.request, sm.section, sm.url
),
best AS (SELECT * FROM ranked WHERE rn = 1),
totals AS (
    SELECT request,
           sum(impr)::int   AS req_total_impressions,
           sum(clicks)::int AS req_total_clicks
    FROM ranked
    GROUP BY request
),
pivot AS (
    SELECT request,
           count(DISTINCT section)::int  AS req_sections_cnt,
           max((section = 'blog')::int)  AS is_blog,
           max((section = 'kb')::int)    AS is_kb,
           max((section = 'other')::int) AS is_other,
           max(url) FILTER (WHERE section = 'blog')  AS blog_page,
           max(pos) FILTER (WHERE section = 'blog')  AS blog_pos,
           (max(impr) FILTER (WHERE section = 'blog'))::int   AS blog_impressions,
           (max(clicks) FILTER (WHERE section = 'blog'))::int AS blog_clicks,
           max(url) FILTER (WHERE section = 'kb')    AS kb_page,
           max(pos) FILTER (WHERE section = 'kb')    AS kb_pos,
           (max(impr) FILTER (WHERE section = 'kb'))::int   AS kb_impressions,
           (max(clicks) FILTER (WHERE section = 'kb'))::int AS kb_clicks,
           max(url) FILTER (WHERE section = 'other') AS other_page,
           max(pos) FILTER (WHERE section = 'other') AS other_pos,
           (max(impr) FILTER (WHERE section = 'other'))::int   AS other_impressions,
           (max(clicks) FILTER (WHERE section = 'other'))::int AS other_clicks
    FROM best
    GROUP BY request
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
SELECT b.request,
       b.section,
       b.url,
       b.impr::int   AS impressions,
       b.clicks::int AS clicks,
       b.pos         AS position,
       COALESCE(t.ga4_sessions, 0)     AS ga4_sessions,
       COALESCE(t.metrika_sessions, 0) AS metrika_sessions,
       p.req_sections_cnt,
       p.is_blog, p.is_kb, p.is_other,
       t2.req_total_impressions,
       t2.req_total_clicks,
       p.blog_page, p.blog_pos, p.blog_impressions, p.blog_clicks,
       p.kb_page, p.kb_pos, p.kb_impressions, p.kb_clicks,
       p.other_page, p.other_pos, p.other_impressions, p.other_clicks,
       CASE
           WHEN p.is_blog = 1 AND p.is_kb = 0 AND p.is_other = 0 THEN 'only_blog'
           WHEN p.is_blog = 0 AND p.is_kb = 1 AND p.is_other = 0 THEN 'only_kb'
           WHEN p.is_blog = 0 AND p.is_kb = 0 AND p.is_other = 1 THEN 'only_other'
           WHEN p.is_blog = 1 AND p.is_kb = 1 AND p.is_other = 0 THEN 'blog_kb'
           WHEN p.is_blog = 1 AND p.is_kb = 0 AND p.is_other = 1 THEN 'blog_other'
           WHEN p.is_blog = 0 AND p.is_kb = 1 AND p.is_other = 1 THEN 'kb_other'
           ELSE 'all_three'
       END AS segment
FROM best b
JOIN pivot p ON p.request = b.request
JOIN totals t2 ON t2.request = b.request
LEFT JOIN traffic t ON t.url = b.url
```

**Правила агрегации — самое важное место датасета.** Часть метрик живёт не в
зерне датасета, поэтому:

- постраничные показатели (`impressions`, `clicks`, `ga4_sessions`,
  `metrika_sessions`) — агрегация **SUM** (строки друг друга не дублируют);
- реквест-уровневые показатели (`req_sections_cnt`, `req_total_impressions`,
  `req_total_clicks`, `*_impressions`/`*_clicks` по разделам) — **только MAX**:
  значение константно внутри запроса, а SUM умножит его на число разделов
  запроса и завысит в 2–3 раза;
- `position`, `*_pos` — AVG (одна строка на `request × section`, агрегация
  ничего не искажает);
- число запросов в чартах — всегда `COUNTD(request)`, никогда `COUNT(request)`
  (строк больше, чем запросов).

Измерения: `request`, `section`, `url`, `segment`, `*_page` (колонки `site`
нет — фильтрация по сайту идёт глобальным параметром `site` внутри SQL, иначе
снова получите одноимённые поля).

⚠️ **Сайт — параметром, не колонкой.** Параметр `site` (`all`/`ru`/`en`) режет
строки `sm.url` в CTE `ranked` до агрегации: при `site = 'ru'` пересечения и
сегменты считаются **внутри RU-домена** (запрос, ранжировавшийся на `.ru`-блоге
и `.net`-главной, при `site = 'ru'` попадёт в `only_blog` — это логично: на
одном домене пересечения с EN-главной нет). Дополнительный фильтр чарта по
колонке `site` не нужен — хватает глобального селектора.

⚠️ Трафик (`ga4_sessions`/`metrika_sessions`) — помесячный и только
RU-органика: у `.net`-строк нули (ограничение сбора, не баг), при «рваных»
границах периода берутся полные месяцы, его покрывающие (`date_trunc`).
Дневной таблицы по страницам в базе нет. Подробнее — предупреждение в разделе
«Вкладка "Блог"».

#### Чарт П3: Страницы-конкуренты (детальный)

**Таблица**: измерения `request`, `blog_page`, `kb_page`, `other_page`;
показатели `MAX(blog_pos)`, `MAX(kb_pos)`, `MAX(other_pos)`,
`MAX(req_total_impressions)`, `MAX(req_total_clicks)` (MAX — потому что
поля реквест-уровневые, см. правила агрегации); сортировка по
`MAX(req_total_impressions)` ↓. Фильтры (по показателям, после агрегации):

- `MAX(req_sections_cnt) >= 2` — запросы, ранжирующиеся в 2+ разделах;
- `MAX(req_total_impressions) >= 100` — отсев шума, порог на вкус;
- `segment` — **селектором на дашборде** с мультивыбором. Сегменты — строгие
  (без третьего раздела), поэтому «всё общее Блог×БЗ» = `blog_kb` + `all_three`.

#### Чарт П4: Дерево запросов → разделов → страниц

**Древовидная таблица**: `TREE(ARRAY([request], [section], [url]))`. Колонки:
`SUM(impressions)`, `SUM(clicks)`, CTR — вычисляемое поле
`SUM([clicks]) / SUM([impressions])` (взвешенный, не AVG по строкам — иначе
мелкие запросы с 1 показом исказят итоги узлов), `AVG(position)`,
`SUM(ga4_sessions)`, `SUM(metrika_sessions)`. Фильтрация по сайту —
глобальным параметром `site` (уже в SQL датасета). Если дерево стоит на вкладке «Блог» и пересечения
с другими разделами там не нужны — добавьте фильтр чарта `section = 'blog'`;
если смысл чарта в пересечениях, фильтровать не надо.

Это детектор каннибализации между разделами (классика: `модель osi` — Блог
позиция 7.0 vs БЗ `/osi-model` 8.1; `udp` — Блог 3.7 vs БЗ 64.1).

⚠️ Страница в колонке раздела — **лучшая** (по показам) страница раздела по этому
запросу, но не обязательно единственная: запрос может ранжироваться по нескольким
страницам одного раздела. Для решения «какая страница должна владеть запросом»
этого достаточно; полный список страниц — отдельный дрилл-даун при необходимости.

⚠️ **Почему П1 (матрица) — отдельный датасет.** Ячейка «Блог × БЗ» — пересечение
множеств: запрос из трёх разделов должен посчитаться сразу в трёх ячейках.
Сводная таблица раскладывает каждую строку ровно в одну ячейку и размножать
запросы по парам разделов не умеет (LOD-выражений уровня «per request» в
DataLens нет). Поэтому матрица остаётся датасетом с готовыми 9 строками-ячейками.

## Стабильность запросов блога (волатильность позиций)

Задача: найти запросы блога, позиция которых «гуляет» день ото дня, и
отсортировать их по приоритету оптимизации. Метрики по дням за период:

- `pos_stddev` — стандартное отклонение дневной позиции (главная мера
  «нестабильности»);
- `pos_trend_30d` — наклон линейной регрессии позиции за период, приведённый
  к 30 дням (положительный = позиция ухудшается, растёт номер в выдаче);
- `priority_score` = показы × `pos_stddev` × вес зоны позиции (1.0 при
  позиции 3–25 — там есть что терять и куда расти; 0.2 в топ-3, 0.4 глубже 25).

Датасет (SQL-источник, параметры `date_from`/`date_to` типа «Дата» и `site`
типа «Строка», дефолт `all`, с дефолтами у всех; кавычки `'{{date_from}}'::date`
и `'{{site}}'` — см. правило выше). Пороги отсечения шума зашиты: ≥ 7 дней с
данными и ≥ 100 показов за период.

⚠️ `round(x::numeric, 1)` с кастом обязателен — `STDDEV_SAMP`/`REGR_SLOPE`
возвращают `double precision`, а `round(double, int)` в Postgres нет.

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

### Чарт Н1: Карта нестабильности (Точечная диаграмма)

X = `pos_stddev`, Y = `pos_avg`, размер точек = `impressions`, подпись/тултип —
`request` (+ `page`). Как читать квадранты:

- **Правый низ** (большой разброс, позиция 4–15) — приоритет №1: запросы с
  трафиком, позиция которых «плавает»; оптимизация страницы под них даёт
  самый быстрый эффект.
- **Левая середина** (стабильные, позиция 11–20) — точечная оптимизация:
  страница держится на краю первой страницы выдачи, нужен рывок.
- **Левый низ** (стабильный топ) — зона удержания, не трогаем.
- **Правый верх** (нестабильные глубоко) — низкий приоритет: там и так мало
  трафика, точки мелкие.

Реальный топ по `priority_score` (60 дней, проверено 2026-12-22):
`кибербезопасность` (5704 пок., stddev 5.6, trend +3.5), `dos-атака` (9208,
2.8, −0.2), `ddos` (5700, 4.1, +3.3), `osi layers` (1130, **stddev 16.6,
trend +17.8** — сильнейшая деградация), `dns server` (stddev 21.7,
trend +20.6). Для контраста: `хакер` (22133 пок., stddev 0.7) — стабилен.

### Чарт Н2: Таблица приоритетов (Таблица)

Все поля датасета колонками, сортировка `priority_score` ↓. Колонка `page`
нужна, чтобы сразу видеть, какая страница блога владеет запросом (лучшая по
показам).

#### Условное форматирование Н2 (почему шкалы именно такие)

Реальное распределение по блогу (60 дней, 540 запросов с показами ≥ 100 и
≥ 7 днями данных, проверено 2026-12-22): медиана `pos_stddev` = 2.81 (p25
1.88, p75 11.76, p90 18.68), медиана `pos_trend_30d` = **+1.26** (p75 5.25,
p95 26.5) — 81% запросов имеют тренд ≥ 0, потому что весь блог за период
немного дрейфовал по позиции вверх по номеру. Отсюда правила:

- **`pos_trend_30d` — дивергентная шкала зелёный → белый → красный, центр 0,
  границы вручную −20 / +20.** Плохое (красное) — положительный тренд
  (позиция численно растёт). Автоматический min/max НЕ включать: из-за
  перекоса (медиана +1.26, а не 0) ноль перестанет быть белым и почти вся
  таблица покраснеет. Рекомендуемые дискретные условия (режим «по условиям»,
  пороги под реальный перцентильный профиль):
  - `<= -3` — зелёный (заметное улучшение);
  - `-3 … +2` — без заливки (около фонового дрейфа блога +1.3);
  - `+2 … +5` — светло-жёлтый (лёгкое ухудшение, внимание);
  - `+5 … +10` — оранжевый (верхние ~25% по ухудшению);
  - `>= +10` — красный (сильная деградация, топ ~12%).
- **`pos_stddev` — однотонная последовательная шкала (белый → красный или
  белый → оранжевый), границы 0 и 20 вручную.** НЕ зелёно-красная: разброс —
  не мера успеха, маленький stddev не значит «хорошо» (можно стабильно сидеть
  на 40-й позиции). Ориентиры чтения: до 3 стабильно (медиана), 5–12 заметная
  качка, >12 сильная (верхний хвост распределения). Граница 20 — около p95,
  чтобы выбросы stddev 40+ не съедали всю цветовую шкалу.

Все SQL проверены на боевых данных (2026-12-18, 90 дней): распределение по
сегментам сходится с сегментным запросом (13544/9108/3279/1045/1101/475/757),
матрица сходится с сегментами (16447 = 13544+1045+1101+757), детальная таблица
показывает реальные кейсы каннибализации Блог×БЗ.

## QL-чарт 1: KPI по кластеру (сумма кликов/показов, средние CTR/позиция)

Источник — `gsc.search_console` напрямую (не через вью выше — считался отдельно под кластерный
фильтр до появления `v_gsc_requests_*`). Резолвит целевой URL кластера через
`topvisor.dim_keywords → dim_groups → dim_projects → dim_projects_engines`.

Параметры QL: `project_name`, `cluster_topvisor_name`, `event_date_from`/`event_date_to`,
`mode` (`all` — все GSC-запросы по целевому URL кластера / `keywords_only` — только те, что
реально есть в `dim_keywords`), `compare_mode` (`yoy` — год к году / `pop` — период к периоду).

Для year-over-year/period-over-period график строится с `day_offset` на оси X (день от начала
периода) и `period` (`current`/`previous`) как разбивка/легенда — не используем `event_date`
напрямую на оси X, иначе current и previous не совпадут по дням.

## QL-чарт 2: Таблица запросов по кластеру

Тот же принцип (резолв URL кластера через TopVisor), но группировка по `sc.request` вместо
агрегирования в одну строку. Параметры: `project_name`, `cluster_topvisor_name`,
`event_date_from`/`event_date_to`, `mode`, `brand_filter` (`all`/`brand`/`non_brand`),
`position_filter` (`all`/`top3`/`top5`/`top10`/`custom`) + `position_custom_min`/
`position_custom_max` (Float, с дефолтами вроде `0`/`100` — иначе на пресетах, отличных от
`custom`, всё равно словишь ошибку типа, см. грабли ниже). Колонки: `request`, `clicks_sum`,
`impressions_sum`, `ctr_avg`, `position_avg`, `is_cluster_keyword`, `is_brand`.

Границы бакетов позиции (`HAVING` по `AVG(sc.position)`, не `WHERE` по сырой `sc.position` —
фильтровать нужно по средней позиции запроса за период, а не по позиции отдельного дня):
`top3` — `<= 3.5`, `top5` — `> 3.5 и <= 5.5`, `top10` — `> 5.5 и <= 10.5`.

## QL-чарт 3: Таблица запросов только по бренду

Аналог чарта 2, но **без** `cluster_keywords`/`target_urls` (никакого `JOIN` на TopVisor-
структуру вообще) — бренд-трафик не привязан к конкретному кластеру/странице и не должен
теряться на страницах, которые TopVisor не отслеживает. Источник — `gsc.search_console`
напрямую + `EXISTS` на `common.brand_keywords`. Параметры: `event_date_from`/`event_date_to`,
`position_filter`/`position_custom_min`/`position_custom_max` (та же логика, что в чарте 2).
`project_name`/`cluster_topvisor_name`/`mode`/`brand_filter` тут не нужны — чарт по
определению весь про бренд.

## Датасет-чарт: Лонг-тейл — KPI и аномалии (v_gsc_longtail_requests)

Источник — `analytics.v_gsc_longtail_requests` (одна строка = request × url, уже с current/prev
и готовыми дельтами, брендовые запросы исключены). Что такое "лонг-тейл" и почему порог
просадки не в SQL — см. комментарий над вью в [schema.sql](schema.sql).

⚠️ **`current`/`prev` — 60/60 дней скользящих, `prev` уходит на 61-120 дней назад.**
Ежедневный сбор GSC был нестабилен с октября 2025 по конец апреля 2026 (см. "Источник
данных" выше) — если сегодняшняя дата такая, что 61-120 дней назад попадает в этот
интервал, `prev`-показатели будут занижены не из-за реальной просадки, а из-за дыр
в сборе. Если в списке аномалий внезапно резко выросло число строк сразу по многим
непохожим друг на друга запросам одновременно — в первую очередь проверь это, не
качество контента/выдачи.

⚠️ **`is_long_tail` временно определяется только через `word_count >= 3`**, условие
по объёму показов убрано (было: топ-10% по проекту через `PERCENTILE_CONT` — см. историю
изменений `schema.sql`). Если список аномалий станет слишком шумным из-за запросов
с единичными показами (маленький знаменатель CTR — один клик туда-сюда даёт "просадку"
на пустом месте), объёмное условие возвращается, окно 60/60 менять для этого не нужно.

⚠️ Один и тот же `request` может встречаться несколько раз с разными `url`, если он
ранжируется сразу по нескольким страницам — это ожидаемо, не дубли. В таблице аномалий
имеет смысл держать `url` рядом с `request`, иначе непонятно, к какой странице относится
просадка.

Обычный Датасет (не QL) — вся фильтрация делается стандартными Filters/Selectors по полям
вью, никакой агрегации DataLens считать не должен (числа уже готовые, гранулярность —
request, дублировать `SUM`/`AVG` поверх них нельзя).

**Обязательный базовый фильтр на дашборде:** `is_long_tail = TRUE` — без него в датасет
попадают все нелонг-тейл запросы тоже (вью отдаёт их для справки/сравнения, не выкидывает).

**Параметры-Selector'ы для поиска аномалий** (задаются на дашборде, не в SQL):
- `ctr_drop_threshold_pct` (Float, дефолт например `-30`) — фильтр `[dyn_ctr_pct] <= {{ctr_drop_threshold_pct}}`.
- `clicks_drop_threshold_pct` (Float, дефолт `-30`) — фильтр `[dyn_clicks_pct] <= {{clicks_drop_threshold_pct}}`
  (можно требовать оба условия сразу или любое одно — по вкусу, `AND`/`OR` между полями решается
  формулой-условием на дашборде).
- `position_stability_range` (Float, дефолт `1.5`) — фильтр `[position_delta_abs] <= {{position_stability_range}}`,
  это и есть условие "позиции стабильные" (запрос остаётся в анomальном списке только если позиция
  не уехала больше чем на этот разброс между current/prev).

Комбинация всех трёх — собственно "аномалия": CTR и/или клики упали резче порога, а позиция
почти не изменилась (падение объясняется не тем, что страница просела в выдаче).

**Колонки датасета:** `request`, `url`, `project_name`, `cluster_topvisor_name`, `site`, `word_count`,
`clicks_current`/`clicks_prev`/`dyn_clicks_pct`, `impressions_current`/`impressions_prev`/
`dyn_impressions_pct`, `ctr_current`/`ctr_prev`/`dyn_ctr_pct`, `position_current`/`position_prev`/
`position_delta_abs`.

Сортировка по умолчанию для таблицы аномалий — `dyn_ctr_pct ASC` (сперва самые сильные
просадки CTR).

⚠️ `dyn_clicks_pct`/`dyn_ctr_pct`/`dyn_impressions_pct` — `NULL`, если `*_prev = 0` (новый запрос,
не было показов в предыдущем периоде) — такие строки не аномалия, а новый лонг-тейл-запрос;
если нужно их скрыть явно, добавь `[clicks_prev] > 0` (или аналогично по `impressions_prev`)
в фильтр дашборда.

## QL-чарт: Web Vitals (график по метрике + кластерный фильтр)

Источник — `analytics.v_ga4_web_vitals_daily` (не `ga4.web_vitals` напрямую — вью уже
резолвит `url`/`project_name`/`cluster_topvisor_name` через TopVisor). Одна точка на графике —
день × метрика; несколько метрик разводятся легендой/цветом по `metric_name`.

Параметры QL: `event_date_from`, `event_date_to` (общие фильтры даты дашборда, как и в GSC-
чартах), `cluster_topvisor_name` (текст, пусто = без фильтра), `project_name` (текст, пусто =
без фильтра), `url` (текст, пусто = без фильтра — точное совпадение с `common.site_map.url`,
т.е. полная ссылка вида `https://ddos-guard.ru/blog/...`, без query/anchor/trailing slash —
как её хранит `common.site_map`).

```sql
SELECT
    v.event_date,
    v.metric_name,
    SUM(v.metric_value * v.event_count) / NULLIF(SUM(v.event_count), 0) AS avg_value,
    SUM(v.event_count) AS events,
    analytics.web_vitals_rating(
        v.metric_name,
        SUM(v.metric_value * v.event_count) / NULLIF(SUM(v.event_count), 0)
    ) AS rating
FROM analytics.v_ga4_web_vitals_daily v
WHERE
    v.event_date >= {{event_date_from}}::date
    AND v.event_date <= {{event_date_to}}::date
    AND ({{cluster_topvisor_name}} = '' OR v.cluster_topvisor_name = {{cluster_topvisor_name}})
    AND ({{project_name}} = '' OR v.project_name = {{project_name}})
    AND ({{url}} = '' OR v.url = {{url}})
GROUP BY v.event_date, v.metric_name
ORDER BY v.event_date
```

`avg_value` взвешен по `event_count` (`SUM(value*count)/SUM(count)`, не `AVG(value)`) — та же
причина, что и для CTR в GSC-чартах: без веса дни с 1 визитом и дни с 500 визитами учитывались
бы одинаково, искажая тренд.

### Индикатор порогов (green/yellow/red по официальным данным Google)

`rating` считается функцией `analytics.web_vitals_rating(metric_name, value)` — 3 официальных
уровня Google (`good`/`needs_improvement`/`poor`), пороги захардкожены в самой функции ([schema.sql](schema.sql)):

| Метрика | good (зелёный) | needs_improvement (жёлтый) | poor (красный) |
|---|---|---|---|
| LCP  | ≤ 2500 мс | 2500–4000 мс | > 4000 мс |
| INP  | ≤ 200 мс  | 200–500 мс   | > 500 мс  |
| CLS  | ≤ 0.1     | 0.1–0.25     | > 0.25    |
| FCP  | ≤ 1800 мс | 1800–3000 мс | > 3000 мс |
| TTFB | ≤ 800 мс  | 800–1800 мс  | > 1800 мс |

⚠️ Пороги Google официально рассчитаны на 75-й перцентиль реальных измерений (CrUX), а не на
среднее — у нас в `ga4.web_vitals` хранится только среднее (`metric_value`), без распределения
по перцентилям (`metric_id` сознательно не собирается — см. описание `ga4.web_vitals` выше),
так что `rating` тут приближение "по среднему", не полноценная методология CrUX.

**Важно про гранулярность:** `rating` нужно считать **после** агрегации (`SUM(value*count)/SUM(count)`
в самом чарте, как в примере выше), а не брать `rating` построчно из `v_ga4_web_vitals_daily` —
там он посчитан для гранулярности день×страница и не подходит, если чарт агрегирует за более
длинный период или сразу по нескольким страницам (нельзя усреднить/проголосовать по категориям
`good`/`poor`, это даст неверный результат).

**В DataLens:** привяжи «Раскраску» (Colors) виджета к полю `rating`, вручную задай палитру —
`good` → зелёный, `needs_improvement` → жёлтый, `poor` → красный (кастомная палитра значений,
не автоматическая градиентная). Для KPI-плиток (Indicator) — то же самое через условное
форматирование по значению `rating`.

Если нужен фильтр по кластеру именно как **выпадающий список** (Selector), а не свободный
текст — источник для списка значений: `SELECT DISTINCT cluster_topvisor_name FROM
analytics.v_ga4_web_vitals_daily WHERE cluster_topvisor_name IS NOT NULL ORDER BY 1` (аналогично
для `project_name`/`url`).

⚠️ Строки, для которых TopVisor не отслеживает URL (страница вне кластерной структуры), будут
иметь `cluster_topvisor_name`/`project_name` = `NULL` и не пройдут фильтр по кластеру/проекту
(это ожидаемо — сравнение `= {{cluster_topvisor_name}}` с `NULL` всегда `NULL`/false). Если
нужно ещё и "все данные без привязки к кластеру" — добавь отдельную ветку `OR v.cluster_topvisor_name IS NULL`
под явный параметр (например, `show_uncategorized`), как это сделано с `project_name`/
`cluster_topvisor_name` через `IS NOT DISTINCT FROM` в `v_gsc_requests_kpi`.

## Датасет-чарт: KPI-блоки (v_gsc_requests_kpi / v_gsc_requests_kpi_brand)

Обычный Датасет (не QL) поверх вью. RichText-поля `top3_block`/`top5_block`/`top10_block`/
`summary_block` (плюс объединяющее поле = сумма всех четырёх через `+`) читают уже готовые
числа из вью, никакой агрегации в DataLens не считают — только `MAX(IF [bucket]='top3' THEN
[requests_current] END)` (обязательная обёртка в агрегатную функцию для RichText-поля) и
раскраска/стрелки ▲▼.

**Важно про `NULL`:** DataLens проверяет каждое вхождение `MAX(IF ... END)` независимо — внешний
`IS NULL`-чек не защищает повторное использование того же выражения в `>= 0` или `ABS(...)`.
Такие места оборачивай в `IFNULL(MAX(IF ...), 0)`, иначе `ERR.DS_API.FORMULA.TRANSLATION:
Invalid comparison with NULL`.

Для `v_gsc_requests_kpi` фильтрация по `mode` (`all`/`keywords_only`) делается **Селектором на
дашборде**, привязанным к полю `mode` (не в формулах — формулы используют только `[bucket]`).
Для `v_gsc_requests_kpi_brand` фильтр — только по `site` (RU/EN), полей `project_name`/
`cluster_topvisor_name`/`mode` там нет вообще (сознательно, чтобы не терять брендовый трафик
на страницах, не отслеживаемых в TopVisor).

### Известные грабли (на будущее)

- **`CREATE OR REPLACE VIEW`** в Postgres не даёт убрать/переставить колонки, **ни поменять тип
  существующей колонки** — только дописать новые в конец. Если меняешь состав/порядок полей ИЛИ
  тип (как 2026-09-28: `project_name` был `varchar(100)` из `common.dim_projects_engines`, стал
  `text` из `topvisor.dim_projects.name`) — `DROP VIEW ... CASCADE` + `CREATE VIEW` заново.
  ⚠️ Если ошибку `cannot change data type of view column` не заметить в выводе `psql -f` (он
  продолжает выполнять файл дальше и не падает с ненулевым кодом!) — все зависимые `CREATE OR
  REPLACE VIEW` ниже по файлу молча пересоберутся на **старой** версии базовой вью, а не на
  новой. Всегда смотри вывод `psql -f schema.sql` целиком на `ERROR:`, не только на код возврата.
  Сейчас `v_gsc_requests_daily` пересоздаётся через явный `DROP VIEW IF EXISTS ... CASCADE` перед
  `CREATE VIEW` в самом файле — зависимые вью ниже по файлу это переживают, порядок в файле уже
  учитывает их пересоздание.
- **`is_cluster_keyword` как `BOOL_OR` поверх уже агрегированного bucket** — не работает
  (почти всегда `TRUE`, т.к. в топ-3/5/10 обычно попадает хотя бы один трекаемый запрос).
  Правильно — разводить `mode` как отдельное измерение **до** агрегации (см. `buckets` CTE
  в `v_gsc_requests_kpi`), а не постфактум флагом.
- Джойн `totals`/`pivoted` по `project_name`/`cluster_topvisor_name` — через
  `IS NOT DISTINCT FROM`, не `=`, потому что эти поля бывают `NULL` (страница вне TopVisor-
  структуры), а обычный `=` с `NULL` всегда даёт `NULL`.
- **`INNER JOIN` на справочник с дублями молча размножает и искажает данные.** Так было с
  `common.products`: дубли по `url_id` заставляли `JOIN` возвращать по несколько строк на
  один факт из `gsc.search_console`, из-за чего `AVG(position)` съезжал и запросы попадали не
  в тот bucket (top5 вместо top3 и т.п.). Если после смены источника числа "поплыли" без
  видимой причины — в первую очередь проверяй `COUNT(*)` до и после джойна на подозрительный
  справочник, а не гадай на самой агрегации.
- **CTR обязательно взвешенный** (`SUM(clicks) / SUM(impressions)`), не `AVG(ctr)` по строкам/
  запросам. `AVG` даёт "средний CTR отдельного запроса" — метрику, где мелкий запрос с 1
  показом и 1 кликом (100% CTR) весит наравне с запросом с 5000 показов, и итог может быть как
  сильно завышен, так и занижен относительно реального `clicks/impressions`. Сам GSC в
  агрегированных отчётах считает именно `SUM/SUM`. Применено во всех местах, где CTR считается
  не по одной строке: `v_gsc_requests_agg.ctr`, `v_gsc_requests_kpi(_brand).ctr_avg`.
- **Прежде чем `DROP TABLE ... CASCADE`, проверяй ВСЕ зависимые объекты**, не только те, что
  сам трогал в текущей задаче — `common.products` тянула за собой `v_gsc_monthly`/
  `v_gsc_yearly`, о которых в моменте забыли, они оказались живыми и использовались в другой
  таблице DataLens. `SELECT * FROM pg_depend`/информационная схема или хотя бы явный вопрос
  "точно нигде не используется?" — до дропа, не после.
- **`target`/URL ≠ "запрос отслеживается в TopVisor".** `topvisor.dim_keywords.target` — это
  целевая страница для проверки релевантности (на что должен ранжироваться запрос), отдельное
  понятие от "заведён ли запрос как ключевая фраза вообще". До 2026-09-28 `v_gsc_requests_daily`
  матчила `project_name`/`cluster_topvisor_name`/`is_cluster_keyword` через `target` (JOIN по
  URL) — любая группа, где `target` не проставлен ни у одной фразы (например `dCAPTCHA` на
  момент находки — 0 из 6/19 фраз с `target`), молча показывала пустоту по всем метрикам, хотя
  реальные клики/показы в `gsc.search_console` были. Первая правка 2026-09-28 перевела
  `project_name`/`cluster_topvisor_name` полностью на матчинг **по тексту** (`k.name = sc.request`),
  но это тоже оказалось неполным — см. следующий пункт.
- **Атрибуция чисто по тексту ломает страницы с общими фразами.** После первой правки (пункт
  выше) `ddos-guard.ru` (главная) стала терять большую часть своего трафика (`1292 → 94` кликов
  за тестовый период) — оказалось, фраза `"anti ddos"` заведена как ключевая в **другом**
  проекте (`ddos-guard.net`, англ. "Homepage"), а реально её ищут и находят и русскую главную
  тоже. Текстовый матчинг глобально хватал совпадение и перетягивал трафик страницы в чужой
  проект. Финальная версия (`v_gsc_requests_daily`, `COALESCE(ucm.*, kcm.*)`) ставит **target-URL
  страницы в приоритет** (`v_topvisor_group_target_urls`, однозначная физическая привязка),
  текст (`v_topvisor_keyword_cluster_map`) — только фолбэк для страниц без известного target.
  Обратный порядок COALESCE (текст первым) — гарантированный баг, если у вас в проекте есть
  похожие/общие фразы, отслеживаемые в разных проектах. `is_cluster_keyword` при этом остаётся
  строго текстовым — это другое понятие ("заведена ли именно эта фраза"), намеренно не участвует
  в фолбэке атрибуции страницы.
- **`project_name` нельзя определить по домену/URL** — в TopVisor у `ddos-guard.ru`, "Блог
  DDoS-Guard" и "Термины DDoS-Guard" **один и тот же** корневой `url` (все три — разделы одного
  физического сайта, разные объекты отслеживания в TopVisor, не разные домены/пути). Единственный
  надёжный способ узнать проект для произвольного запроса — через `topvisor.dim_keywords.project_id`
  (по тексту фразы), не через `common.site_map.url`.
- **`DISTINCT ON (k.name)` в `keyword_cluster_map`** — подстраховка на случай, если один и тот
  же текст фразы заведён в нескольких группах/проектах разом (берёт меньший `tp.id`). На
  2026-09-28 таких коллизий по факту не найдено, но если после добавления новых ключевых фраз
  какой-то запрос вдруг "перескочит" из ожидаемой группы в другую — проверяй именно это первым
  делом (`SELECT k.name, g.name, tp.name, tp.id FROM topvisor.dim_keywords k JOIN ... WHERE
  k.name = '<запрос>' ORDER BY tp.id`). Меньше критично после того, как URL/target стал
  приоритетнее текста (см. предыдущий пункт) — коллизия по тексту теперь влияет только на
  страницы без известного target.
- **После `DROP VIEW ... CASCADE` датасеты DataLens на этой вью и её потомках нужно вручную
  обновлять** ("Обновить поля" в редакторе датасета), даже если структура колонок не менялась.
  2026-09-28 ловили дважды на разных датасетах поверх `v_gsc_requests_kpi`: один раз поле
  `product_name` (переименованное в `project_name` ещё раньше) продолжало жить в датасете и
  ломало запрос ошибкой `column t1.product_name does not exist`; второй раз похожая история была
  с полем `group_name` на другом датасете (`topvisor_group_kpi_monthly`), которое просто
  отсутствовало в списке полей, пока не обновили источник. Postgres пересоздаёт вью с новым
  внутренним OID даже при том же имени и структуре — DataLens это не подхватывает сам.
