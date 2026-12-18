const fs = require('fs');
const path = require('path');

const dir = __dirname;
const db = require('./db-data.json');
const api = require('./api-data.json');
const yoy = require('./yoy-data.json');
const topvisor = require('./topvisor-data.json');
const cwvDetails = require('./cwv-details.json');

db.topvisorMonthly = topvisor.monthly;
db.topvisorSnapshots = topvisor.snapshots;
db.topvisorMapping = topvisor.mapping;
db.cwvDetails = cwvDetails;
fs.writeFileSync(path.join(dir, 'db-data.json'), JSON.stringify(db));

const n = x => Number(x || 0);
const sum = (rows, field) => rows.reduce((acc, row) => acc + n(row[field]), 0);
const round = (x, digits = 2) => Number.isFinite(x) ? Number(x.toFixed(digits)) : null;
const pct = (current, previous) => previous ? (current / previous - 1) * 100 : null;
const ga4rows = rows => (rows || []).map(r => ({ keys: (r.dimensionValues || []).map(x => x.value), values: r.metricValues.map(x => n(x.value)) }));
const csv = (name, rows) => {
    if (!rows.length) return;
    const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
    const quote = value => {
        if (value === null || value === undefined) return '';
        const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
        return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(path.join(dir, name), '﻿' + [keys.join(';'), ...rows.map(row => keys.map(key => quote(row[key])).join(';'))].join('\r\n'));
};

const traffic = [];
for (const site of ['ru', 'en']) {
    for (const row of ga4rows(api.ga4[site].monthly)) {
        const [sessions, engagedSessions, users, newUsers, pageviews] = row.values;
        traffic.push({ source: 'ga4', site, month: `${row.keys[0].slice(0, 4)}-${row.keys[0].slice(4)}`, sessions, engaged_sessions: engagedSessions, users, new_users: newUsers, pageviews, partial_month: row.keys[0] === '202612' ? 'through_12-13' : '' });
    }
    const months = {};
    for (const row of api.metrika[site].daily.rows) {
        const date = row.dimensions[0].name;
        const mon = date.slice(0, 7);
        const x = months[mon] ||= { source: 'metrika', site, month: mon, visits: 0, user_days: 0, pageviews: 0, days: 0, partial_month: mon === '2026-12' ? 'through_12-13' : '' };
        x.visits += n(row.metrics[0]); x.user_days += n(row.metrics[1]); x.pageviews += n(row.metrics[2]); x.days++;
    }
    traffic.push(...Object.values(months));
}
traffic.sort((a, b) => `${a.source}${a.site}${a.month}`.localeCompare(`${b.source}${b.site}${b.month}`));
csv('monthly-traffic.csv', traffic);
csv('monthly-search-engines.csv', yoy.engines.map(r => {
    const previous = yoy.engines.find(x => x.source === r.source && x.site === r.site && x.engine === r.engine && x.yr === r.yr - 1);
    return { ...r, yoy_sessions_pct: previous ? round(pct(n(r.sessions), n(previous.sessions))) : null };
}));

const gscMonthly = [];
for (const site of ['ru', 'en']) for (const r of api.gsc[site].monthly) gscMonthly.push({ site, month: r.mon, days: r.days, clicks: r.clicks, impressions: r.impressions, ctr_pct: round(r.ctr, 4), avg_position: round(r.avgPosition, 4), partial_month: r.mon === '2025-12' || r.mon === '2026-12' ? 'through_12-12' : '' });
csv('monthly-gsc.csv', gscMonthly);
csv('gsc-queries-2026.csv', db.gscQueries);
csv('gsc-pages-2026.csv', db.gscPages);
csv('q4-query-changes.csv', db.queryQ4);
csv('q4-page-changes.csv', db.pageQ4);
csv('topvisor-snapshots.csv', db.topvisorSnapshots);
csv('topvisor-monthly.csv', db.topvisorMonthly.map(r => ({ ...r, keywords_note: 'keyword-day observations, not unique keywords' })));
csv('topvisor-mapping.csv', db.topvisorMapping);
csv('purchases-monthly.csv', db.purchases);
csv('purchases-products-monthly.csv', db.purchasesProducts);
csv('web-vitals-monthly.csv', db.webVitalsMonthly);
csv('web-vitals-pages.csv', cwvDetails.pages);
csv('events-2026.csv', db.notes);
csv('google-updates-2026.csv', db.googleUpdates);
csv('gsc-active-urls.csv', db.activeUrls);
csv('ga4-devices-2026.csv', ['ru', 'en'].flatMap(site => ga4rows(api.ga4[site].devices).map(r => ({ site, device: r.keys[0], sessions: r.values[0], engaged_sessions: r.values[1], users: r.values[2], new_users: r.values[3] }))));
csv('ga4-countries-2026.csv', ['ru', 'en'].flatMap(site => ga4rows(api.ga4[site].countries).map(r => ({ site, country: r.keys[0], sessions: r.values[0], engaged_sessions: r.values[1], users: r.values[2] }))));
csv('gsc-devices-2026.csv', ['ru', 'en'].flatMap(site => (api.gsc[site].devices || []).map(r => ({ site, device: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr_pct: round(r.ctr * 100, 4), avg_position: round(r.position, 4) }))));
csv('gsc-countries-2026.csv', ['ru', 'en'].flatMap(site => (api.gsc[site].countries || []).map(r => ({ site, country_code: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr_pct: round(r.ctr * 100, 4), avg_position: round(r.position, 4) }))));
csv('ga4-key-events-monthly.csv', ['ru', 'en'].flatMap(site => ga4rows(api.ga4[site].keyEventsMonthly).map(r => ({ site, month: `${r.keys[0].slice(0, 4)}-${r.keys[0].slice(4)}`, event: r.keys[1], key_events: r.values[0] }))));
csv('ga4-key-events-channels.csv', ['ru', 'en'].flatMap(site => ga4rows(api.ga4[site].keyEventsChannels).map(r => ({ site, channel: r.keys[0], sessions: r.values[0], key_events: r.values[1], key_events_per_100_sessions: round(r.values[1] * 100 / r.values[0], 2) }))));

const summary = { generatedAt: new Date().toISOString(), traffic: {}, metrikaBehavior: {}, gsc: {}, purchases: {}, ga4Events: {}, topvisor: {} };
for (const r of yoy.organic) summary.traffic[`${r.source}_${r.site}_${r.yr}`] = { sessions: n(r.sessions), user_days: n(r.user_days), new_users: n(r.new_users), pageviews: n(r.pageviews), days: n(r.days) };
for (const site of ['ru', 'en']) {
    for (const year of [2025, 2026]) {
        const a = ga4rows(api.ga4[site][`annual${year}`])[0];
        summary.traffic[`ga4_direct_${site}_${year}`] = { sessions: a.values[0], engaged_sessions: a.values[1], users: a.values[2], new_users: a.values[3], pageviews: a.values[4], engagement_rate_pct: round(a.values[1] * 100 / a.values[0]) };
        const rows = api.metrika[site].daily.rows.filter(r => {
            const d = r.dimensions[0].name;
            return d >= `${year}-01-01` && d <= `${year}-12-13`;
        });
        const visits = sum(rows.map(r => ({ visits: r.metrics[0] })), 'visits');
        summary.metrikaBehavior[`${site}_${year}`] = { visits, bounce_rate_pct: round(rows.reduce((a, r) => a + n(r.metrics[0]) * n(r.metrics[3]), 0) / visits), page_depth: round(rows.reduce((a, r) => a + n(r.metrics[0]) * n(r.metrics[4]), 0) / visits), avg_visit_duration_seconds: round(rows.reduce((a, r) => a + n(r.metrics[0]) * n(r.metrics[5]), 0) / visits) };
    }
    const current = api.gsc[site].monthly.filter(r => r.mon >= '2026-01');
    const q4cur = current.filter(r => r.mon >= '2026-10');
    const q4prev = api.gsc[site].monthly.filter(r => r.mon >= '2025-10' && r.mon <= '2025-12');
    const agg = rows => ({ clicks: sum(rows, 'clicks'), impressions: sum(rows, 'impressions'), ctr_pct: round(sum(rows, 'clicks') * 100 / sum(rows, 'impressions'), 4), avg_position: round(sum(rows, 'weightedPosition') / sum(rows, 'impressions'), 4) });
    summary.gsc[site] = { year2026: agg(current), q4_2026: agg(q4cur), q4_2025: agg(q4prev) };
    summary.gsc[site].q4_yoy = { clicks_pct: round(pct(summary.gsc[site].q4_2026.clicks, summary.gsc[site].q4_2025.clicks)), impressions_pct: round(pct(summary.gsc[site].q4_2026.impressions, summary.gsc[site].q4_2025.impressions)) };
    const events = ga4rows(api.ga4[site].keyEventsChannels);
    summary.ga4Events[site] = Object.fromEntries(events.map(r => [r.keys[0], { sessions: r.values[0], key_events: r.values[1], per_100_sessions: round(r.values[1] * 100 / r.values[0]) }]));
}
for (const year of [2025, 2026]) {
    const rows = db.purchases.filter(r => r.mon >= `${year}-01` && r.mon <= `${year}-09`);
    summary.purchases[year] = { new_payers_total: sum(rows, 'new_payers_total'), new_payers_organic: sum(rows, 'new_payers_organic'), revenue_organic_rub: round(sum(rows, 'revenue_organic_rub')), invoices_organic: sum(rows, 'invoices_organic') };
}
summary.purchases.yoy = { new_payers_total_pct: round(pct(summary.purchases[2026].new_payers_total, summary.purchases[2025].new_payers_total)), new_payers_organic_pct: round(pct(summary.purchases[2026].new_payers_organic, summary.purchases[2025].new_payers_organic)), revenue_organic_pct: round(pct(summary.purchases[2026].revenue_organic_rub, summary.purchases[2025].revenue_organic_rub)), invoices_organic_pct: round(pct(summary.purchases[2026].invoices_organic, summary.purchases[2025].invoices_organic)) };
summary.purchases.products2026 = Object.values(db.purchasesProducts.filter(r => r.mon >= '2026-01' && r.mon <= '2026-09').reduce((acc, r) => {
    const x = acc[r.product] ||= { product: r.product, new_payers: 0, revenue_rub: 0, invoices: 0 };
    x.new_payers += n(r.new_payers); x.revenue_rub += n(r.revenue_rub); x.invoices += n(r.invoices); return acc;
}, {})).sort((a, b) => b.revenue_rub - a.revenue_rub);
summary.topvisor.october = db.topvisorSnapshots.filter(r => r.event_date === '2026-10-10' || r.event_date === '2025-10-10');
summary.dataChecks = { apiErrors: api.errors, notes: db.notes.length, googleUpdates: db.googleUpdates.length, gscQueries: db.gscQueries.length, gscPages: db.gscPages.length, topvisorMapping: db.topvisorMapping.length, cwvNovemberInp: db.webVitalsMonthly.find(r => r.mon === '2026-11' && r.metric_name === 'INP')?.weighted_value };
fs.writeFileSync(path.join(dir, 'report-summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
