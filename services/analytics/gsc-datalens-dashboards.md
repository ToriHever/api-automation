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

Актуальный состав вкладок дашборда «Маркетинг DDG» (живой API, 2026-12-22; вкладки «Блог» и «База знаний» перепроверены 2026-12-23):

| Вкладка (`tabId`) | Виджетов чартов / уникальных `chartId` | Статус / комментарий |
|---|---|---|
| Детальная статистика кластеров (`PW`) | 45 / 44 | Большой набор QL и Wizard-чартов (TopVisor, GSC, SERP, WordStat, WebVitals, KPI-блоки, лонг-тейлы). Сводная WebVitals `4zet2mjuocsan` вставлена **дважды** одним и тем же чартом (`lgb` «Сводная» и `Yxx` «WebVitals — Сводная таблица»). 25 локальных селекторов. В этом файле расписаны только GSC-чарты из спецификации ниже. |
| Семантическое ядро (`j8x`) | 17 / 17 (16 живых + 1 мёртвая ссылка) | 15 локальных селекторов. Ссылка `chartId = lbgo4jpni7a25` (виджет `Nn2` «Тренд запросов») ведёт на **удалённый чарт** (`getWizardChart` → 404 `NOT_EXIST_ENTRY`) — сломанный виджет; пока оставлен на дашборде (при очистке 2026-12-23 не удалялся по выбору владельца). Остальные чарты вкладки (WordStat/dynamics, доли хабов/кластеров/интентов и т.д.) спецификацией этого файла не покрываются. |
| Блог (`ARA`) | 11 / 11 (на 9 виджетах; у `wBo` три вкладки-чарта) | Пересобрана и сверена по живому API 2026-12-23: плюс 1 RichText-блок (`VKr`) и группа из 3 параметрических селекторов (`Qal`): `date_from` (дефолт `__relative_-3M`, 5 чартов игнорируют), `date_to` (`__relative_-0d`), `site` (`['ru']`). Полная спецификация ниже. |
| База знаний (`gw2`) | 11 / 11 (на 9 виджетах; у `k705` три вкладки-чарта) | Собрана 2026-12-23 по образцу и раскладке вкладки «Блог» (опечатка «Зананий» исправлена на «База знаний»). Плюс RichText (`k361`) и 3 селектора (`date_from`, `date_to`, `site` — без `ignore`, работают на все чарты вкладки). Полная спецификация ниже. |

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
- объявлен в датасете, но **не вызван в SQL** → селектор сайта молча игнорируется (так на вкладке
  «Блог» в датасете матрицы `l310o8ld31663` и в датасете ПС `k3zo0qpaxbek2`, где `site` вообще RU-only);
- селектор может быть **явно отключён от чарта связью `kind: "ignore"`** в `tab.connections` дашборда
  (на вкладке «Блог» так отключён `date_from` у 5 чартов — см. матрицу связей в разделе «Вкладка «Блог»»)
  либо перекрыт локальным значением `params` на вкладке виджета (как `date_from: ["01.01.2026"]` у `yBl`).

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

Сверено по живому DataLens API и боевой БД **2026-12-23**. В этот день вкладка пересобрана:
4 отдельные QL-плитки KPI (`7pn35clwgdoqp`, `i0yei12pss480`, `ucaqxs9mwjeoc`, `i0yenabzudik0`)
и старая QL-таблица страниц `m42lnpsvg75w4` **удалены из воркбука** (не просто сняты с вкладки).
Вместо них добавлены маркированный KPI-блок, разбивка трафика по поисковым системам и два чарта
переходов из блога на основные страницы.

**Состав вкладки сейчас:** 9 виджетов с **11 уникальными чартами** (у виджета `wBo` три вкладки с
разными чартами) + **1 текстовый блок RichText** (`VKr`) + **1 группа из 3 селекторов** (`Qal`).
Всего 11 объектов в `tabs[].items` вкладки `ARA`.

Классификация разделов и общие источники:

- В GSC-чартах раздел блога отбирается **на уровне SQL**: `sm.section = 'blog'` через JOIN
  `gsc.search_console.target_url = common.site_map.id` (колонка `section` — миграция
  `services/gsc/migrations/2026-12-18_site_map_section.sql`, значения `blog` / `kb` / `other`).
- В трафиковых чартах блог отбирается либо `common.url_section(l.page) = 'blog'`, либо колонкой
  `l.section = 'blog'` / `from_group = 'blog'` — функция `common.url_section(url)` и коллекторы
  используют одинаковые правила: `blog` = `/blog(/...)`; `kb` = `/tutorials`, `/terms`,
  `/technologies`, `/osi-model` (и вложенные); остальное = `other` (в трафике/переходах
  называется `main` — «Основные/Общие»). Для `traffic_organic_landing.page` берётся функция, а не
  JOIN на `site_map`: свежие страницы (дайджесты) могут быть в трафике, но ещё не попасть в
  `site_map` (~1% сессий).
- ⚠️ **Трафик и переходы — только RU-домен (`ddos-guard.ru`), только полные месяцы.** Ни
  `traffic_organic_landing`, ни `traffic_organic_ps_monthly`, ни `section_transitions_monthly`
  не содержат `ddos-guard.net` и текущего (незавершённого) месяца. На 2026-12-23 все три таблицы
  загружены с **2024-10 по 2026-11 включительно** (декабрь 2026 в трафике ещё отсутствует, а в GSC
  он уже есть). Поэтому `site = 'en'` никогда не даёт английского трафика, а при выборе периода,
  захватывающего декабрь, GSC-карточки считаются до выбранной даты, а графики/сессии трафика —
  только по ноябрь (или последний загруженный полный месяц).
- Обновление таблиц: `scripts/traffic-organic-ps.js` и `scripts/section-transitions.js` стоят в
  crontab на VDS (`30 5 3 * *` и `40 5 3 * *`, 3-го числа каждого месяца, пересборка всех полных
  месяцев с `2024-10`). `scripts/traffic-organic-landing.js` в crontab VDS сейчас **не стоит** —
  таблица `traffic_organic_landing` обновляется отдельными запусками (идемпотентно по полным месяцам).

Схема расположения виджетов на вкладке (`layout` дашборда) и их идентификаторы:

| Зона на вкладке | Виджет / вкладка внутри него (`tabId` для связей) | `chartId` | Название на вкладке / чарта | Тип и источник |
|---|---|---|---|---|
| Верх слева (`2qJ`) | `2qJ` / `rDG` | `ra5rppy7jyu29` | «KPI GSC (Клики, Показы, Позиция) — Индикатор» | Wizard-разметка `metric` (markup), датасет `5oj4dt8fgbumn` |
| Слева под KPI (`N60`) | `N60` / `mlz` | `i0yy0mza8e5k0` | «Тепловая матрица пересечений (обзор) — Сводная таблица» | Wizard сводная `pivotTable`, датасет `l310o8ld31663` |
| Верх справа, группа из 3 вкладок (`wBo`) | `wBo` / `yBl` (вкладка по умолчанию) | `ygexlvzybtx4g` | «Трафик в Блог» | QL линейный `d3_ql_node`, SQL на `reports.traffic_organic_landing` |
| Там же, вкладка 2 | `wBo` / `bN7` | `sb7xjmo1j718a` | «ПС — GA» | Wizard линейный `line`, датасет `k3zo0qpaxbek2` + фильтр `source = ga4` |
| Там же, вкладка 3 | `wBo` / `3yR` | `1kg6uhyx7ffmj` | «ПС — Метрика» | Wizard линейный `line`, датасет `k3zo0qpaxbek2` + фильтр `source = metrika` |
| Средний ряд слева (`kyg`) | `kyg` / `8N8` | `2lhn1g4xniugk` | «Переходы Блог — Общие — Линейная диаграмма» | Wizard линейный `line`, датасет `2lhnlxb52iv0k` |
| Под графиком переходов (`K5R`) | `K5R` / `9vk` | `yhdk2wjpp7h0g` | «Переходы из Блога в Общие» | Wizard таблица-дерево `flatTable`, датасет `2lhnlxb52iv0k` |
| Средний ряд справа, крупная таблица (`nQb`) | `nQb` / `RQK` | `extwlhn2z8ngw` | «Таблица — Блог (KPI & Trafic) — GA и Метрика» (внутренний title чарта — «Новый чарт», скрыт) | Wizard сводная `pivotTable` с markup-мерами, датасет `n614brh0ueua5` |
| Нижний блок слева (`N63`) + текст рядом | `N63` / `mlD` | `sb01nz97m0tga` | «Карта нестабильности запросов» | Wizard точечная `scatter`, датасет `p8xxn9tr8xau7` |
| Справа от карты (`VKr`) | `VKr` | — (RichText, `type: text`) | «Как читать «Карта нестабильности запросов»» | Текст с markdown-таблицей зон приоритетов (текст ниже) |
| Самый низ, левая колонка (`p6v`) | `p6v` / `53p` | `q879kiy4kdfk8` | «Запросы-канибалы(детальный)» | Wizard таблица-дерево `flatTable`, датасет `ewuukrarf0jcw` |
| Самый низ, правая колонка (`Ga0`) | `Ga0` / `vBo` | `k3t3218xfff02` | на дашборде виджет пока подписан «Приоритеты к оптимизации запросов (канибалов)», сам чарт переименован в «Таблица — Приоритеты к оптимизации запросов (нестабильные позиции)» | Wizard таблица `flatTable`, датасет `p8xxn9tr8xau7` |

### Общие селекторы и реальная матрица связей

Селекторы в группе `Qal` закреплены в шапке вкладки (`__fixHead`), параметрические
(`sourceType: manual`), локальных селекторов у чартов нет:

- `date_from` (элемент `yBW`, Date, дефолт `__relative_-3M` — 3 месяца назад);
- `date_to` (элемент `wBp`, Date, дефолт `__relative_-0d` — сегодня; сутки GSC за текущий день неполные);
- `site` (элемент `0lP`, строка, дефолт `["ru"]`, допустимые значения `ru` / `en` / `all`).

Внутренние дефолты параметров в датасетах/чартах используются только там, куда селектор **не
приходит** (из-за `ignore` в `tab.connections`). У датасетов дефолты `date_from`/`date_to` —
фиксированные даты (не относительные), поэтому для отсечённых от `date_from` чартов окно не плавает
от даты просмотра, а всегда начинается с фиксированного числа (в основном `2026-01-01`).

| Чарт (вкладка `tabId`) | Реагирует на `date_from`? | Какое окно используется фактически | Реагирует на `date_to`? | Работает ли `site` в SQL? |
|---|---|---|---|---|
| KPI GSC (`rDG`, `ra5rppy7jyu29`) | Да (дефолт селектора `-3M`) | `date_from`…`date_to` точно по дням | Да | **Да** (`ru`/`en`/`all`) |
| Матрица пересечений (`mlz`, `i0yy0mza8e5k0`) | Да | `date_from`…`date_to` точно по дням | Да | **Нет** (`site` в датасете объявлен, но не вызван в SQL — считаются оба домена) |
| Трафик в Блог (`yBl`, `ygexlvzybtx4g`) | **Нет** (`ignore` от `yBW` + локальный `params.date_from = ["01.01.2026"]` на вкладке виджета) | С `2026-01-01` по `date_to`, округление до границ месяцев | Да | **Нет** (`site` объявлен в QL-чарте, но в SQL не используется; данные RU-only) |
| ПС — GA (`bN7`) и ПС — Метрика (`3yR`) | **Нет** (`ignore` от `yBW`) | С дефолта датасета `2026-01-01` по `date_to`, по месяцам | Да | **Нет** (`site` в SQL не используется; таблица RU-only) |
| Переходы — линейный график (`8N8`, `2lhn1g4xniugk`) | **Нет** (`ignore` от `yBW`) | С дефолта датасета `2026-01-01` по `date_to`, округление до начала месяцев | Да | **Нет** (параметр `site` в датасете даже не объявлен; RU-only) |
| Переходы — таблица (`9vk`, `yhdk2wjpp7h0g`) | Да | `date_trunc('month', date_from)`…`date_trunc('month', date_to)` (полные календарные месяцы окна) | Да | **Нет** (параметр `site` в датасете не объявлен; RU-only) |
| Таблица страниц (`RQK`, `extwlhn2z8ngw`) | Да | GSC — точно `date_from`…`date_to`; трафик — месяцы от `date_trunc(month, date_from)` до `date_trunc(month, date_to)` | Да | **Да** для GSC-части (трафик при `en` будет 0 — RU-only) |
| Карта нестабильности (`mlD`, `sb01nz97m0tga`) | Да | `date_from`…`date_to` точно по дням | Да | **Да** |
| Приоритеты к оптимизации (`vBo`, `k3t3218xfff02`) | **Нет** (`ignore` от `yBW`) | С дефолта датасета `2026-01-01` по `date_to` (в декабре — почти весь год!) | Да | **Да** |
| Каннибалы (`53p`, `q879kiy4kdfk8`) | Да | `date_from`…`date_to` для GSC; трафик — по охваченным месяцам | Да | **Да** (отбор страниц и пересечений уже в рамках выбранного `site`) |

В связях вкладки (`tab.connections`) записи `kind: "ignore"` с `yBW` стоят ровно для пар
`yBW ↔ yBl`, `yBW ↔ bN7`, `yBW ↔ 3yR`, `yBW ↔ vBo`, `yBW ↔ 8N8` (для `yBl` — в обе стороны, для
остальных — в одну из сторон, но смысл `ignore` тот же: фильтр не передаётся). Для `wBp` (`date_to`)
и `0lP` (`site`) записей `ignore` нет — параметры передаются всем чартам, а срабатывают они там,
где параметр объявлен и реально вызван в SQL (кроме передачи в `params` чарта).

⚠️ Практические следствия из этой таблицы:
1. **Карта нестабильности и таблица приоритетов под ней сейчас считаются за разные периоды**:
   карта — за 3 месяца от селектора, таблица — с `2026-01-01`. При этом визуально стоят рядом как
   пара «общая картина → детальный список».
2. **Линейный график переходов и таблица переходов тоже смотрят на разные окна**: график с января
   2026 (независимо от селектора начала), таблица — за последние 3 месяца по селектору.
3. `engine` в QL-чарте «Трафик в Блог» (`ygexlvzybtx4g`) с 23.12.2026 **объявлен** в параметрах
   чарта (дефолт `"all"`), но селектора `engine` на вкладке нет — фильтр поисковика там всегда `'all'`.

Правило кавычек: в **QL-чарте** (`ygexlvzybtx4g`) параметры подставляются строковыми литералами —
`{{date_from}}::date`, `{{site}}` без кавычек. В **SQL-источнике датасета** (`PG_SUBSELECT`) —
текстовая подстановка, поэтому `'{{date_from}}'::date` и `'{{site}}'` в кавычках, и у каждого
параметра датасета должен быть дефолт.

---

### 1. KPI поиска по блогу: Клики, Показы, CTR, Ср. позиция (`2qJ`, чарт `ra5rppy7jyu29`)

**Описание (что видим и зачем).**
Одним блоком видим сумму кликов, сумму показов, CTR и среднюю позицию **только страниц блога** за
выбранный период, плюс динамику каждого из четырёх показателей к предыдущему такому же по длине
периоду. Это не весь сайт и не все разделы: в SQL жёстко стоит отбор `sm.section = 'blog'` по
справочнику страниц `common.site_map`, данные — из Google Search Console (`gsc.search_console`).
Здесь именно поисковые показы, клики и позиции из GSC (не сессии аналитики). По этим четырём цифрам
и стрелкам кратко оцениваем динамику и эффективность поиска по блогу: растёт ли охват (показы),
растёт ли отклик (клики и CTR) и как движется средняя позиция.

Как выглядит: это один чарт **«Индикатор» с разметкой (`markup_wizard_node`, тип `metric`,
`isMarkup: true`)**, а не 4 отдельных виджета. Поле разметки «KPI блога» рисует сетку 2×2:
- первая строка: «Клики» (крупная синяя цифра + стрелка динамики) и «Показы» (фиолетовая цифра + стрелка);
- вторая строка: «CTR» в процентах с 2 знаками (бирюзовый цвет, `ctr` в SQL умножается на `100` и
  округляется до 2 знаков) и «Ср. позиция» (оранжевая, 1 знак после запятой).
Динамика: если `%` изменения `>= 0` — зелёный `▲N%` (`#54A520`), если `< 0` — красный `▼|N|%`
(`#E06666`); если значения текущего периода нет или прошлый период пуст (`prev = 0`) — серая подпись
`н/д`.

**Нюансы:**
- **Предыдущий период — той же длины в днях и вплотную до `date_from`**: `prev_from = date_from -
  (date_to - date_from + 1)`, `prev_to = date_from - 1`. Это не «тот же календарный месяц месяц
  назад» и не скользящие 30 дней, а равная по числу дней предшествующая полоса. Если `date_to` =
  сегодня, текущие сутки в GSC неполные — при сравнении с полными днями предыдущего окна возможно
  небольшое занижение.
- **CTR в динамике — относительное изменение в %, а не в процентных пунктах**: `ctr_dyn_pct =
  (ctr_cur - ctr_prev) * 100 / ctr_prev`. Рост CTR с 2% до 3% даст `▲50%`, а не `+1 п.п.`.
- **Стрелка у средней позиции специально перевёрнута**: в SQL `position_dyn_pct = (pos_prev -
  pos_cur) * 100 / pos_prev` — разница считается как «прошлая минус текущая», а знаменатель прежняя
  позиция. Поэтому когда позиция улучшается (число уменьшается, например с 12 до 9), получается
  положительный процент и зелёный `▲`; когда позиция просела (число выросло) — красный `▼`. Это
  сделано намеренно, чтобы «зелёное = хорошо» работало одинаково для всех 4 плиток.
- CTR и позиция считаются **взвешенно** по показам (`SUM(clicks)/SUM(impressions)` и
  `SUM(position*impressions)/SUM(impressions)`), а не средним по дням или страницам — корректно.
- `site` работает: `ru` (по умолчанию), `en` (URL с `ddos-guard.net`), `all` (оба домена вместе).
- Виджетные `description`/`hint` выключены (`enableDescription: false`, `enableHint: false`).

**Технически:** датасет **`5oj4dt8fgbumn`** («KPI GSC (Клики, Показы, Позиция)», источник
`PG_SUBSELECT`, одна строка на выходе). Параметры датасета: `date_from` (дефолт `2026-12-01`),
`date_to` (`2026-12-23`), `site` (`"ru"`) — все используются в SQL и приходят от селекторов. В чарте
фильтров нет, в слоте `measures` — одно поле разметки `KPI блога` (`guid c8550f80…`, агрегация
внутри формулы `MAX(...)` по полям единственной строки датасета).

SQL датасета (проверен по API 2026-12-23, совпадает):

```sql
WITH bounds AS (
    SELECT
        '{{date_from}}'::date AS cur_from,
        '{{date_to}}'::date   AS cur_to,
        ('{{date_from}}'::date - ('{{date_to}}'::date - '{{date_from}}'::date + 1)) AS prev_from,
        ('{{date_from}}'::date - 1) AS prev_to
),
scoped AS (
    SELECT
        CASE WHEN sc.event_date BETWEEN b.cur_from AND b.cur_to THEN 'cur' ELSE 'prev' END AS period,
        sc.clicks, sc.impressions, sc.position
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN bounds b
    WHERE sc.event_date BETWEEN b.prev_from AND b.cur_to
      AND sm.section = 'blog'
      AND ('{{site}}' = 'all'
           OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
),
agg AS (
    SELECT period,
           SUM(clicks) AS clicks,
           SUM(impressions) AS impressions,
           SUM(clicks)::float / NULLIF(SUM(impressions), 0) * 100 AS ctr_pct,
           SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS pos
    FROM scoped
    GROUP BY period
),
pivoted AS (
    SELECT
        MAX(clicks)      FILTER (WHERE period = 'cur')  AS clicks_cur,
        MAX(clicks)      FILTER (WHERE period = 'prev') AS clicks_prev,
        MAX(impressions) FILTER (WHERE period = 'cur')  AS impr_cur,
        MAX(impressions) FILTER (WHERE period = 'prev') AS impr_prev,
        MAX(ctr_pct)     FILTER (WHERE period = 'cur')  AS ctr_cur,
        MAX(ctr_pct)     FILTER (WHERE period = 'prev') AS ctr_prev,
        MAX(pos)         FILTER (WHERE period = 'cur')  AS pos_cur,
        MAX(pos)         FILTER (WHERE period = 'prev') AS pos_prev
    FROM agg
)
SELECT
    clicks_cur::int AS clicks,
    CASE WHEN clicks_prev > 0
         THEN round(((clicks_cur - clicks_prev) * 100.0 / clicks_prev)::numeric, 1) END AS clicks_dyn_pct,
    impr_cur::int AS impressions,
    CASE WHEN impr_prev > 0
         THEN round(((impr_cur - impr_prev) * 100.0 / impr_prev)::numeric, 1) END AS impressions_dyn_pct,
    round(ctr_cur::numeric, 2) AS ctr,
    CASE WHEN ctr_prev > 0
         THEN round(((ctr_cur - ctr_prev) * 100.0 / ctr_prev)::numeric, 1) END AS ctr_dyn_pct,
    round(pos_cur::numeric, 1) AS avg_position,
    CASE WHEN pos_prev > 0
         THEN round(((pos_prev - pos_cur) * 100.0 / pos_prev)::numeric, 1) END AS position_dyn_pct
FROM pivoted
```

Логика формулы разметки `KPI блога`: для каждого из 4 значений берётся `MAX([поле])`, ниже/рядом
через `BR()` и `IF ... IS NULL` выводится либо `н/д`, либо сравнение `MAX([*_dyn_pct])` с `0` через
`IFNULL(..., 0)` (обёртка `IFNULL` обязательна — без неё сравнение `NULL >= 0` падает в DataLens с
`Invalid comparison with NULL`).

---

### 2. Карта каннибализации разделов: тепловая матрица пересечений (`N60`, чарт `i0yy0mza8e5k0`)

**Описание (что видим и зачем).**
Краткая тепловая карта того, насколько сильно страницы разных групп сайта — **Блог**, **База знаний**
и **Основные** — ранжируются в поиске по одним и тем же запросам. Видим и объём семантики каждого
раздела, и сколько запросов общих сразу для двух разделов. Чем сильнее пересечения соседних групп,
тем заметнее каннибализация между разделами: по одному запросу поисковик показывает то страницу
блога, то БЗ, то коммерческую/основную страницу. Данные — только GSC (`gsc.search_console` + JOIN
`common.site_map` по `target_url`), за выбранные даты, без учёта порога показов (хватит и одного
показа запроса на странице раздела за период, чтобы запрос попал в множество раздела).

Как читать ячейки (`section_row` × `section_col`, мера `SUM(requests)`, синяя 2-точечная заливка
градиентом `auto`):
- **Диагональ** («Блог × Блог», «База знаний × База знаний», «Основные × Основные») — сколько всего
  уникальных запросов ранжируется по страницам этого раздела, *включая* запросы, которые одновременно
  ранжируются и в других разделах. Это ответ на «количество запросов на раздел».
- **Внедиагональные ячейки** («Блог × База знаний», «Блог × Основные», «База знаний × Основные» и их
  симметричные отражения) — сколько запросов встречается хотя бы на одной странице каждого из двух
  разделов. Матрица симметрична (`Блог × БЗ` = `БЗ × Блог`). В подписи под разделом «Основные» в SQL
  зашита метка `'Основные'` для `sm.section = 'other'`, в БЗ — `'База знаний'` для `'kb'`.

**Нюансы:**
- **Пересечения не складываются в части диагонали без двойного счёта**: запрос, который ранжируется
  сразу во всех трёх разделах, входит и в диагональ каждого раздела, и в три внедиагональные ячейки.
  SQL заранее собирает 9 строк-ячеек через `UNION ALL`, поэтому сводная таблица каждую ячейку
  считает отдельно и не дублирует строки внутри одной ячейки.
- **Порога показов здесь НЕТ** — в отличие от таблицы каннибалов ниже (где `impressions >= 100` на
  страницу). Матрица показывает общий охват пересечений по всем показам, включая единичные и шумовые
  показы на 50–100 месте. Поэтому цифры пересечений в матрице больше, чем число «каннибалов» в
  детальной таблице — это разные критерии, а не ошибка.
- **Селектор `site` на матрицу НЕ действует**: параметр `site` объявлен в датасете (`default "ru"`),
  но `{{site}}` не вызван в SQL. Поэтому при `site = ru` матрица всё равно считает запросы страниц
  `.ru` и `.net` вместе (JOIN идёт по `sm.id = sc.target_url`, а сам `sm.section` домен не различает).
  Если нужно фильтровать по домену — добавить в CTE `req_sections` условие
  `AND ('{{site}}' = 'all' OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')`.
- Запросы сравниваются строка в строку (`sc.request` как есть, без `LOWER()`/`TRIM()`): в GSC
  разный регистр — формально разные строки (на практике GSC почти всегда отдаёт нижний регистр).
- Статус текста на виджете: `description` сохранён (про диагональ и внедиагональные ячейки), но
  **`enableDescription: false`** — не виден; `hint` включён (`enableHint: true`), но содержит только
  первый абзац про диагональ.

**Технически:** датасет **`l310o8ld31663`** («Тепловая матрица пересечений (обзор)», `PG_SUBSELECT`).
Параметры: `date_from` (дефолт `2026-11-01`), `date_to` (`2026-12-18`), `site` (`"ru"`, не в SQL).
В чарте `pivotTable`: строки — `section_row`, столбцы — `section_col`, меры — `SUM(requests)` и
тот же `SUM(requests)` в `colors`. Фильтров чарта нет. По связям датасет использует только этот чарт.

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

---

### 3. Органический трафик в блог: GA4 vs Метрика и разбивка по поисковым системам (группа `wBo`)

Внутри одного виджета `wBo` три вкладки с разными чартами. Все три показывают **именно органические
сессии (визиты), которые начались на страницах блога** (`landing page` — страница входа в блог, а не
любой просмотр страниц блога внутри сессии). Это принципиально: здесь не клики GSC и не позиции, а
сессии аналитических счётчиков. Отбор блога сделан на уровне SQL (`common.url_section(l.page) = 'blog'`
или `l.section = 'blog'`).

#### 3а. Вкладка «Трафик в Блог» (`yBl`, QL-чарт `ygexlvzybtx4g`)

**Описание (что видим и зачем).**
Месячная динамика органического трафика в блог сразу по двум источникам данных — **GA4** и
**Яндекс.Метрике**: ось X — месяц, ось Y — сумма сессий за месяц, цвет (`source`) — две линии `ga4`
и `metrika`. Так мы понимаем общую динамику трафика на блог и сразу видим, насколько сильно два
счётчика расходятся между собой. Если общий тренд у линий одинаковый, но одна систематически ниже —
разница в методике подсчёта или потерях тега/куки именно в этой аналитике; если линии расходятся
резко только в одном месяце — повод проверить сбор данных (обрыв коллектора, фильтр, изменение
разметки или консентов).

Что есть внутри:
- Тип чарта — QL линейный (`d3_ql_node`, `id: line`). Ось X — `month`, Y — `sessions`, цвета
  (`data.colors`) — `source`. Точки стоят на каждый месяц (на ось X `axisModeMap.month` — `discrete`).
- Данные из **`reports.traffic_organic_landing`** (`source` × `engine` × `page` × `month`), заполняется
  скриптом `scripts/traffic-organic-landing.js` (GA4: `sessionDefaultChannelGroup = Organic Search`,
  `hostName = ddos-guard.ru` EXACT, измерения `landingPage` + `sessionSource`; Метрика:
  `lastTrafficSource = 'organic'`, `startURLDomain = 'ddos-guard.ru'`, `startURLPath` +
  `lastSearchEngineRoot`). В таблице `engine` имеет 3 корзины: `'Google'`, `'Yandex'`, `'Other'`.

**Нюансы:**
- **Селектор `date_from` на этот график не действует**: в связях стоит `ignore` и на вкладке `yBl`
  задан локальный параметр `params: { date_from: ["01.01.2026"] }`. Поэтому график строится **с
  `2026-01-01`** по `date_to` (для сравнения с селектором `-3M` по умолчанию это заметно более длинное
  окно). Стоит либо убрать `ignore` и локальный параметр, либо осознанно считать график «год к году
  от января».
- **`date_from` и `date_to` в SQL округляются до первых чисел месяцев** (`date_trunc('month', ...)`).
  Поскольку в `traffic_organic_landing` лежат только полные месяцы, текущий месяц (декабрь 2026 на
  момент проверки) на графике отсутствует — линия обрывается на последнем загруженном полном месяце
  (ноябре 2026), хотя KPI GSC рядом уже включает декабрь.
- `site` объявлен в параметрах чарта, но в SQL **не используется** — при `site = 'en'` график
  продолжает показывать RU-трафик (английского трафика в таблице нет).
- Параметр `engine` в SQL есть (`AND ({{engine}} = 'all' OR l.engine = {{engine}})`) и в `data.params`
  чарта объявлен с дефолтом `'all'` (старая ошибка с необъявленным параметром исправлена). Но
  селектора `engine` на вкладке нет, поэтому всегда суммируются все 3 корзины (`Google` + `Yandex` +
  `Other`). Для разбивки по конкретным ПС есть две соседние вкладки «ПС — GA» и «ПС — Метрика».
- Подсказка виджета включена (`enableHint: true`): «Только органические сессии где страница входа
  была блог.» — текст верный.

SQL QL-чарта (проверен по API 2026-12-23):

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

Параметры QL-чарта (`data.params`): `date_from` (Date, дефолт `__relative_-24M`; перекрыт на вкладке
виджета и `ignore`), `date_to` (Date, `__relative_-0d`), `site` (String, `"ru"`), `engine` (String, `"all"`).

#### 3б. Вкладки «ПС — GA» (`bN7`, чарт `sb7xjmo1j718a`) и «ПС — Метрика» (`3yR`, чарт `1kg6uhyx7ffmj`)

**Описание (что видим и зачем).**
Две отдельные вкладки показывают помесячную динамику **органических сессий на страницы входа блога
в разрезе конкретных поисковых систем** (линия на поисковую систему: Google, Yandex, Bing,
DuckDuckGo, Yahoo и т.д.) — отдельно по данным GA и отдельно по данным Метрики. Это позволяет понять
две вещи: (1) насколько хорошо или плохо отрабатывает поиск конкретной поисковой системы по блогу —
например, растёт ли Google и проседает ли Яндекс; (2) **какая из аналитик теряет данные** — если по
Яндексу линия падает в Метрике, но не падает в GA (или наоборот), проблема может быть не в спросе, а
в потере меток/кук и атрибуции источника у конкретного счётчика. Сравнение честное именно в разрезе
«одна и та же ПС в GA vs та же ПС в Метрике», для этого нужно переключать соседние вкладки.

Что есть на обеих вкладках (конфигурации графиков одинаковые, отличается только фильтр `source`):
- Оба чарта — Wizard линейный `line` на **одном общем датасете `k3zo0qpaxbek2`** («Трафик по
  поисковым системам — GA и Метрика»). Ось X — `month` (непрерывная шкала), ось Y — `SUM(sessions)`
  (локальная мера-агрегация чарта на поле `sessions`), цвета — `ps` (закреплённые цвета палитры:
  Google, Yandex, Bing, DuckDuckGo, Yahoo), **включены подписи значений точек** (`labels` = `sessions`).
- Различие только в фильтре уровня чарта (`sources.filters`): у «ПС — GA» (`sb7xjmo1j718a`)
  `source IN ('ga4')`, у «ПС — Метрика» (`1kg6uhyx7ffmj`) `source IN ('metrika')`.
- Источник таблицы — **`reports.traffic_organic_ps_monthly`** (`source` × `month` × `section` × `ps`),
  заполняется `scripts/traffic-organic-ps.js`. В отличие от `traffic_organic_landing`, где ПС сведены
  к трём корзинам (`Google`/`Yandex`/`Other`), здесь сохранены канонические названия конкретных ПС:
  домены Яндекса (`yandex.ru`, `yandex.kz`, `yandex.by` и др.) склеены в `Yandex` (без `yandex.promopages`/
  oauth/Алисы), домены Google — в `Google`, плюс `Bing`, `DuckDuckGo`, `Yahoo`, `Mail.ru`, а редкие и
  нераспознанные источники склеены в `Other`. В GA4 берутся сессии канала `Organic Search`
  (`landingPage` → `section`, источник `sessionSource`); в Метрике — визиты `lastTrafficSource =
  'organic'` (`startURLPath` → `section`, источник `lastSearchEngineRoot`).

**Нюансы:**
- **Top-5 считается раздельно внутри каждого источника (`source`) и за весь выбранный период целиком**
  (CTE `totals` + `ROW_NUMBER() PARTITION BY source ORDER BY total_sessions DESC`). Поэтому состав
  5 линий на вкладке «ПС — GA» и на вкладке «ПС — Метрика» **может отличаться**: если в GA4 пятой ПС
  оказался Yahoo, а в Метрике — Bing или Mail.ru, на двух вкладках будут разные наборы линий. Это не
  отдельный топ на каждый месяц: ПС, вошедшая в топ-5 по сумме за весь период, показывается во всех
  месяцах окна (в слабые месяцы её значение может быть 0 или небольшим).
- **Корзина `Other` в SQL датасета отброшена** (`AND l.ps <> 'Other'`). Сумма показанных линий не
  равна общему органическому трафику из вкладки «Трафик в Блог» — не хватает `Other` и всего, что не
  вошло в топ-5. Сравнивать уровни напрямую с общим графиком нужно с поправкой на эти хвосты.
- **Почему аналитики в принципе видят разные объёмы сессий и разный вклад ПС:** GA4 определяет
  органику по `sessionDefaultChannelGroup = Organic Search` и группирует источник по `sessionSource`
  (сессия входа), Метрика — по `lastTrafficSource = 'organic'` и `lastSearchEngineRoot` (модель
  «последний значимый источник» для визита). Плюс потери cookie/согласий и блокировщики у двух
  систем разные. Поэтому разница линий — это одновременно реальная разница подсчёта сессий и разница
  атрибуции поисковика; смотреть лучше не на копейки расхождения, а на расхождение *динамики* одной и
  той же ПС между двумя вкладками.
- **Селектор `date_from` не действует** (стоит `ignore`): обе вкладки берут дефолт датасета
  `date_from = '2026-01-01'` (параметр `site` в SQL не используется, таблица RU-only). Данные —
  только полные месяцы (по ноябрь 2026 на дату проверки).

**Технически — датасет `k3zo0qpaxbek2`** (`PG_SUBSELECT`, обновлён 2026-12-23). Параметры:
`date_from` (дефолт `2026-01-01`), `date_to` (дефолт `2026-12-23`), `site` (дефолт `"ru"`, не в SQL).
Выходные поля: `month`, `source`, `ps`, `sessions`. Фильтров на уровне датасета нет (`obligatory_filters`
пуст). SQL (совпадает с живым):

```sql
WITH monthly AS (
    SELECT
        l.month,
        l.source,
        l.ps,
        SUM(l.sessions)::bigint AS sessions
    FROM reports.traffic_organic_ps_monthly l
    WHERE l.section = 'blog'
        AND l.ps <> 'Other'
        AND l.month >= date_trunc('month', '{{date_from}}'::date)::date
        AND l.month <= date_trunc('month', '{{date_to}}'::date)::date
    GROUP BY l.month, l.source, l.ps
),
totals AS (
    SELECT source, ps, SUM(sessions) AS total_sessions
    FROM monthly
    GROUP BY source, ps
),
top5 AS (
    SELECT source, ps
    FROM (
        SELECT
            t.source,
            t.ps,
            ROW_NUMBER() OVER (PARTITION BY t.source ORDER BY t.total_sessions DESC, t.ps) AS rn
        FROM totals t
    ) ranked
    WHERE rn <= 5
)
SELECT
    m.month,
    m.source,
    m.ps,
    m.sessions
FROM monthly m
JOIN top5 t ON t.source = m.source AND t.ps = m.ps
ORDER BY m.month, m.source, m.sessions DESC
```

---

### 4. Переходы из блога на основные страницы: динамика и страницы-конвертеры (датасет `2lhnlxb52iv0k`)

Оба чарта (график `kyg` и таблица-дерево `K5R`) работают на одном датасете **`2lhnlxb52iv0k`**
(«Переходы Блог — Общие»), который читает таблицу **`reports.section_transitions_monthly`**.
Наполняет её `scripts/section-transitions.js` (только `ddos-guard.ru`), схема —
`services/reports/section_transitions_schema.sql`.

Что такое «переход» в этой таблице — важно для правильного прочтения обоих чартов:
- Это **прямой внутренний переход «предыдущая страница → текущая страница»** внутри одного домена:
  в GA4 по измерениям `pagePath` + `pageReferrer` с метрикой `screenPageViews`, в Метрике — по
  `ym:pv:URL` + `ym:pv:referer` с метрикой `ym:pv:pageviews` (по `source = hits`).
- Значит `from_page` (`blog_page`) — это **именно последняя страница блога, с которой пользователь
  кликнул на основную**, а не обязательно первая (посадочная) страница его визита. Если путь был
  «статья Блога А → статья Блога Б → тарифная страница Х», в таблицу запишется пара
  `(Блог Б → Х)`. Это в точности соответствует идее «последняя страница из раздела блога перед
  переходом на основной».
- Это **просмотры/переходы между страницами, а не отдельные сессии или уникальные пользователи**:
  один пользователь в одном визите может дать несколько переходов `Блог → Основные`. И вход на
  саму страницу блога мог быть **из любого источника** (не только из органического поиска — прямой
  заход, рассылка, соцсети и т.д. тоже потом кликают на основные страницы и попадают в метрику).
  Поэтому метрика точнее называется «внутренние переходы из блога в коммерческие/основные разделы»
  (прокси-индикатор перетока интереса из информационного контента в коммерческий), а не строго
  «конверсия органических сессий».
- Клики по якорю на той же самой странице (`from_page = to_page`) не считаются. Боты: GA4 сам
  отсекает известных роботов, а **Метрика здесь роботов не вырезает** (фильтр/измерение `isRobot` в
  `hits`-запросах API Метрики работает некорректно — проверено 2026-12-23), поэтому переходы Метрики
  могут быть слегка завышены по сравнению с чисто людскими переходами.
- Группа `to_group = 'main'` («Общие»/«Основные») — это **все страницы `ddos-guard.ru`, кроме
  `/blog` и разделов БЗ** (`/tutorials`, `/terms`, `/technologies`, `/osi-model`). То есть БЗ в
  «Общие» не входит.

#### 4а. Линейный график «Переходы Блог — Общие» (`kyg` / вкладка `8N8`, чарт `2lhn1g4xniugk`)

**Описание (что видим и зачем).**
Месячная динамика числа переходов со страниц блога на основные (коммерческие и прочие не-БЗ) страницы
сайта. По горизонтали — месяцы, по вертикали — сумма переходов (`transitions`), цвет — источник
данных (`ga4` и `metrika` — две линии, в палитре `metrika` закреплён цвет индекса `13`), подписи
значений на точках включены. По этому графику видно, растёт ли вообще переток аудитории из
информационного раздела в основной (коммерческий) сайт: если органический трафик блога растёт, а
переходы стоят или падают — читатели не уходят дальше по сайту, и наоборот. Две линии позволяют
сверять тренд между GA4 и Метрикой.

**Нюансы:**
- Селектор **`date_from` не действует** (`ignore` от `yBW`): график всегда берёт дефолт датасета
  `date_from = 2026-01-01` по выбранный `date_to` (месяцы округляются до 1-го числа). При этом
  **таблица переходов прямо под ним (`9vk`) селектор `date_from` слушается** и по умолчанию берёт
  последние 3 месяца — окна соседних графика и таблицы по умолчанию разные.
- Показываются только текущие значения `transitions` — предыдущего периода на этом графике нет
  (`transitions_prev` используется только в таблице).
- Только RU-домен, только полные месяцы (на 2026-12-23 — до ноября 2026). При `site = 'en'` линии
  не меняются. Сортировка в чарте не задана явно (`sort.items` пусто), но SQL отдаёт `ORDER BY 1, 2, 3, 4`
  (`month` первым), а ось X непрерывная по дате.

#### 4б. Таблица-дерево «Переходы из Блога в Общие» (`K5R` / вкладка `9vk`, чарт `yhdk2wjpp7h0g`)

**Описание (что видим и зачем).**
Детальная разбивка переходов: в первом столбце стоит **дерево `Древо` = `блоговая страница →
основная страница`** (`TREE(ARRAY([blog_page], [main_page]))`). На верхнем уровне мы видим, **какая
страница блога чаще всего отдаёт пользователей в основные разделы** (какая статья сильнее всего
конвертирует читателя во внутренний переход на коммерческий сайт), а развернув её — **куда именно
пользователь переходит**: на какие конкретные общие/основные страницы сайта. Рядом с переходами
стоит колонка «Разница» — динамика к такому же по числу месяцев предыдущему периоду, поэтому видно
не только лидеров по объёму, но и те страницы, переходы с которых растут или проседают.

Что есть в колонках и настройках чарта:
- Тип `flatTable` с группировкой-деревом (`grouping: "on"`, `totals: "off"`, первая колонка закреплена
  `pinnedColumns: 1`, пагинация выключена `pagination: "off"` — все строки сразу).
- Колонка 0: поле-дерево `Древо` (`blog_page` → `main_page`).
- Колонка 1: `transitions` (`SUM`, целое число с разделителями).
- Колонка 2: вычисляемое поле датасета **«Разница»** — формула
  `(FDIV_SAFE(SUM([transitions]), SUM([transitions_prev])) - 1) * 100`, с включёнными цветными барами
  (2-цветная шкала, `negativeColorIndex: 1`, `positiveColorIndex: 2`, шкала `auto`).

**Нюансы:**
- **Формат процента в «Разнице» исправлен и проверен по живому API 2026-12-23.** Формула поля теперь
  `(FDIV_SAFE(SUM([transitions]), SUM([transitions_prev])) - 1) * 100` — уже умножена на 100, поэтому
  при текущем числовом формате `format: "number"` с `postfix: "%"` и `precision: 2` рост на 25%
  отображается корректно как `25.00%` (раньше без множителя `* 100` в формуле выходило `0.25%`).
- **Как сопоставляется предыдущий период в SQL:** окно сначала округляется до целых календарных месяцев
  (`cur_from` — 1-е число месяца `date_from`, `cur_to` — 1-е число месяца `date_to`), считается число
  месяцев в окне `months_cnt`. Период сравнения — ровно столько же календарных месяцев непосредственно
  перед `cur_from` (`prev` от `cur_from - months_cnt` до `cur_from - 1 месяц`). `FULL OUTER JOIN`
  сдвигает месяц предыдущего периода вперёд на `months_cnt` и склеивает с текущим, поэтому в строки
  таблицы попадают и пары «страница блога → страница main», у которых переходы были в прошлом
  периоде, но **стали 0 в текущем** (`transitions = 0`, `transitions_prev > 0`) — на таких парах
  «Разница» отрицательная, это реальные пропавшие переходы.
- Если `transitions_prev = 0`, `FDIV_SAFE` вернёт `NULL` — в «Разнице» просто пустая ячейка (не `0%`
  и не `+∞`). Это логично: рост «с нуля» в процентах не определён.
- **Агрегация на узлах дерева итоговая, а не «средняя по листьям»:** `transitions` суммируется по
  всем вложенным парам страниц, а «Разница» считается как сумма текущих переходов / сумму прошлых − 1
  на всём поддереве — корректный взвешенный темп роста.
- **Сортировка не задана** (`viz.sort.items` пусто, в SQL `ORDER BY month, source, ...`, а `month` и
  `source` в чарт не выведены). По умолчанию верхние строки дерева не обязательно идут от больших
  переходов к меньшим — стоит один раз настроить сортировку в чарте по `transitions` (`DESC`) и по
  `Разница` при желании, чтобы сразу видеть лидеров.
- **В таблице `transitions` и «Разница» складывают GA4 и Метрику вместе.** Зерно строки датасета —
  `month × source × blog_page × main_page`. Когда месяц и источник не выведены в строки/столбцы чарта
  (как здесь, где в строках только дерево), `SUM(transitions)` и `SUM(transitions_prev)` суммируют все
  месяцы окна и оба источника (`ga4 + metrika` складываются в одно число). Получается сумма двух
  измерений одного и того же явления, а не дедуплицированные люди или сессии. Если нужна таблица по
  одному счётчику — добавьте на чарт локальный фильтр `source` или селектор.
- На уровне блоговой страницы суммируются переходы на все основные страницы (листья дерева). Но если
  пользователь с одной и той же страницы блога в разное время месяца переходил на несколько разных
  основных страниц, это сумма пар `(blog_page, main_page)` — то есть сумма всех переходов с этой
  страницы блога (корректно, без дублей: каждая строка — уникальная пара страниц в конкретном месяце).

**Технически — датасет `2lhnlxb52iv0k`** (`PG_SUBSELECT`, обновлён 2026-12-23). Параметры:
только `date_from` (дефолт `2026-01-01`) и `date_to` (дефолт `2026-12-23`) — параметра `site` нет.
Выходные колонки: `month`, `source`, `blog_page`, `main_page`, `transitions`, `transitions_prev`;
вычисляемые поля датасета: `Древо` (`tree_str`) и `Разница` (`float`). SQL (совпадает с живым):

```sql
WITH params AS (
    SELECT
        date_trunc('month', '{{date_from}}'::date)::date AS cur_from,
        date_trunc('month', '{{date_to}}'::date)::date AS cur_to
),
bounds AS (
    SELECT
        cur_from,
        cur_to,
        ((EXTRACT(YEAR FROM cur_to) - EXTRACT(YEAR FROM cur_from)) * 12
         + EXTRACT(MONTH FROM cur_to) - EXTRACT(MONTH FROM cur_from) + 1)::int AS months_cnt
    FROM params
),
cur AS (
    SELECT
        l.month,
        l.source,
        l.from_page AS blog_page,
        l.to_page AS main_page,
        SUM(l.transitions)::bigint AS transitions
    FROM reports.section_transitions_monthly l
    CROSS JOIN bounds p
    WHERE l.from_group = 'blog'
        AND l.to_group = 'main'
        AND l.month BETWEEN p.cur_from AND p.cur_to
    GROUP BY l.month, l.source, l.from_page, l.to_page
),
prev AS (
    SELECT
        l.month,
        l.source,
        l.from_page AS blog_page,
        l.to_page AS main_page,
        SUM(l.transitions)::bigint AS transitions_prev
    FROM reports.section_transitions_monthly l
    CROSS JOIN bounds p
    WHERE l.from_group = 'blog'
        AND l.to_group = 'main'
        AND l.month >= (p.cur_from - make_interval(months => p.months_cnt))::date
        AND l.month <= (p.cur_from - INTERVAL '1 month')::date
    GROUP BY l.month, l.source, l.from_page, l.to_page
)
SELECT
    COALESCE(c.month, (pv.month + make_interval(months => (SELECT months_cnt FROM bounds)))::date) AS month,
    COALESCE(c.source, pv.source) AS source,
    COALESCE(c.blog_page, pv.blog_page) AS blog_page,
    COALESCE(c.main_page, pv.main_page) AS main_page,
    COALESCE(c.transitions, 0)::bigint AS transitions,
    COALESCE(pv.transitions_prev, 0)::bigint AS transitions_prev
FROM cur c
FULL OUTER JOIN prev pv
    ON pv.source = c.source
    AND pv.blog_page = c.blog_page
    AND pv.main_page = c.main_page
    AND pv.month = (c.month - make_interval(months => (SELECT months_cnt FROM bounds)))::date
ORDER BY 1, 2, 3, 4
```


---

### 5. Детальная KPI-статистика по страницам блога + сессии GA4 и Метрики (`nQb` / вкладка `RQK`, чарт `extwlhn2z8ngw`)

**Описание (что видим и зачем).**
Каждая строка — **одна страница блога**, и по ней вместе собраны поисковые KPI из GSC (клики, показы,
позиция) и органические сессии из GA4 и Метрики, а под каждым числом сразу написано значение за
предыдущий период и % изменения со стрелкой. Так на одной странице-блога мы понимаем, какая статья
начала отрабатывать хорошо, а какая просела: например, видно, когда просели показы и позиция в
поиске и вслед за ними сессии, а когда позиции/показы выросли, а сессии в аналитике нет — повод
проверить аналитику или интент. Это **не сессии всех просмотров страницы**, а **только органические
сессии, начавшиеся на этой странице (страница входа, `landing page`)** — этот смысл уже записан в
подсказке виджета (`hint` включён и корректен). GSC-часть отфильтрована в SQL по `sm.section = 'blog'`
и домену `site`; трафик — по `common.url_section(l.page) = 'blog'`.

Что фактически выведено в чарте:
- Тип чарта в DataLens — Wizard **сводная таблица `pivotTable`** (`table_wizard_node`), но настроенная
  как обычная плоская таблица «показатели в столбцах»: в `columns` стоит псевдополе `Measure Names`,
  в `rows` — `url`, в `measures` — **5 полей разметки (`markup`)** из датасета, идущих пятью колонками:
  1. `Клики` (`SUM(clicks)`, синий, под ним `пред. период: N ▲/▼%`);
  2. `Показы` (`SUM(impressions)`, фиолетовый + пред. период и %);
  3. `Позиция` (`ROUND(AVG(position), 1)`, оранжевый + `пред. период` и %);
  4. `GA4 сессии` (`SUM(ga4_sessions)`, голубой + пред. период и %);
  5. `Метрика сессии` (`SUM(metrika_sessions)`, красноватый `#D93025` + пред. период и %).
- Во всех пяти полях разметки, если прошлый период равен `0`/`NULL` (`IFNULL(SUM(prev), 0) = 0`),
  подпись выводится как серое `пред. период: н/д` (без стрелок). Если прошлый период > 0:
  `▲` зелёный и `▼` красный — процент считается от модуля разницы.
  - У кликов, показов и сессий зелёный `▲` ставится при `текущее >= прошлое`.
  - У позиции условие перевёрнуто: зелёный `▲` при `AVG(position) <= AVG(position_prev)` — то есть
    `▲` означает **улучшение позиции (уменьшение числа)**, хотя визуально стрелка смотрит вверх.

**Нюансы:**
- **CTR в таблицу не выведен**, хотя в датасете есть готовое поле разметки `CTR (относительный %
  роста)` (считает `AVG(ctr)*100` с 2 знаками и % к `AVG(ctr_prev)`). Если по привычке ждёте CTR в
  «KPI & Trafic» — сейчас его колонки нет, её нужно просто перетащить в «Меры» чарта. Название поля
  подчёркивает, что его дельта — относительный % роста, не п.п.
- **Страницы-драйвер — только из GSC текущего периода** (`FROM gsc g LEFT JOIN gsc_prev ... LEFT JOIN
  traffic ...`). Страница блога, у которой за выбранный период были органические сессии, но **не было
  ни одного показа в GSC**, в таблицу не попадёт. Обратное — страница с показами, но без сессий в
  таблице есть, сессии покажутся как `0`, а пред. период сессий как `н/д` (если было 0). Также для
  URL трафика и URL в `site_map` соединение идёт по точному совпадению строки `url` (оба источника
  нормализованы к `https://…` нижним регистром без `?query`, якоря и `/` на конце).
- **Разная ширина окна для GSC и трафика внутри одной строки:** GSC берёт дни точно от `date_from`
  до `date_to`, а трафик — целые календарные месяцы (`m_from = date_trunc(month, date_from)` до
  `m_to = date_trunc(month, date_to)`). Если `date_from` — середина месяца (например 15-е), GSC
  посчитает с 15-го, а сессии трафика — с 1-го числа того же месяца. То же с прошлым периодом:
  у GSC прошлое окно равно текущему по дням, а у трафика — тому же числу календарных месяцев до
  `m_from`. Плюс трафик берётся только по последний полный месяц в БД (сейчас ноябрь 2026), а GSC —
  включая текущий месяц, поэтому в переходных периодах сравнение частично несинхронно по календарю.
- `AVG([position])` и `AVG([ctr])` в формулах разметки на строке одного `url` дают ровно то значение,
  которое посчитал SQL для этой страницы (позиция в SQL взвешена по показам, CTR в SQL взвешенный —
  взвешенное отношение сумм). Но если включить общие итоги в сводной таблице, `AVG(position)` по
  итогам будет простым средним позиций страниц (невзвешенным). В текущих `chartSettings` итоги
  отдельно не включены/не настроены (`pivotFallback: "off"`).
- **Сортировки по умолчанию нет**: `viz.sort.items` пуст, и в SQL датасета нет `ORDER BY` (в старой
  удалённой QL-таблице был `ORDER BY clicks DESC`). Пагинация включена (`pagination: "on"`, **25
  строк на странице**, `pinnedColumns: 1` — закреплён столбец URL, `pivotInlineSort: "on"`). Пока
  пользователь сам не кликнет по заголовку нужной колонки, порядок строк не гарантированно «от лучших
  по кликам».
- При `site = 'en'` GSC-показатели переключаются на `ddos-guard.net`, а колонки `GA4 сессии` и
  `Метрика сессии` становятся `0` (с подписью `пред. период: н/д`), потому что трафик собирается
  только для `.ru`.
- Внутренний заголовок чарта в `chartSettings.title` всё ещё `«Новый чарт»`, но `titleMode: "hide"` —
  на дашборде видно название вкладки виджета `«Таблица — Блог (KPI & Trafic) — GA и Метрика»`. Подсказка
  виджета включена и правильно поясняет смысл сессий.

**Технически — датасет `n614brh0ueua5`** («Блог: KPI — GSC, GA, Метрика», `PG_SUBSELECT`, обновлён
2026-12-23). Параметры: `date_from` (дефолт `2026-12-01`), `date_to` (дефолт `2026-12-23`), `site`
(дефолт `"ru"`). В чарте фильтров нет. Поля датасета: `url`, `clicks`, `clicks_prev`, `impressions`,
`impressions_prev`, `ctr` (доля, не %), `ctr_prev`, `position`, `position_prev`, `ga4_sessions`,
`ga4_sessions_prev`, `metrika_sessions`, `metrika_sessions_prev` + 6 полей разметки (`markup`).
SQL (совпадает с живым):

```sql
WITH b AS (
    SELECT
        d.cur_from,
        d.cur_to,
        d.cur_from - (d.cur_to - d.cur_from + 1) AS prev_from,
        d.cur_from - 1                           AS prev_to,
        d.m_from,
        d.m_to,
        (d.m_from - m.m_cnt * INTERVAL '1 month')::date AS prev_m_from
    FROM (
        SELECT
            '{{date_from}}'::date AS cur_from,
            '{{date_to}}'::date   AS cur_to,
            date_trunc('month', '{{date_from}}'::date)::date AS m_from,
            date_trunc('month', '{{date_to}}'::date)::date   AS m_to
    ) d
    CROSS JOIN LATERAL (
        SELECT (EXTRACT(YEAR FROM d.m_to) - EXTRACT(YEAR FROM d.m_from)) * 12
             + EXTRACT(MONTH FROM d.m_to) - EXTRACT(MONTH FROM d.m_from) + 1 AS m_cnt
    ) m
),
gsc AS (
    SELECT
        sm.url,
        SUM(sc.clicks) AS clicks,
        SUM(sc.impressions) AS impressions,
        SUM(sc.clicks)::float / NULLIF(SUM(sc.impressions), 0) AS ctr,
        SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS position
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN b
    WHERE sm.section = 'blog'
        AND sc.event_date BETWEEN b.cur_from AND b.cur_to
        AND ('{{site}}' = 'all'
             OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
    GROUP BY sm.url
),
gsc_prev AS (
    SELECT
        sm.url,
        SUM(sc.clicks) AS clicks,
        SUM(sc.impressions) AS impressions,
        SUM(sc.clicks)::float / NULLIF(SUM(sc.impressions), 0) AS ctr,
        SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS position
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN b
    WHERE sm.section = 'blog'
        AND sc.event_date BETWEEN b.prev_from AND b.prev_to
        AND ('{{site}}' = 'all'
             OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
    GROUP BY sm.url
),
traffic AS (
    SELECT
        l.page AS url,
        SUM(l.sessions) FILTER (WHERE l.source = 'ga4'     AND l.month >= b.m_from) AS ga4_sessions,
        SUM(l.sessions) FILTER (WHERE l.source = 'metrika' AND l.month >= b.m_from) AS metrika_sessions,
        SUM(l.sessions) FILTER (WHERE l.source = 'ga4'     AND l.month <  b.m_from) AS ga4_sessions_prev,
        SUM(l.sessions) FILTER (WHERE l.source = 'metrika' AND l.month <  b.m_from) AS metrika_sessions_prev
    FROM reports.traffic_organic_landing l
    CROSS JOIN b
    WHERE common.url_section(l.page) = 'blog'
        AND l.month BETWEEN b.prev_m_from AND b.m_to
    GROUP BY l.page
)
SELECT
    g.url,
    g.clicks,
    COALESCE(gp.clicks, 0) AS clicks_prev,
    g.impressions,
    COALESCE(gp.impressions, 0) AS impressions_prev,
    g.ctr,
    gp.ctr AS ctr_prev,
    g.position,
    gp.position AS position_prev,
    COALESCE(t.ga4_sessions, 0) AS ga4_sessions,
    COALESCE(t.ga4_sessions_prev, 0) AS ga4_sessions_prev,
    COALESCE(t.metrika_sessions, 0) AS metrika_sessions,
    COALESCE(t.metrika_sessions_prev, 0) AS metrika_sessions_prev
FROM gsc g
LEFT JOIN gsc_prev gp ON gp.url = g.url
LEFT JOIN traffic t   ON t.url  = g.url
```

Шаблон формул разметки (на примере `Клики`, остальные отличаются только функцией `SUM`/`AVG` и
направлением стрелки):

```
SIZE(COLOR(BOLD(STR(SUM([clicks]))), '#5E97F6'), '24px') + BR() +
IF IFNULL(SUM([clicks_prev]), 0) = 0
    THEN SIZE(COLOR('пред. период: н/д', '#888888'), '12px')
    ELSE SIZE(COLOR('пред. период: ' + STR(SUM([clicks_prev])) + '  ', '#888888'), '12px') +
        IF SUM([clicks]) >= SUM([clicks_prev])
            THEN SIZE(COLOR('▲' + STR(ROUND(ABS(SUM([clicks]) - SUM([clicks_prev])) * 100.0 / SUM([clicks_prev]), 1)) + '%', '#54A520'), '12px')
            ELSE SIZE(COLOR('▼' + STR(ROUND(ABS(SUM([clicks]) - SUM([clicks_prev])) * 100.0 / SUM([clicks_prev]), 1)) + '%', '#E06666'), '12px')
        END
END
```

Для `Позиция`: `AVG([position])` (округление до 1 знака), условие зелёной стрелки — `AVG([position])
<= AVG([position_prev])`, иначе `▼`. Для невыведенного поля `CTR (относительный % роста)`:
`ROUND(AVG([ctr]) * 100, 2)` и то же для `ctr_prev`, зелёный `▲` при `AVG([ctr]) >= AVG([ctr_prev])`.

---

### 6. Стабильность позиций запросов: карта, памятка и приоритеты оптимизации (датасет `p8xxn9tr8xau7`)

#### 6а. Точечная диаграмма «Карта нестабильности запросов»

**Описание (что видим и зачем).**
Карта показывает стабильность позиций запросов блога: какие запросы держат позицию устойчиво, а какие
«плавают» — такой запрос нестабилен, потенциально недобирает трафик, но при этом уже имеет потенциал
для роста. В выборке **только запросы блога с объёмом от 100 показов за период и минимум 7 днями с
показами** (оба порога зашиты в SQL `HAVING`, поэтому мелкий информационный шум отсечён, а при сужении
окна селектора `date_from` число запросов на карте законно уменьшается). По расположению и плотности
облака точек видно и **общую картину устойчивости** раздела: большинство точек лежит в зоне стабильных
позиций или разброс растянут. Одновременно это готовый список кандидатов на детальный разбор:
подпись точки — `запрос → страница блога`.

Что на осях и в кодировке точки (конфигурация проверена 2026-12-23):
- **Ось X** — поле «Разброс позиции» (`pos_stddev`, без агрегации `none`, т.к. в датасете 1 строка на
  запрос): стандартное отклонение дневной взвешенной позиции. Чем правее точка, тем сильнее скачет
  позиция изо дня в день.
- **Ось Y** — поле «Ср. поз» (`pos_avg`, `none`): средневзвешенная по показам позиция за период.
  **Ниже на графике = лучше позиция в выдаче** (ближе к топ-1–3, топ-10), выше = глубже (11–20, 21+).
- **Цвет точки** — `impressions` (без агрегации): 3-точечный ручной градиент **`blue-yellow-red`** с
  жёсткими порогами `100 / 1000 / 5000` (голубой ≈ 100 показов → жёлтый ≈ 1000 → красный ≈ 5000+).
  Ручные пороги специально поставлены, чтобы редкие гиганты в десятки тысяч показов не «съедали»
  градиент для остальных запросов.
- **Размер точки** — тоже `impressions` (`SUM`), но задан узкий диапазон радиуса `minRadius: 2`,
  `maxRadius: 4` — размер между запросами различается слабо, нагрузка в основном на цвет и положение.
- **Подпись точек** (слот `points`) — локальное поле чарта «Подпись» = `[request]+' → '+[page]`,
  где `page` — лучшая по показам страница блога для этого запроса.
- **Показана легенда** (`legendMode: "show"`, снизу), внутренний заголовок скрыт (`titleMode: "hide"`).

**Как читать зоны (согласуется с текстовой памяткой `VKr` рядом на дашборде):**
- **Левый нижний угол** — стабильный топ (маленький разброс, высокая позиция). Тёплые (красные/жёлтые)
  точки здесь — главные рабочие запросы с трафиком: их **не трогаем**, зона удержания. Холодные
  голубые слева — стабильная мелочь, низкий приоритет.
- **Приоритет №1** — **тёплые отдалённые точки в коридоре позиций 4–10** (низ графика, сдвиг вправо):
  показов много, позиция уже на первой странице, но плавает — быстрее всего даст эффект доработка.
- **Приоритет №2** — **тёплые отдалённые точки в коридоре 11–20** (середина по вертикали): трафиковый
  запрос нестабилен на 2-й странице выдачи — большой потенциал рывка в топ-10.
- **Тёплые далеко вверху (>21)** — ниже по приоритету (по желанию): показы есть, но до первой
  страницы далеко, результат придёт медленнее.
- **Холодные далеко вправо** (голубые, много разброса, но мало показов) — низкий приоритет: вклад в
  трафик мал даже при росте позиции.
- **Что проверять у нестабильных запросов:** (1) каннибализацию — переключается ли поисковик между
  двумя нашими страницами (смотреть таблицу каннибалов ниже); (2) соответствие контента страницы
  интенту и формату топа выдачи.

**Нюансы:**
- ⚠️ **На чарте действует фильтр `pos_stddev <= 12`** (фильтр уровня чарта `sources.filters`:
  `operation = LTE`, значение `["12"]`). Это значит, что самые сильно «прыгающие» запросы с разбросом
  **больше 12** (по прошлым замерам это верхние ~15–20% волатильности) **на карту вообще не попадают**,
  хотя в таблице приоритетов Н2 они есть. Ни в описании виджета, ни в RichText `VKr` про этот фильтр
  не сказано — человек, смотрящий на карту, может думать, что дальше `stddev = 12` пусто, потому что
  таких запросов нет. Если фильтр не нужен осознанно как отсечение экстремумов — стоит его снять.
- ⚠️ **Карта и таблица Н2 рядом используют разный `date_from`** (карта слушает глобальный `date_from`
  с дефолтом `-3M`, а Н2 стоит в `ignore` и считает с `2026-01-01`). Точки на карте и строки таблицы
  поэтому нельзя сравнивать один в один без выравнивания окна.
- **Позиция и разброс считаются по запросу суммарно по всем страницам блога в день, а колонка `page` —
  только одна лучшая страница.** В CTE `daily` группировка `request × event_date`: если по одному
  запросу сегодня показалась статья А на 8 месте, завтра статья Б на 25 месте, `pos_stddev` увидит
  «скачок» 8→25. Поэтому часть высокого `pos_stddev` на карте — это как раз **внутренняя
  каннибализация блога** (смена релевантной страницы в выдаче), а `page` на подписи покажет только
  одну из двух конкурирующих страниц.
- Порог показов в SQL — **`>= 100`** (в RichText написано `>100` — мелкая неточность формулировки) и
  `days_with_data >= 7`, где `days_with_data` — число **дней, когда были показы** (дни с нулём показов
  в CTE `daily` просто отсутствуют и не участвуют ни в `STDDEV_SAMP`, ни в регрессии). Поэтому
  недавно появившиеся в выдаче запросы с показами в <7 дней сюда не попадут, даже если показов 500.
- Данные — только GSC (`gsc.search_console` + `common.site_map`, `sm.section = 'blog'`), `site`
  работает (`ru`/`en`/`all`). Сессий аналитики на этой карте нет — размер и цвет именно **показы GSC**.
- Сохранённое в виджете `description` (с правками «ткплые»/«с левом нижнем»/«стаблиные» и без блока
  приоритетов) хранится, но **не отображается**: `enableDescription: false`, `enableHint: false`.

#### 6б. Текстовый блок «Как читать «Карта нестабильности запросов»» (`VKr`, `type: text`)

Стоит правее карты (`x: 24, w: 12` рядом с картой `w: 24`). Это не чарт, а RichText с markdown-таблицей
зон (те самые приоритеты №1 / №2 / ниже №2 / низкий / удержание, приведённые выше). Вступление текста:
«Точечная диаграмма показывает пулл запросов которые стоит рассмотреть для оптимизации. Стоит
рассматривать эту диаграмму с таблицей "Приоритетов к оптимизации". Так же по карте видна общая
картина сосредоточенности запросов по позиции и ее стабильности.» Нюансы текста: в нём сказано
`>100` вместо SQL `>= 100`, написано «пулл»/«учувствуют»/«вкладка» вместо «пул»/«участвуют»/«вклад»,
и не упомянут активный фильтр карты `pos_stddev <= 12`. Если карту с фильтром оставить — абзац про
`stddev <= 12` стоит дописать и в этот RichText.

**Технически — общий датасет для карты и таблицы Н2: `p8xxn9tr8xau7`** («Блог: Стабильность запросов
блога (волатильность позиций)», `PG_SUBSELECT`). Параметры: `date_from` (дефолт `2026-01-01`), `date_to`
(дефолт `2026-12-22`), `site` (дефолт `"ru"`) — все вызваны в SQL. Гранулярность — 1 строка = 1 запрос.

Метрики и пороги в SQL:
- `pos_stddev` — `STDDEV_SAMP` от дневной взвешенной позиции (`SUM(position*impressions)/SUM(impressions)`
  внутри дня), округлено до 1 знака.
- `pos_trend_30d` — наклон линейной регрессии `REGR_SLOPE(pos, event_date - date_from) * 30`,
  пересчитанный на 30 дней и округлённый до 1 знака: `+3` = за 30 дней позиция в среднем ухудшилась на
  3 позиции, `-3` = улучшилась. На коротких окнах сильно зависит от дней с редкими показами.
- `priority_score` = `impressions × pos_stddev × вес зоны позиции`, округлён до целого: вес `1.0` при
  `pos_avg` от 3 до 25 (основная рабочая зона, где доработка окупается), `0.2` при `pos_avg < 3`
  (уже в топ-3 — качка почти не даёт прироста), `0.4` при `pos_avg > 25` (глубокие позиции — даже
  большой скачок там ещё не даёт трафика первой страницы).
- Пороги `HAVING count(*) >= 7 AND SUM(impr) >= 100`.
- Касты `round(x::numeric, 1)` обязательны: `STDDEV_SAMP` и `REGR_SLOPE` возвращают `double precision`,
  а `round(double, int)` в PostgreSQL нет.

SQL датасета (проверен по API 2026-12-23, совпадает):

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

---

#### 6в. Таблица приоритетов к оптимизации (`Ga0` / `vBo`, чарт `k3t3218xfff02`)

**Описание (что видим и зачем).**
Это рабочий список запросов блога, которые **стоит дорабатывать в первую очередь**, отсеянный от
мелкого шума: в таблицу не попадают запросы с показами **меньше 100 за выбранный период** (и с числом
дней с показами меньше 7). Здесь важно не просто «много показов», а **насколько позиция пошла вниз**
(тренд за 30 дней) и **насколько она нестабильна** (разброс позиции). Строки отсортированы сверху вниз
по готовому баллу `priority_score = Показы × разброс позиции × вес зоны позиции`, поэтому первые
строки — самые ёмкие по упущенному потенциалу запросы: где и охват большой, и позиция скачет, и
средняя позиция попадает в рабочую зону 3–25. Это быстрый список для планирования доработок страниц,
а потом — для проверки того, сработала ли оптимизация (упал ли разброс `pos_stddev` и изменился ли
наклон `pos_trend_30d`).

Фактические колонки чарта (`flatTable`, ровно 5 в таком порядке, первая закреплена, пагинация по 100 строк):

| # | Колонка | Агрегация в чарте | Визуальное оформление (`barsSettings` — линейные бары, не заливка фона) |
|---|---|---|---|
| 0 | `request` (запрос) | `none` | — |
| 1 | `pos_trend_30d` (тренд на 30 дней: `+` = позиция хуже, `−` = лучше) | `SUM` (на 1 строке запроса = само число) | 3-точечный градиент `red-orange-green`, **`reversed: true`**, ручные пороги `min = -3`, `max = 10`. Положительный тренд (ухудшение) окрашивается в тёплый/красный тон |
| 2 | `pos_stddev` (разброс позиции — нестабильность) | `SUM` | 2-точечный градиент `red`, **`reversed: true`**, пороги **авто** (`auto`) — больший разброс сильнее подсвечен |
| 3 | `pos_avg` (средняя позиция за период) | `none` | без баров |
| 4 | `page` (основная по показам страница блога по запросу) | `none` | без баров |

Сортировка чарта: **`priority_score` по убыванию (`DESC`)**.

**Нюансы:**
- **Переименование 2026-12-23 обновило объект чарта, но не подпись виджета на дашборде.** Сам чарт в
  каталоге воркбука теперь называется **«Таблица — Приоритеты к оптимизации запросов (нестабильные
  позиции)»** (`key`/`displayKey` проверены по живому API). Но на дашборде в виджете `Ga0` заголовок
  вкладки `vBo` остался **«Приоритеты к оптимизации запросов (канибалов)»**, и в скрытом
  `chartSettings.title` чарта тоже ещё старый текст (`titleMode: "hide"`, поэтому не виден). Если нужно,
  чтобы и на дашборде подпись обновилась, поменяйте заголовок вкладки виджета прямо на дашборде. Источник
  данных — датасет стабильности: **ни числа конкурирующих страниц, ни признака каннибализации в таблице
  нет**, `page` — просто лучшая по показам страница запроса.
- **Селектор `date_from` на эту таблицу не действует (`ignore` от `yBW`)** — таблица всегда берёт
  `date_from` из дефолта датасета `2026-01-01` до выбранного `date_to`. В декабре это окно почти в
  год: `pos_stddev` и наклон регрессии на 11-месячном окне сильно сглаживают свежие просадки последних
  недель. А соседняя карта `sb01nz97m0tga` при этом смотрит за 3 месяца — при перекрёстной проверке
  «нашёл точку на карте → ищу её в таблице» значения `pos_stddev` и `pos_avg` будут разными, а часть
  точек с карты вообще может отсутствовать в верхушке таблицы из-за другой сортировки. Либо включить
  связь `date_from → vBo`, либо синхронизировать периоды осознанно.
- **В колонках НЕ показан сам балл `priority_score`** (хотя по нему сортировка), а также **не
  показаны `impressions` и `clicks`** — при этом в формулу балла показы входят напрямую (вопреки
  ощущению «список без учёта трафика»: порог 100 показов отсекает мелочь, но множитель `impressions`
  в балле как раз толкает вверх более показываемые запросы). Чтобы читателю было понятно, почему одна
  строка выше другой при похожем разбросе, стоит вывести в «Столбцы» поля `priority_score` и
  `impressions` (они уже есть в датасете).
- **Фильтра `pos_stddev <= 12` на таблице НЕТ** — в отличие от карты. Сюда попадают и самые дикие
  скачки `> 12`, поэтому часть верхних строк Н2 на карте физически не отображается.
- Подсказка виджета включена (`enableHint: true`), но её текст **не соответствует SQL**: «Минимальный
  период чарта 60-90 дней. Не показывает ситуацию по запросам за меньший период…». На деле чарт
  показывает и 14 дней, и 7 дней — в SQL жёсткий минимум только `>= 7` дней с показами и `>= 100`
  показов. 60–90 дней — это лишь рекомендуемое окно анализа, чтобы не принимать шум за тренд.
  Рекомендованный текст hint: «Рекомендуемый период 60–90 дней: на меньших срезах разброс и тренд
  чаще отражают шум. Жёсткий отбор в SQL: от 7 дней с показами и от 100 показов за период».
- Скрытое описание виджета (`enableDescription: false`) содержит **незаполненный шаблон DataLens**
  `{% note warning "Короткие недельные срезы дают случайную «нестабильность» %} Добавьте содержание
  для примечания {% endnote %}` и описание полей `days_with_data` и `priority_score`, которых сейчас
  нет в видимых колонках. Если включать описание — шаблон сначала заполнить.
- Как читать шкалы: `pos_stddev` до ~3 — обычные колебания/стабильно (медиана по блогу около 2.8),
  3–7 — заметная качка, >10–12 — выдача сильно перестраивается. `pos_trend_30d` от `+5` и выше —
  сильное ухудшение (фоновый дрейф по блогу невысокий, медиана тренда около `+1`…`+1.3`). На датасете
  1 строка = 1 запрос, поэтому агрегации `SUM` в колонках `pos_trend_30d`/`pos_stddev` на строках
  запроса не искажают значения (но если включить итоги по таблице — `SUM` трендов/разбросов будет
  бессмысленным).

---

### 7. Детальный список запросов-каннибалов и конкурирующих страниц (`p6v` / `53p`, чарт `q879kiy4kdfk8`)

**Описание (что видим и зачем).**
Это древовидный список запросов, которые показываются сразу для **нескольких разных страниц сайта**
(не только блога — сравниваются Блог, БЗ и Основные), и которые мы считаем каннибалами: вместо того
чтобы продвигать одну сильную страницу, поисковик распределяет показы и клики между несколькими нашими
URL. В первом столбце дерево **`Запрос → раздел → страница`**: верхний узел — сам запрос, дальше
раздел (в данных это коды `blog`, `kb`, `other`), на листе — конкретная страница-конкурент. По каждой
странице видно её поисковую эффективность по этому запросу (показы, клики, CTR, позиция) **и сессии
страницы из GA4 и Метрики**. Это позволяет понять: это широкий общий запрос, по которому несколько
наших страниц друг друга дожимают, и **какую из страниц стоит сделать главной сильной** (под склейку
релевантности / перелинковку / объединение интента), а какую уводить с этого запроса, чтобы не дробить
трафик.

Критерии попадания (зашиты в SQL датасета `ewuukrarf0jcw`):
- Сначала считаются показы и клики по паре `запрос × страница` за выбранный период в рамках выбранного
  `site` (`ru`/`en`/`all`), для страниц из трёх разделов (`blog`, `kb`, `other`).
- В список берутся **только те запросы, у которых минимум 2 разных URL набрали `>= 100` показов**
  каждый за период (`qual_reqs` с `impr >= 100` и `HAVING COUNT(DISTINCT url) >= 2`).
- И в вывод попадают **только строки страниц с `>= 100` показами** (`filtered` повторно фильтрует
  `r.impr >= 100`) — слабая третья страница с 15 показами внутрь узла такого запроса уже не подтянется.
- В датасете одно кастомное поле-дерево: «Запрос → раздел → страница» = `TREE(ARRAY([request], [section], [url]))`.

Фактические колонки чарта (сверено с `sources.updates` 2026-12-23):

| # | Колонка | Формула / поле | Агрегация сейчас | Примечание |
|---|---|---|---|---|
| 0 | Запрос → раздел → страница | поле дерева `b58f9610…` | — | раскрывающееся дерево `grouping: on`, итоги выключены `totals: off` |
| 1 | `urls_cnt` | `urls_cnt` | **`COUNT`** (`count`) | на узле запроса число строк совпадает с числом URL случайно; на узле раздела покажет просто число строк. Лучше **`MAX`** |
| 2 | `clicks` | `clicks` | **`SUM`** (исправлено — раньше был `AVG`) | корректно: сумма кликов страниц |
| 3 | `ctr` (локальное поле чарта `guid 2a0b3a30…`) | **`AVG([clicks]/[impressions])`** | `none` (формула сама с `AVG`) | ⚠️ есть нюансы отображения и взвешивания — см. ниже; включены синие бары `blue` 2-point `auto` |
| 4 | `impressions` | `impressions` | **`SUM`** | включены синие градиентные бары `auto` (добавлены) |
| 5 | `position` | `position` | `AVG` (формат `number`, 2 знака) | на листе 1 строка → точная позиция URL по запросу |
| 6 | `ga4_sessions` | `ga4_sessions` | **`SUM`** | **новая колонка** (ранее сессии были в датасете, но не выведены) |
| 7 | `metrika_sessions` | `metrika_sessions` | **`SUM`** | **новая колонка** |

Сортировка чарта: `impressions` (`SUM`) по убыванию (`DESC`). Фильтров уровня чарта нет — работают
глобальные `date_from`, `date_to` и `site` (все три вызваны в SQL датасета).

**Нюансы (особенно про сессии и период):**
- ⚠️ **Сессии здесь — НЕ сессии от конкретного запроса!** В SQL подзапрос `traffic` суммирует
  `reports.traffic_organic_landing` по `url` (странице) за месяцы периода, без привязки к запросу, и
  подклеивается `LEFT JOIN traffic t ON t.url = f.url`. То есть колонки `ga4_sessions` и
  `metrika_sessions` показывают **все органические сессии-входы на эту страницу со всех запросов**
  за период — контекст «а как вообще живёт эта страница в органике». Одинаковая цифра сессий будет
  стоять на каждой строке этой страницы под разными запросами. Сессий именно по поисковому запросу в
  открытых данных GSC/аналитики нет — поэтому это нормальное ограничение, но интерпретировать число
  как «сессии с этого запроса» нельзя. Для сравнения страниц-конкурентов внутри одного запроса оно
  полезно (видно, какая страница вообще приносит органический трафик), но эффективность по самому
  запросу оценивают по `clicks` и `ctr` из GSC.
- ⚠️ **Из-за этого же повторения сессий агрегировать их на узлах дерева (`SUM`) искажает картину:**
  если страница Б вышла по двум каннибалам-запросам, на верхнем общем уровне или узле её раздела её
  сессии просуммируются дважды. На листьях (`url`) цифры сессий точные (1 строка страницы внутри узла
  запроса), а суммировать узлы по `ga4_sessions`/`metrika_sessions` некорректно. Сессии берутся по
  полным месяцам (`date_trunc` границ периода) и **только RU** — при `site = 'en'` GSC-строки будут
  английскими, а сессии в них будут нулевыми (если английский URL не совпал с RU — всегда 0).
- **CTR в таблице сейчас показывается дробью без `%` и невзвешенно усредняется на родителях.**
  Локальная формула `AVG([clicks]/[impressions])` даёт долю (например `0.0234`), а форматирование
  колонки — `format: "number"`, `precision: 2`, без постфикса `%`: на экране будет **`0.02`** вместо
  `2.34%`. А на узле запроса/раздела `AVG` посчитает среднее процентов по страницам без учёта разницы
  в показах (страница с 100 показами и CTR 5% уравняется со страницей с 5000 показов и CTR 1%).
  Рекомендуемая замена формулы: `SUM([clicks]) / NULLIF(SUM([impressions]), 0)` и форматирование
  «Процент» (`format: "percent"`, 1–2 знака).
- **`position` с агрегацией `AVG`** на узле запроса/раздела — простое среднее позиций страниц без
  веса показов (на листе значение точное, т.к. строка одна и `position` в SQL уже взвешена по показам).
- **Пороги 100 показов и ≥2 URL — на весь выбранный период, а не «за 60 дней».** На виджете
  **включено описание (`enableDescription: true`)** с текстом: «Список запросов у которых есть более
  чем одна релевантная страница, где по каждой странице было минимум 100 показов **за 60 дней**».
  Словосочетание «за 60 дней» устарело: период задаётся селекторами (глобальный дефолт `date_from` =
  `-3M`, то есть 3 месяца), а не зашитыми 60 днями. Стоит заменить в описании виджета «за 60 дней» на
  «за выбранный период». На коротком срезе (7–14 дней) порог 100 показов *на каждую* из 2+ страниц
  сильно сокращает число запросов в списке — это свойство SQL-фильтра, а не сбой.
- **`site` влияет на сам отбор пересечений.** При `site = 'ru'` страница `.net` вообще не попадает в
  `ranked` и не может «создать пару» с RU-страницей: если у запроса 1 RU-страница и 1 EN-страница,
  в режиме `ru` это не каннибал (1 URL), а в `all` — каннибал (2 URL). Не добавляйте поверх датасета
  локальный фильтр чарта по `section = blog`: отбор «≥2 страниц» уже посчитан по всем трём разделам,
  и отрезание строк других разделов скроет от вас партнёров по каннибализации (запрос, прошедший по
  паре «Блог + БЗ», останется виден с одной строкой блога и создаст иллюзию, что конкурентов нет —
  хотя конкурент как раз в БЗ).
- **Как это связано с картой нестабильности:** запрос из верхних строк приоритетов Н2, у которого
  `page` (одна лучшая страница) «скачет», здесь можно раскрыть по дереву и проверить, какие ещё URL
  (в том числе из `kb` и `other`) показываются по этому запросу. Сам датасет каннибалов считается
  **за один период** и не смотрит, *чередуются* ли URL во времени: два разных URL могут набрать по
  100 показов суммарно за 3 месяца стабильно на разных позициях. Для поиска именно *чередования* URL
  во времени нужна дополнительная проверка по дневным данным GSC — это граница текущего SQL.
- Примеры реальных каннибалов из боевых данных (проверялось на фиксированном окне 60 дней, `site = 'all'`):
  `dos-атака` (статьи `/ddos-ataka` и `/dos-i-ddos-ataki` + страницы БЗ), `ddos` (3 статьи блога +
  главная + БЗ). При `site = 'ru'` пересечения `.ru` и `.net` между собой не считаются.
- Название датасета в каталоге осталось старым — «Пересечения — запросы» (по смыслу давно уже
  «Каннибализация — страницы (≥2 стр. с ≥100 пок.)», можно переименовать для порядка).

**Технически:** датасет **`ewuukrarf0jcw`**, источник `PG_SUBSELECT`. Параметры: `date_from` (дефолт
`2026-11-01`), `date_to` (дефолт `2026-12-18`), `site` (дефолт `"ru"`) — все в SQL. SQL (проверен по
API 2026-12-23, совпадает):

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

## Вкладка «База знаний» (`gw2`)

Собрана **2026-12-23** по образцу и раскладке вкладки «Блог» и проверена вживую (рендер на дашборде, реальные запросы `/charts/api/run` — все 11 чартов вернули данные без ошибок). Заодно исправлена опечатка в названии вкладки: было «База Зананий», стало **«База знаний»**. Всего в воркбуке стало **113 объектов** (на вечер 2026-12-23).

Отбор БЗ в SQL:
- в GSC-чартах — `sm.section = 'kb'` (страницы `/tutorials`, `/terms`, `/technologies`, `/osi-model` и вложенные);
- в таблице страниц — `common.url_section(l.page) = 'kb'` и `sm.section = 'kb'`;
- в органике по ПС — `l.section = 'kb'` в `reports.traffic_organic_ps_monthly`;
- в переходах — `l.from_group = 'kb' AND l.to_group = 'main'` в `reports.section_transitions_monthly` (переходы именно **из Базы знаний в Основные/коммерческие страницы**, куда НЕ входит ни блог, ни сама БЗ).

Состав вкладки: **9 виджетов с 11 уникальными чартами** (у виджета `k705` три вкладки-чарта) + **1 RichText-блок** (`k361`) + **1 группа из 3 селекторов** (`k45i`). Всего 11 элементов в `tab.items` и 11 позиций в `layout` — геометрия блоков полностью повторяет вкладку «Блог».

| Виджет / вкладка (`tabId`) | `chartId` | Заголовок на вкладке | Тип и датасет |
|---|---|---|---|
| `kcqm` / `kk1b` | `0jguyjo5ywaoi` | KPI GSC БЗ (Клики, Показы, Позиция) | Wizard разметка (`markup`, `isMarkup: true`), датасет `q96klvxirz9k8` |
| `kj1p` / `k0oz` | `sb8ntlo06z78a` | Тепловая матрица пересечений (обзор) — Сводная таблица | Wizard `pivotTable`, общий с блогом датасет `l310o8ld31663` |
| `k705` / `kucc` | `q96lrkoklxi48` | Трафик в Базе знаний | Wizard линейный `line`, датасет `wfcrm4jc7n4ge` |
| `k705` / `kyng` | `yhetztcdo7rcg` | ПС — GA | Wizard линейный `line`, датасет `q96l9et5fkk88`, фильтр `source = ga4` |
| `k705` / `kx43` | `xgdsytco6zvaf` | ПС — Метрика | Wizard линейный `line`, датасет `q96l9et5fkk88`, фильтр `source = metrika` |
| `kp9a` / `kfdk` | `fyvagcs1by2qx` | Переходы БЗ — Основные — Линейная диаграмма | Wizard линейный `line`, датасет `yhetopghdytkg` |
| `kp82` / `koq7` | `dwt8ebrfq2oqv` | Переходы из БЗ в Основные | Wizard таблица-дерево `flatTable`, датасет `yhetopghdytkg` |
| `k18e` / `kjkw` | `n63iom30gbse5` | Таблица — БЗ (KPI & Trafic) — GA и Метрика | Wizard `pivotTable` с 5 markup-мерами, датасет `udapkt3afkyoc` |
| `k1yr` / `krkl` | `p85kqqboth867` | Карта нестабильности запросов БЗ | Wizard `scatter`, датасет `bur61rdraoget` |
| `kbfg` / `k32r` | `n63ioq6ux46u5` | Запросы-канибалы(детальный) | Wizard таблица-дерево `flatTable`, общий датасет `ewuukrarf0jcw` |
| `kb08` / `k4lr` | `4nkz56n9vdw4m` | Приоритеты к оптимизации запросов БЗ | Wizard `flatTable`, датасет `bur61rdraoget` |

### Осознанные отличия от вкладки «Блог» (сделано чище сразу)

1. **Селекторы работают на все чарты вкладки.** В `tab.connections` вкладки `gw2` нет записей `ignore` (`connections: []`), а на всех вкладках виджетов сброшены локальные `params`. Поэтому `date_from` и `date_to` применяются к каждому чарту по его SQL, а `site` — везде, где параметр вызван в SQL (как и на «Блоге», `site` в SQL матрицы, QL/линейного трафика и ПС не используется, а в датасете переходов не объявлен — трафик/переходы RU-only).
   - Вместо QL-чарта трафика с `{{engine}}` здесь использован **SQL-датасет `wfcrm4jc7n4ge` + Wizard-график `line`** — две линии `ga4` и `metrika` без неиспользуемого параметра `engine` и без жёсткого локального `01.01.2026` (границы окна берутся из селекторов, округляясь до месяцев в SQL).
2. **На карте нестабильности БЗ нет скрытого фильтра `pos_stddev <= 12`.** В отличие от карты блога, здесь видны и самые скачущие запросы с разбросом больше 12 (об этом прямо написано и в подсказке виджета, и в RichText-памятке). Пороги SQL те же: `impressions >= 100` и `days_with_data >= 7`.
3. **Переименование сразу консистентное.** Чарт приоритетов назван `БЗ: Таблица — Приоритеты к оптимизации запросов (нестабильные позиции)`, а подпись виджета на дашборде — «Приоритеты к оптимизации запросов БЗ» (без устаревшего «(канибалов)»). В подсказке Н2 нет неверного утверждения «не показывает за период <60–90 дней» — написано, что это рекомендуемое окно при SQL-порогах 7 дней / 100 показов; в описании нет незаполненного шаблона `{% note %}`.
4. **В таблице переходов сразу настроена сортировка** по локальной агрегированной мере `transitions` (`SUM`) по убыванию — поэтому первыми видны страницы БЗ, дающие максимум переходов. Колонка «Разница» использует уже исправленную формулу `(FDIV_SAFE(SUM([transitions]), SUM([transitions_prev])) - 1) * 100`.
5. **Описание виджета каннибалов видно (`enableDescription: true`) и написано «за выбранный период»** (без устаревшего «за 60 дней»), плюс в нём явно указано, что сессии — общие сессии страницы. Подсказки (`enableHint: true`) включены у матрицы, трафика, переходов, таблицы страниц, карты и таблицы приоритетов.
6. **Матрица (`l310o8ld31663`) и датасет каннибалов (`ewuukrarf0jcw`) общие с блогом, не продублированы в воркбуке** (оба по сути межраздельные). Поэтому в этих двух таблицах остались те же нюансы, что описаны для блога: в каннибалах локальный `ctr` = `AVG([clicks]/[impressions])` (число 2 знака без `%`), `urls_cnt` с агрегацией `COUNT`, сессии повторяются на узлах; матрица без порога показов и игнорирует `site`.

⚠️ Техническая деталь датасета переходов `yhetopghdytkg`: колонки SQL выхода сохранили имена алиасов `blog_page` / `main_page` (`l.from_page AS blog_page`, `l.to_page AS main_page`) — это нужно только для совместимости guid/формул `Древо` и `Разница` с шаблоном блога. По смыслу `blog_page` здесь — **страница БЗ** (`from_page`), пользователь видит только поле дерева «Древо» и URL-значения.

### Датасеты вкладки «База знаний» (SQL, проверен по живому API 2026-12-23)

Шесть новых SQL-датасетов (`PG_SUBSELECT`, подключение `quuqkppexudmb`); у всех, кроме `wfcrm4jc7n4ge`, сохранены GUID полей шаблонов с вкладки «Блог», поэтому логика колонок/формул идентична, меняется только раздел в WHERE. Поля `site` у датасетов, где `{{site}}` не вызван в SQL, сохранены из шаблона — селектор передаёт параметр без эффекта.

#### 1. `q96klvxirz9k8` — «БЗ: KPI GSC (Клики, Показы, Позиция)»

Параметры: `date_to` (дефолт `2026-12-23`), `date_from` (дефолт `2026-12-01`), `site` (дефолт `ru`). Поле разметки «KPI базы знаний» (`guid c8550f80-fea6-11f1-9396-a54cffd49b3e`) с тем же шаблоном 2×2, что «KPI блога». Используется чартом `0jguyjo5ywaoi`. На 2026-12-23 за последние 3 месяца (`site = ru`) даёт: 659 кликов, 170 168 показов, CTR 0,39%, ср. позицию 9,0.

```sql
WITH bounds AS (
    SELECT
        '{{date_from}}'::date AS cur_from,
        '{{date_to}}'::date   AS cur_to,
        ('{{date_from}}'::date - ('{{date_to}}'::date - '{{date_from}}'::date + 1)) AS prev_from,
        ('{{date_from}}'::date - 1) AS prev_to
),
scoped AS (
    SELECT
        CASE WHEN sc.event_date BETWEEN b.cur_from AND b.cur_to THEN 'cur' ELSE 'prev' END AS period,
        sc.clicks, sc.impressions, sc.position
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN bounds b
    WHERE sc.event_date BETWEEN b.prev_from AND b.cur_to
      AND sm.section = 'kb'
      AND ('{{site}}' = 'all'
           OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
),
agg AS (
    SELECT period,
           SUM(clicks) AS clicks,
           SUM(impressions) AS impressions,
           SUM(clicks)::float / NULLIF(SUM(impressions), 0) * 100 AS ctr_pct,
           SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS pos
    FROM scoped
    GROUP BY period
),
pivoted AS (
    SELECT
        MAX(clicks)      FILTER (WHERE period = 'cur')  AS clicks_cur,
        MAX(clicks)      FILTER (WHERE period = 'prev') AS clicks_prev,
        MAX(impressions) FILTER (WHERE period = 'cur')  AS impr_cur,
        MAX(impressions) FILTER (WHERE period = 'prev') AS impr_prev,
        MAX(ctr_pct)     FILTER (WHERE period = 'cur')  AS ctr_cur,
        MAX(ctr_pct)     FILTER (WHERE period = 'prev') AS ctr_prev,
        MAX(pos)         FILTER (WHERE period = 'cur')  AS pos_cur,
        MAX(pos)         FILTER (WHERE period = 'prev') AS pos_prev
    FROM agg
)
SELECT
    clicks_cur::int AS clicks,
    CASE WHEN clicks_prev > 0
         THEN round(((clicks_cur - clicks_prev) * 100.0 / clicks_prev)::numeric, 1) END AS clicks_dyn_pct,
    impr_cur::int AS impressions,
    CASE WHEN impr_prev > 0
         THEN round(((impr_cur - impr_prev) * 100.0 / impr_prev)::numeric, 1) END AS impressions_dyn_pct,
    round(ctr_cur::numeric, 2) AS ctr,
    CASE WHEN ctr_prev > 0
         THEN round(((ctr_cur - ctr_prev) * 100.0 / ctr_prev)::numeric, 1) END AS ctr_dyn_pct,
    round(pos_cur::numeric, 1) AS avg_position,
    CASE WHEN pos_prev > 0
         THEN round(((pos_prev - pos_cur) * 100.0 / pos_prev)::numeric, 1) END AS position_dyn_pct
FROM pivoted
```

#### 2. `wfcrm4jc7n4ge` — «БЗ: Трафик в БЗ — GA и Метрика»

Параметры: `date_to` (дефолт `2026-12-23`), `date_from` (дефолт `2026-01-01`). Поля и GUID: `month` (`month_u600`), `source` (`source_cpbu`), `sessions` (`sessions_z4s7`). Используется графиком `q96lrkoklxi48` (X = `month`, Y = `SUM(sessions)`, цвет = `source`).

```sql
SELECT l.month, l.source, SUM(l.sessions) AS sessions FROM reports.traffic_organic_landing l WHERE common.url_section(l.page) = 'kb' AND l.month >= date_trunc('month', '{{date_from}}'::date)::date AND l.month <= date_trunc('month', '{{date_to}}'::date)::date GROUP BY l.month, l.source ORDER BY l.month
```

#### 3. `q96l9et5fkk88` — «БЗ: Трафик по поисковым системам — GA и Метрика»

Параметры: `site` (дефолт `ru`), `date_to` (дефолт `2026-12-23`), `date_from` (дефолт `2026-01-01`). GUID полей совпадают с датасетом блога (`month_oou5`, `source_tdwh`, `ps_d37i`, `sessions_fye8`). Обслуживает вкладки `yhetztcdo7rcg` (фильтр `source = ga4`) и `xgdsytco6zvaf` (фильтр `source = metrika`); Top-5 считается отдельно по каждому `source` за всё окно, `Other` отброшен.

```sql
WITH monthly AS (
    SELECT
        l.month,
        l.source,
        l.ps,
        SUM(l.sessions)::bigint AS sessions
    FROM reports.traffic_organic_ps_monthly l
    WHERE l.section = 'kb'
        AND l.ps <> 'Other'
        AND l.month >= date_trunc('month', '{{date_from}}'::date)::date
        AND l.month <= date_trunc('month', '{{date_to}}'::date)::date
    GROUP BY l.month, l.source, l.ps
),
totals AS (
    SELECT source, ps, SUM(sessions) AS total_sessions
    FROM monthly
    GROUP BY source, ps
),
top5 AS (
    SELECT source, ps
    FROM (
        SELECT
            t.source,
            t.ps,
            ROW_NUMBER() OVER (PARTITION BY t.source ORDER BY t.total_sessions DESC, t.ps) AS rn
        FROM totals t
    ) ranked
    WHERE rn <= 5
)
SELECT
    m.month,
    m.source,
    m.ps,
    m.sessions
FROM monthly m
JOIN top5 t ON t.source = m.source AND t.ps = m.ps
ORDER BY m.month, m.source, m.sessions DESC
```

#### 4. `yhetopghdytkg` — «БЗ: Переходы БЗ — Общие»

Параметры: `date_to` (дефолт `2026-12-23`), `date_from` (дефолт `2026-01-01`). Обслуживает график `fyvagcs1by2qx` и таблицу `dwt8ebrfq2oqv`. Отбор `from_group = 'kb'`, `to_group = 'main'` в обеих CTE (`cur` и `prev`). Нюанс `FULL OUTER JOIN` тот же, что у блога: пары, бывшие только в предыдущем окне, переносятся на соответствующий месяц текущего окна с `transitions = 0`, поэтому при неполном последнем месяце на линейном графике может рисоваться нулевая точка текущего месяца — она не уменьшает `SUM(transitions)` за уже загруженные месяцы.

```sql
WITH params AS (
    SELECT
        date_trunc('month', '{{date_from}}'::date)::date AS cur_from,
        date_trunc('month', '{{date_to}}'::date)::date AS cur_to
),
bounds AS (
    SELECT
        cur_from,
        cur_to,
        ((EXTRACT(YEAR FROM cur_to) - EXTRACT(YEAR FROM cur_from)) * 12
         + EXTRACT(MONTH FROM cur_to) - EXTRACT(MONTH FROM cur_from) + 1)::int AS months_cnt
    FROM params
),
cur AS (
    SELECT
        l.month,
        l.source,
        l.from_page AS blog_page,
        l.to_page AS main_page,
        SUM(l.transitions)::bigint AS transitions
    FROM reports.section_transitions_monthly l
    CROSS JOIN bounds p
    WHERE l.from_group = 'kb'
        AND l.to_group = 'main'
        AND l.month BETWEEN p.cur_from AND p.cur_to
    GROUP BY l.month, l.source, l.from_page, l.to_page
),
prev AS (
    SELECT
        l.month,
        l.source,
        l.from_page AS blog_page,
        l.to_page AS main_page,
        SUM(l.transitions)::bigint AS transitions_prev
    FROM reports.section_transitions_monthly l
    CROSS JOIN bounds p
    WHERE l.from_group = 'kb'
        AND l.to_group = 'main'
        AND l.month >= (p.cur_from - make_interval(months => p.months_cnt))::date
        AND l.month <= (p.cur_from - INTERVAL '1 month')::date
    GROUP BY l.month, l.source, l.from_page, l.to_page
)
SELECT
    COALESCE(c.month, (pv.month + make_interval(months => (SELECT months_cnt FROM bounds)))::date) AS month,
    COALESCE(c.source, pv.source) AS source,
    COALESCE(c.blog_page, pv.blog_page) AS blog_page,
    COALESCE(c.main_page, pv.main_page) AS main_page,
    COALESCE(c.transitions, 0)::bigint AS transitions,
    COALESCE(pv.transitions_prev, 0)::bigint AS transitions_prev
FROM cur c
FULL OUTER JOIN prev pv
    ON pv.source = c.source
    AND pv.blog_page = c.blog_page
    AND pv.main_page = c.main_page
    AND pv.month = (c.month - make_interval(months => (SELECT months_cnt FROM bounds)))::date
ORDER BY 1, 2, 3, 4
```

#### 5. `udapkt3afkyoc` — «БЗ: KPI — GSC, GA, Метрика»

Параметры: `site` (дефолт `ru`), `date_to` (дефолт `2026-12-23`), `date_from` (дефолт `2026-12-01`). Обслуживает таблицу `n63iom30gbse5` (5 markup-колонок: Клики, Показы, Позиция, GA4 сессии, Метрика сессии; сортировка в чарте не задана, 25 строк на страницу — как на блоге). Все 6 markup-полей включая `CTR (относительный % роста)` есть в датасете.

```sql
WITH b AS (
    SELECT
        d.cur_from,
        d.cur_to,
        d.cur_from - (d.cur_to - d.cur_from + 1) AS prev_from,
        d.cur_from - 1                           AS prev_to,
        d.m_from,
        d.m_to,
        (d.m_from - m.m_cnt * INTERVAL '1 month')::date AS prev_m_from
    FROM (
        SELECT
            '{{date_from}}'::date AS cur_from,
            '{{date_to}}'::date   AS cur_to,
            date_trunc('month', '{{date_from}}'::date)::date AS m_from,
            date_trunc('month', '{{date_to}}'::date)::date   AS m_to
    ) d
    CROSS JOIN LATERAL (
        SELECT (EXTRACT(YEAR FROM d.m_to) - EXTRACT(YEAR FROM d.m_from)) * 12
             + EXTRACT(MONTH FROM d.m_to) - EXTRACT(MONTH FROM d.m_from) + 1 AS m_cnt
    ) m
),
gsc AS (
    SELECT
        sm.url,
        SUM(sc.clicks) AS clicks,
        SUM(sc.impressions) AS impressions,
        SUM(sc.clicks)::float / NULLIF(SUM(sc.impressions), 0) AS ctr,
        SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS position
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN b
    WHERE sm.section = 'kb'
        AND sc.event_date BETWEEN b.cur_from AND b.cur_to
        AND ('{{site}}' = 'all'
             OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
    GROUP BY sm.url
),
gsc_prev AS (
    SELECT
        sm.url,
        SUM(sc.clicks) AS clicks,
        SUM(sc.impressions) AS impressions,
        SUM(sc.clicks)::float / NULLIF(SUM(sc.impressions), 0) AS ctr,
        SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS position
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    CROSS JOIN b
    WHERE sm.section = 'kb'
        AND sc.event_date BETWEEN b.prev_from AND b.prev_to
        AND ('{{site}}' = 'all'
             OR CASE WHEN sm.url LIKE '%ddos-guard.net%' THEN 'en' ELSE 'ru' END = '{{site}}')
    GROUP BY sm.url
),
traffic AS (
    SELECT
        l.page AS url,
        SUM(l.sessions) FILTER (WHERE l.source = 'ga4'     AND l.month >= b.m_from) AS ga4_sessions,
        SUM(l.sessions) FILTER (WHERE l.source = 'metrika' AND l.month >= b.m_from) AS metrika_sessions,
        SUM(l.sessions) FILTER (WHERE l.source = 'ga4'     AND l.month <  b.m_from) AS ga4_sessions_prev,
        SUM(l.sessions) FILTER (WHERE l.source = 'metrika' AND l.month <  b.m_from) AS metrika_sessions_prev
    FROM reports.traffic_organic_landing l
    CROSS JOIN b
    WHERE common.url_section(l.page) = 'kb'
        AND l.month BETWEEN b.prev_m_from AND b.m_to
    GROUP BY l.page
)
SELECT
    g.url,
    g.clicks,
    COALESCE(gp.clicks, 0) AS clicks_prev,
    g.impressions,
    COALESCE(gp.impressions, 0) AS impressions_prev,
    g.ctr,
    gp.ctr AS ctr_prev,
    g.position,
    gp.position AS position_prev,
    COALESCE(t.ga4_sessions, 0) AS ga4_sessions,
    COALESCE(t.ga4_sessions_prev, 0) AS ga4_sessions_prev,
    COALESCE(t.metrika_sessions, 0) AS metrika_sessions,
    COALESCE(t.metrika_sessions_prev, 0) AS metrika_sessions_prev
FROM gsc g
LEFT JOIN gsc_prev gp ON gp.url = g.url
LEFT JOIN traffic t   ON t.url  = g.url
```

#### 6. `bur61rdraoget` — «БЗ: Стабильность запросов БЗ (волатильность позиций)»

Параметры: `site` (дефолт `ru`), `date_to` (дефолт `2026-12-23`), `date_from` (дефолт `2026-01-01`). Обслуживает карту `p85kqqboth867` и таблицу `4nkz56n9vdw4m`. GUID полей совпадают с датасетом блога (`request_7hd5`, `page_d5qc`, `impressions_dq1q`, `pos_avg_1fqp`, `pos_stddev_599t`, `pos_trend_30d_tqb7`, `priority_score_wyqm`). Формула балла и пороги — те же, что на вкладке «Блог» (`impressions >= 100`, `days_with_data >= 7`).

```sql
WITH daily AS (
    SELECT sc.request, sc.event_date,
           SUM(sc.impressions) AS impr, SUM(sc.clicks) AS clicks,
           SUM(sc.position * sc.impressions) / NULLIF(SUM(sc.impressions), 0) AS pos
    FROM gsc.search_console sc
    JOIN common.site_map sm ON sm.id = sc.target_url
    WHERE sm.section = 'kb'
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
    WHERE sm.section = 'kb'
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
  без `{{site}}` в SQL матрицы), либо селектор отключён связью `ignore` в `tab.connections`. В QL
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

## Приложение: итог аудита и выполненной очистки воркбука (2026-12-22/23)

Аудит проведён 2026-12-22 по живому DataLens API. Чистка выполнена **2026-12-23 через интерфейс
DataLens в браузере пользователя** (Kimi WebBridge, в отдельной вкладке задачи, с проверкой
названия в модальном диалоге перед каждым удалением и сверкой по живому `listWorkbookEntries` /
`getEntriesRelations` на VDS). Списки удалённых `entryId` сохранены в истории git (в версии файла
до коммита очистки).

**Фактически удалено и проверено живым API (`0` осталось в воркбуке):**

- **54 несмонтированных чарта** из согласованного списка (8 из них владелец удалила сама параллельно
  до нашей серии; 1 пилотный и остальные 45 удалены через интерфейс «Чарты» — меню строки «Действия»
  → «Удалить»). Проверено перед удалением: ни один не был размещён ни на одном дашборде организации.
- **8 датасетов** — удалены через интерфейс «Датасеты» после проверки `getRelations(..., 'to')`,
  показавшей для всех восьми `totalRel = 0` (ни живых чартов-потребителей, ни селекторов дашборда):
  - `78tz2zeyugxir` (GSC по запросам — Бренд — Индикатор), `rqzpp9ga3pvyb` (GSC по запросам — Индикатор),
    `mle52ytkxv2s6` (WordStat:Top_Requests);
  - `oumastxnlooa9` (GSC и Справочники), `wajawcwr6d0mh` (Метрика Визиты), `0ene0g2871vyl`
    (Метрика Просмотры), `yycgh3at8da0i` (Статистика по поиску (Бренд)), `5m58kxrgnk1kq` (ТопВизор и GSC).

Воркбук сократился с 157 до **95 живых объектов** — ровно на эти 62 согласованных объекта,
посторонних удалений не было. На момент завершения очистки все **10 чартов вкладки «Блог»** и все чарты
других вкладок были на месте *(позже в тот же день, 2026-12-23, владелец пересобрал вкладку «Блог»:
теперь на ней 11 чартов на 9 виджетах, а 4 старые QL-плитки KPI и старая QL-таблица страниц удалены
из воркбука — актуальная спецификация в разделе «Вкладка «Блог»»; общее число живых объектов воркбука
на вечер 2026-12-23 — **100**)*.

**Сохранены и проверены в живом API (`присутствуют`):**

- 3 чарта-заготовки, осознанно не размещённые на дашборде: `bupl6kybrqe0u` («Вью, просмотры GSC —
  Линейная диаграмма»), `ujc285u7lgaid` (QL-таблица «Релевантность_Видимость_Ср.Поз»),
  `tp2r8e8paurad` («Релевантность % — График», использует датасет `9dlc8t79h3n8u` из другого воркбука);
- датасет `m50v7wsk7hlq5` («Вью, просмотры GSC») — нужен заготовке `bupl6kybrqe0u`;
- датасеты, используемые селекторами дашборда: `5tnbavtlyo28o` (`Site_Map`), `f6birggvi3wwy`
  (`yandex.serp_results`), `8anuivpu4x8yr` (`Поисковые системы`), `smuylvwi5vnwc` (`Справочник ТопВизер
  Групп`), `lnyynos76m2c4` (`ТопВизер`), `2kpw9q6anmsqn` (`Справочник — Запросы`).

**Оставшиеся открытые пункты на самом дашборде (сознательно не тронуты 2026-12-23 по выбору владельца):**

- Виджет `Nn2` («Тренд запросов», `chartId = lbgo4jpni7a25`, ведёт на 404) на вкладке «Семантическое
  ядро» — удаление с дашборда не выполнялось, битая ссылка пока остаётся.
- Дубль сводной WebVitals `4zet2mjuocsan` в двух виджетах на вкладке «Детальная статистика кластеров»
  (`lgb` и `Yxx`) — оба виджета оставлены.

⚠️ БД метаданных (`datalens.*` на PostgreSQL) и локальный read-only API на `127.0.0.1:3080` отражают
эту очистку только после следующей синхронизации (`DATALENS_FULL_SYNC=true` вручную или штатный полный
прогон по cron в понедельник 03:17).
