const fs = require('fs');
const path = require('path');
const dir = __dirname;
const source = require('./gsc-dimensions.json');
const summary = require('./report-summary.json');
const api = require('./api-data.json');
const brands = source.brands.map(x => x.toLowerCase());
const isBrand = query => brands.some(brand => query.toLowerCase().includes(brand));
const round = (x, digits = 2) => Number(x.toFixed(digits));
const pct = (cur, prev) => prev ? round((cur / prev - 1) * 100) : null;
const csv = (name, rows) => {
    const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
    const quote = value => {
        if (value === null || value === undefined) return '';
        const text = String(value);
        return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(path.join(dir, name), '﻿' + [keys.join(';'), ...rows.map(row => keys.map(key => quote(row[key])).join(';'))].join('\r\n'));
};
const flatten = (site, period, dimension) => source.data[site][period][dimension].map(row => ({
    site,
    [dimension]: row.keys[0],
    ...(dimension === 'query' ? { brand: isBrand(row.keys[0]) } : {}),
    clicks: row.clicks,
    impressions: row.impressions,
    ctr_pct: round(row.ctr * 100, 4),
    avg_position: round(row.position, 4)
}));
const changes = (site, dimension) => {
    const cur = new Map(flatten(site, 'q4_2026', dimension).map(row => [row[dimension], row]));
    const prev = new Map(flatten(site, 'q4_2025', dimension).map(row => [row[dimension], row]));
    return [...new Set([...cur.keys(), ...prev.keys()])].map(key => {
        const c = cur.get(key), p = prev.get(key);
        return {
            site,
            [dimension]: key,
            ...(dimension === 'query' ? { brand: isBrand(key) } : {}),
            clicks_q4_2025: p?.clicks || 0,
            clicks_q4_2026: c?.clicks || 0,
            click_delta: (c?.clicks || 0) - (p?.clicks || 0),
            impressions_q4_2025: p?.impressions || 0,
            impressions_q4_2026: c?.impressions || 0,
            impression_delta: (c?.impressions || 0) - (p?.impressions || 0),
            ctr_q4_2025_pct: p?.ctr_pct ?? null,
            ctr_q4_2026_pct: c?.ctr_pct ?? null,
            position_q4_2025: p?.avg_position ?? null,
            position_q4_2026: c?.avg_position ?? null,
            status: !p ? 'new_in_q4_comparison' : !c ? 'lost_in_q4_comparison' : 'existing'
        };
    }).sort((a, b) => b.click_delta - a.click_delta);
};
const allChanges = { query: [], page: [] };
const annual = { query: [], page: [] };
summary.gscDimensions = {};
for (const site of ['ru', 'en']) {
    annual.query.push(...flatten(site, 'year2026', 'query'));
    annual.page.push(...flatten(site, 'year2026', 'page'));
    allChanges.query.push(...changes(site, 'query'));
    allChanges.page.push(...changes(site, 'page'));
    summary.gscDimensions[site] = {};
    for (const period of ['year2026', 'q4_2026', 'q4_2025']) {
        const rows = source.data[site][period].query;
        const brand = rows.filter(row => isBrand(row.keys[0]));
        const brandClicks = brand.reduce((acc, row) => acc + row.clicks, 0);
        const clicks = rows.reduce((acc, row) => acc + row.clicks, 0);
        const total = period === 'year2026' ? summary.gsc[site].year2026.clicks : summary.gsc[site][period].clicks;
        summary.gscDimensions[site][period] = {
            api_rows: rows.length,
            clicks_in_query_rows: clicks,
            clicks_in_date_only_api: total,
            query_row_coverage_pct: round(clicks * 100 / total),
            brand_clicks: brandClicks,
            nonbrand_clicks: clicks - brandClicks,
            brand_impressions: brand.reduce((acc, row) => acc + row.impressions, 0),
            nonbrand_impressions: rows.reduce((acc, row) => acc + row.impressions, 0) - brand.reduce((acc, row) => acc + row.impressions, 0)
        };
    }
    const cur = summary.gscDimensions[site].q4_2026, prev = summary.gscDimensions[site].q4_2025;
    summary.gscDimensions[site].q4_yoy = { brand_clicks_pct: pct(cur.brand_clicks, prev.brand_clicks), nonbrand_clicks_pct: pct(cur.nonbrand_clicks, prev.nonbrand_clicks), brand_impressions_pct: pct(cur.brand_impressions, prev.brand_impressions), nonbrand_impressions_pct: pct(cur.nonbrand_impressions, prev.nonbrand_impressions) };
}
csv('gsc-queries-2026.csv', annual.query);
csv('gsc-pages-2026.csv', annual.page);
csv('q4-query-changes.csv', allChanges.query);
csv('q4-page-changes.csv', allChanges.page);
summary.dataChecks.gscDimensionApiErrors = source.errors;
fs.writeFileSync(path.join(dir, 'report-summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary.gscDimensions, null, 2));
