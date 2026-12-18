-- ============================================
-- Раздел сайта для URL (common.site_map.section)
-- ============================================
-- Добавляет атрибут раздела сайта к справочнику URL:
--   'blog'  — /blog/...
--   'kb'    — /tutorials, /terms, /technologies, /osi-model
--   'other' — всё остальное (продукты, служебные страницы)
--
-- Для разреза «Блог / База знаний / Основное» на дашбордах DataLens.
-- Факты (gsc.search_console, ga4.web_vitals, topvisor.positions) не
-- меняются — раздел живёт в измерении, история «перекрашивается»
-- автоматически через join по target_url.
--
-- Безопасность:
--   * ADD COLUMN с константным DEFAULT — без перезаписи таблицы (PG 11+);
--   * существующие колонки и данные не затрагиваются;
--   * весь файл — одна транзакция: при любой ошибке всё откатывается.
--
-- Применение (на сервере, из корня проекта):
--   psql -v ON_ERROR_STOP=1 -h $PGHOST -U $PGUSER -d $PGDATABASE \
--        -f services/gsc/migrations/2026-12-18_site_map_section.sql
--
-- Откат:
--   DROP TRIGGER IF EXISTS trg_site_map_section ON common.site_map;
--   DROP FUNCTION IF EXISTS common.set_url_section();
--   DROP FUNCTION IF EXISTS common.url_section(text);
--   ALTER TABLE common.site_map DROP COLUMN IF EXISTS section;

BEGIN;

-- 1. Колонка. Существующие строки получают 'other' до бэкфилла (шаг 3).
ALTER TABLE common.site_map
    ADD COLUMN IF NOT EXISTS section TEXT NOT NULL DEFAULT 'other'
    CHECK (section IN ('blog', 'kb', 'other'));

COMMENT ON COLUMN common.site_map.section IS
    'Раздел сайта: blog = /blog, kb = /tutorials|/terms|/technologies|/osi-model, other = остальное';

-- 2. Функция классификации. Работает по нормализованному URL
--    (site_map хранит https, без query/anchor/trailing slash).
--    Паттерн покрывает оба домена (.ru/.net) и www-вариант.
--    Порядок веток важен: сначала частные разделы, 'other' — остаток.
CREATE OR REPLACE FUNCTION common.url_section(p_url TEXT) RETURNS TEXT AS $$
    SELECT CASE
        WHEN p_url ~ '^https://(www\.)?ddos-guard\.(ru|net)/blog(/|$)' THEN 'blog'
        WHEN p_url ~ '^https://(www\.)?ddos-guard\.(ru|net)/(tutorials|terms|technologies|osi-model)(/|$)' THEN 'kb'
        ELSE 'other'
    END;
$$ LANGUAGE sql IMMUTABLE;

-- 3. Бэкфилл существующих URL.
UPDATE common.site_map SET section = common.url_section(url);

-- 4. Триггер: новые и переименованные URL классифицируются автоматически.
--    Коллекторы менять не нужно — их INSERT ... ON CONFLICT подхватывается.
CREATE OR REPLACE FUNCTION common.set_url_section() RETURNS TRIGGER AS $$
BEGIN
    NEW.section := common.url_section(NEW.url);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_site_map_section ON common.site_map;
CREATE TRIGGER trg_site_map_section
    BEFORE INSERT OR UPDATE OF url ON common.site_map
    FOR EACH ROW EXECUTE FUNCTION common.set_url_section();

COMMIT;

-- ============================================
-- Проверки после применения (выполняются вне транзакции миграции)
-- ============================================

-- 4.1. Распределение по разделам: blog и kb должны быть непустыми,
--      пустой blog/kb = паттерн не совпал с реальными URL.
SELECT section, count(*) AS urls
FROM common.site_map
GROUP BY section
ORDER BY urls DESC;

-- 4.2. Выборочный контроль: в kb только tutorials/terms/technologies/osi-model.
SELECT url FROM common.site_map WHERE section = 'kb' LIMIT 20;

-- 4.3. Выборочный контроль: в blog только /blog.
SELECT url FROM common.site_map WHERE section = 'blog' LIMIT 20;

-- 4.4. URL вне всех паттернов — верхушка списка 'other',
--      глазами убедиться, что там нет блога/БЗ (иначе паттерны неполные).
SELECT url FROM common.site_map WHERE section = 'other' ORDER BY id LIMIT 30;
