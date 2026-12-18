const fs = require('fs');
const path = require('path');
const dir = __dirname;
const gsc = require('./seo-hypotheses-gsc.json');
const dimensions = require('./gsc-dimensions.json');
const analytics = require('./product-analytics.json');
const db = require('./db-data.json');
const brands = dimensions.brands.map(value => value.toLowerCase());
const isBrand = query => brands.some(brand => query.includes(brand)) || /(?:site:|https?:\/\/|www\.)?\s*ddos-guard\.(?:ru|net)\b/i.test(query) || /(?:^|\s)ddos\s+g(?:\s|$)/i.test(query);
const round = (value, digits = 2) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
const pct = (current, previous) => previous ? (current / previous - 1) * 100 : null;
const aggregate = rows => {
    const clicks = rows.reduce((sum, row) => sum + (row.clicks || 0), 0), impressions = rows.reduce((sum, row) => sum + (row.impressions || 0), 0);
    return { clicks, impressions, ctr_pct: impressions ? clicks * 100 / impressions : null, position: impressions ? rows.reduce((sum, row) => sum + (row.weightedPosition ?? row.position * row.impressions), 0) / impressions : null };
};
const view = a => ({ clicks: a.clicks, impressions: a.impressions, ctr_pct: round(a.ctr_pct, 4), position: round(a.position, 4) });
const periods = { comparison_2025: ['2025-08-13', '2025-12-12'], comparison_2026: ['2026-08-13', '2026-12-12'], q4_2026: ['2026-10-01', '2026-12-12'], l3_pre_2025: ['2025-03-19', '2025-04-15'], l3_post_2025: ['2025-04-16', '2025-05-13'], l3_pre_2026: ['2026-03-19', '2026-04-15'], l3_post_2026: ['2026-04-16', '2026-05-13'], captcha_post_2026: ['2026-09-15', '2026-12-12'] };
const result = { generatedAt: new Date().toISOString(), sourceErrors: [...gsc.errors, ...analytics.errors], gscPages: [], homepageQueries: {}, ga4Pages: [], landingEngines: [], purchasesL3: {} };
for (const site of ['ru', 'en']) for (const page of ['/', '/web-protection', '/network-protection', '/captcha', '/server', '/radar', '/hosting', '/vds-vps', '/migration']) {
    const host = site === 'ru' ? 'ddos-guard.ru' : 'ddos-guard.net';
    const row = { site, page };
    for (const period of ['q4_2025', 'q4_2026']) {
        const rows = (dimensions.data[site][period]?.page || []).filter(value => {
            const pathname = new URL(value.keys[0]).pathname.replace(/\/+$/, '') || '/';
            return pathname === page;
        });
        row[period] = view(aggregate(rows));
    }
    for (const period of ['comparison_2026', 'l3_pre_2026', 'l3_post_2026', 'captcha_post_2026']) {
        const [start, end] = periods[period];
        row[period] = view(aggregate(gsc.dailyTargets.filter(value => value.site === site && value.page === page && value.date >= start && value.date <= end)));
    }
    row.q4_clicks_yoy_pct = round(pct(row.q4_2026.clicks, row.q4_2025.clicks));
    row.q4_impressions_yoy_pct = round(pct(row.q4_2026.impressions, row.q4_2025.impressions));
    result.gscPages.push(row);
}
for (const site of ['ru', 'en']) {
    const periodsByBrand = {};
    for (const period of ['comparison_2025', 'comparison_2026', 'jan_2026', 'nov_2026']) {
        const rows = gsc.queryPage.filter(row => row.period === period && row.site === site && row.page === '/');
        periodsByBrand[period] = {
            all: view(aggregate(rows)), brand: view(aggregate(rows.filter(row => isBrand(row.query)))), nonbrand: view(aggregate(rows.filter(row => !isBrand(row.query))))
        };
    }
    result.homepageQueries[site] = periodsByBrand;
}
const eventSets = {
    '/network-protection': ['l3_trial', 'l3_activate', 'l3_choose_tariff', 'add_to_cart'],
    '/captcha': ['captcha_activate', 'captcha_choose_tariff', 'captcha_tariff', 'add_to_cart', 'contacts'],
    '/server': ['server', 'add_to_cart', 'Задать вопрос (main)'],
    '/hosting': ['hosting', 'add_to_cart'],
    '/vds-vps': ['vds', 'add_to_cart'],
    '/': ['add_to_cart', 'Задать вопрос (main)']
};
for (const site of ['ru', 'en']) for (const page of ['/', '/web-protection', '/network-protection', '/captcha', '/server', '/radar', '/hosting', '/vds-vps', '/migration']) for (const period of Object.keys(periods)) {
    const sessions = analytics.ga4.filter(row => row.site === site && row.page === page && row.period === period && row.kind === 'sessions');
    if (!sessions.length) continue;
    const values = sessions.reduce((acc, row) => acc.map((value, index) => value + row.values[index]), [0, 0, 0, 0]);
    const events = {};
    for (const event of eventSets[page] || []) {
        const rows = analytics.ga4.filter(row => row.site === site && row.page === page && row.period === period && row.kind === 'events' && row.event === event);
        const eventValues = rows.reduce((acc, row) => acc.map((value, index) => value + row.values[index]), [0, 0, 0]);
        events[event] = { sessions_with_event: eventValues[0], key_events: eventValues[1], event_count: eventValues[2], session_rate_pct: values[0] ? round(eventValues[0] * 100 / values[0], 4) : null };
    }
    result.ga4Pages.push({ site, page, period, sessions: values[0], engaged_sessions: values[1], users: values[2], new_users: values[3], engagement_rate_pct: values[0] ? round(values[1] * 100 / values[0]) : null, events });
}
for (const source of ['metrika', 'ga4']) for (const engine of ['Google', 'Yandex']) for (const page of ['/', '/hosting', '/web-protection', '/network-protection', '/captcha', '/server', '/radar']) {
    const rows = analytics.metrikaLanding.filter(row => row.source === source && row.engine === engine && (new URL(row.page).pathname.replace(/\/+$/, '') || '/') === page && ((row.mon >= '2025-08-01' && row.mon <= '2025-11-01') || (row.mon >= '2026-08-01' && row.mon <= '2026-11-01')));
    if (!rows.length) continue;
    for (const year of [2025, 2026]) {
        const selected = rows.filter(row => row.mon.startsWith(String(year)));
        result.landingEngines.push({ source, engine, page, year, months: selected.length, sessions: selected.reduce((sum, row) => sum + row.sessions, 0) });
    }
}
for (const [label, months2025, months2026] of [['apr_may', ['2025-04', '2025-05'], ['2026-04', '2026-05']], ['jan_sep', Array.from({ length: 9 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`), Array.from({ length: 9 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)]]) {
    result.purchasesL3[label] = {};
    for (const [year, months] of [[2025, months2025], [2026, months2026]]) {
        const rows = db.purchasesProducts.filter(row => row.product === 'L3-4' && months.includes(row.mon));
        result.purchasesL3[label][year] = { new_payers: rows.reduce((sum, row) => sum + Number(row.new_payers), 0), revenue_rub: rows.reduce((sum, row) => sum + Number(row.revenue_rub), 0), invoices: rows.reduce((sum, row) => sum + Number(row.invoices), 0) };
    }
}
fs.writeFileSync(path.join(dir, 'product-findings.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ sourceErrors: result.sourceErrors, gscPages: result.gscPages, homepageQueries: result.homepageQueries, ga4L3: result.ga4Pages.filter(row => row.page === '/network-protection'), landingEngines: result.landingEngines.filter(row => row.page === '/hosting'), purchasesL3: result.purchasesL3 }, null, 2));
