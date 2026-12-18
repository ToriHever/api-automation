-- services/gsc/top_queries_schema.sql
-- Поисковые запросы по URL за период. Активный источник — scripts/gsc-queries-by-url-blog.js.
-- Также содержит исторический топ-20 за 2025-H1/2026-H1.
-- Не связано с ежедневным сбором gsc.search_console (services/gsc/GSCCollector.js) — отдельная таблица.

CREATE SCHEMA IF NOT EXISTS gsc;

CREATE TABLE IF NOT EXISTS gsc.top_queries_by_page (
    url TEXT NOT NULL,
    period_label TEXT NOT NULL,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    rank INTEGER NOT NULL,
    query TEXT NOT NULL,
    clicks INTEGER NOT NULL,
    impressions INTEGER NOT NULL,
    ctr DOUBLE PRECISION,
    position DOUBLE PRECISION,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (url, period_label, query)
);

CREATE INDEX IF NOT EXISTS idx_top_queries_url_period
    ON gsc.top_queries_by_page (url, period_label, rank);

COMMENT ON TABLE gsc.top_queries_by_page IS 'Поисковые запросы по URL за период: полный набор для блога и исторический топ-20 для отдельных срезов';
COMMENT ON COLUMN gsc.top_queries_by_page.period_label IS 'Метка периода, например blog-last-90d, 2025-H1 или 2026-H1';
COMMENT ON COLUMN gsc.top_queries_by_page.rank IS 'Место по убыванию impressions (1 = больше всего показов)';
