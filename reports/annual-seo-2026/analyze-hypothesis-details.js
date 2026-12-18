const fs = require('fs');
const path = require('path');
const gsc = require('./seo-hypotheses-gsc.json');
const dimensions = require('./gsc-dimensions.json');
const products = require('./product-findings.json');
const analytics = require('./product-analytics.json');
const aprilTraffic = require('./april-traffic.json').rows;
const brands = dimensions.brands.map(value => value.toLowerCase());
const isBrand = query => brands.some(brand => query.includes(brand)) || /(?:site:|https?:\/\/|www\.)?\s*ddos-guard\.(?:ru|net)\b/i.test(query) || /(?:^|\s)ddos\s+g(?:\s|$)/i.test(query);
const round = (value, digits = 2) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
const pct = (current, previous) => previous ? round((current / previous - 1) * 100) : null;
const aggregate = rows => {
    const clicks = rows.reduce((sum, row) => sum + (row.clicks || 0), 0);
    const impressions = rows.reduce((sum, row) => sum + (row.impressions || 0), 0);
    const weightedPosition = rows.reduce((sum, row) => sum + (row.weightedPosition ?? row.position * row.impressions), 0);
    return { clicks, impressions, ctr_pct: impressions ? round(clicks * 100 / impressions, 4) : null, position: impressions ? round(weightedPosition / impressions, 4) : null };
};
const comparison = (before, after) => ({ before, after, clicks_change_pct: pct(after.clicks, before.clicks), impressions_change_pct: pct(after.impressions, before.impressions), ctr_change_pp: round(after.ctr_pct - before.ctr_pct, 4), position_change: round(after.position - before.position, 4) });
const result = { generatedAt: new Date().toISOString(), fixedNonbrandPairs: [], fixedPairPages: {}, aprilSeasonality: [], aprilWindows: [], homepageCoverage: {}, productMonthly: {}, hostingEngines: {}, ga4Comparisons: [] };

function queryMap(period, site, group) {
    const map = new Map();
    for (const row of gsc.queryPage.filter(row => row.period === period && row.site === site && row.group === group && !isBrand(row.query))) {
        const key = `${row.query}|${row.page}`;
        const current = map.get(key) || { query: row.query, page: row.page, rows: [] };
        current.rows.push(row);
        map.set(key, current);
    }
    return map;
}
for (const [label, beforePeriod, afterPeriod] of [['jan_nov', 'jan_2026', 'nov_2026'], ['aug_dec_yoy', 'comparison_2025', 'comparison_2026']]) {
    const before = queryMap(beforePeriod, 'ru', 'main'), after = queryMap(afterPeriod, 'ru', 'main');
    const common = [...before.keys()].filter(key => after.has(key));
    const lost = [...before.keys()].filter(key => !after.has(key));
    const added = [...after.keys()].filter(key => !before.has(key));
    const select = (map, keys) => keys.flatMap(key => map.get(key).rows);
    const beforeRows = select(before, common), afterRows = select(after, common);
    result.fixedNonbrandPairs.push({ label, group: 'main', pairs: common.length, ...comparison(aggregate(beforeRows), aggregate(afterRows)), all_before: aggregate([...before.values()].flatMap(value => value.rows)), all_after: aggregate([...after.values()].flatMap(value => value.rows)), lost_pairs: lost.length, lost: aggregate(select(before, lost)), added_pairs: added.length, added: aggregate(select(after, added)) });
    const pages = [...new Set([...beforeRows, ...afterRows].map(row => row.page))].map(page => {
        const b = aggregate(beforeRows.filter(row => row.page === page)), a = aggregate(afterRows.filter(row => row.page === page));
        return { page, ...comparison(b, a), click_delta: a.clicks - b.clicks, impression_delta: a.impressions - b.impressions };
    }).sort((a, b) => b.click_delta - a.click_delta);
    result.fixedPairPages[label] = pages;
}
for (const site of ['ru', 'en']) {
    const page = products.gscPages.find(row => row.site === site && row.page === '/');
    const queries = products.homepageQueries[site];
    result.homepageCoverage[site] = {};
    for (const period of ['comparison_2025', 'comparison_2026']) {
        const full = period === 'comparison_2026' ? page[period] : null;
        result.homepageCoverage[site][period] = { full, query: queries[period].all, clicks_coverage_pct: full ? round(queries[period].all.clicks * 100 / full.clicks) : null, impressions_coverage_pct: full ? round(queries[period].all.impressions * 100 / full.impressions) : null, brand_clicks_share_pct: round(queries[period].brand.clicks * 100 / queries[period].all.clicks), brand_impressions_share_pct: round(queries[period].brand.impressions * 100 / queries[period].all.impressions) };
    }
}

const windows = {
    mar: ['03-01', '03-31'], apr: ['04-01', '04-30'], may: ['05-01', '05-31'], jun: ['06-01', '06-30'],
    baseline_mar1_26: ['03-01', '03-26'], core_mar27_apr15: ['03-27', '04-15'], post_nuxt_apr16_may13: ['04-16', '05-13'],
    pre_may_apr23_may20: ['04-23', '05-20'], may_update_may21_jun2: ['05-21', '06-02']
};
for (const source of ['ga4', 'metrika']) for (const site of ['ru', 'en']) for (const [label, [start, end]] of Object.entries(windows)) {
    const row = { source, site, engine: 'Google', window: label };
    for (const year of [2025, 2026]) {
        const selected = aprilTraffic.filter(value => value.source === source && value.site === site && value.engine === 'Google' && value.event_date >= `${year}-${start}` && value.event_date <= `${year}-${end}`);
        const days = Math.round((new Date(`${year}-${end}`) - new Date(`${year}-${start}`)) / 86400000) + 1;
        const sessions = selected.reduce((sum, value) => sum + value.sessions, 0);
        row[year] = { sessions, observed_days: selected.length, calendar_days: days, sessions_per_day: round(sessions / days, 4) };
    }
    row.yoy_sessions_per_day_pct = pct(row[2026].sessions_per_day, row[2025].sessions_per_day);
    (['mar', 'apr', 'may', 'jun'].includes(label) ? result.aprilSeasonality : result.aprilWindows).push(row);
}

for (const page of ['/', '/network-protection', '/captcha', '/server', '/radar', '/hosting']) {
    result.productMonthly[page] = {};
    for (const site of ['ru', 'en']) {
        const rows = gsc.dailyTargets.filter(row => row.site === site && row.page === page);
        result.productMonthly[page][site] = [...new Set(rows.map(row => row.date.slice(0, 7)))].sort().map(month => ({ month, ...aggregate(rows.filter(row => row.date.startsWith(month))) }));
    }
}
for (const source of ['metrika', 'ga4']) {
    result.hostingEngines[source] = {};
    for (const engine of ['Google', 'Yandex']) {
        const rows = analytics.metrikaLanding.filter(row => row.source === source && row.engine === engine && (new URL(row.page).pathname.replace(/\/+$/, '') || '/') === '/hosting' && ((row.mon >= '2025-08-01' && row.mon <= '2025-11-01') || (row.mon >= '2026-08-01' && row.mon <= '2026-11-01')));
        result.hostingEngines[source][engine] = {};
        for (const year of [2025, 2026]) result.hostingEngines[source][engine][year] = rows.filter(row => row.mon.startsWith(String(year))).map(row => ({ month: row.mon.slice(0, 7), sessions: row.sessions }));
    }
}
for (const site of ['ru', 'en']) for (const page of ['/', '/network-protection', '/captcha', '/server', '/radar']) {
    const rows = products.ga4Pages.filter(row => row.site === site && row.page === page);
    for (const [label, beforePeriod, afterPeriod] of [['aug_dec_yoy', 'comparison_2025', 'comparison_2026'], ['l3_pre_post_2025', 'l3_pre_2025', 'l3_post_2025'], ['l3_pre_post_2026', 'l3_pre_2026', 'l3_post_2026']]) {
        const before = rows.find(row => row.period === beforePeriod), after = rows.find(row => row.period === afterPeriod);
        if (!before || !after) continue;
        const events = {};
        for (const event of new Set([...Object.keys(before.events), ...Object.keys(after.events)])) {
            const b = before.events[event]?.sessions_with_event || 0, a = after.events[event]?.sessions_with_event || 0;
            events[event] = { before_sessions: b, after_sessions: a, before_rate_pct: before.events[event]?.session_rate_pct ?? 0, after_rate_pct: after.events[event]?.session_rate_pct ?? 0, change_pct: pct(a, b) };
        }
        result.ga4Comparisons.push({ site, page, label, before_period: beforePeriod, after_period: afterPeriod, before_sessions: before.sessions, after_sessions: after.sessions, sessions_change_pct: pct(after.sessions, before.sessions), before_engagement_pct: before.engagement_rate_pct, after_engagement_pct: after.engagement_rate_pct, events });
    }
}
fs.writeFileSync(path.join(__dirname, 'hypothesis-details.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ fixedNonbrandPairs: result.fixedNonbrandPairs, fixedPairPages: Object.fromEntries(Object.entries(result.fixedPairPages).map(([key, rows]) => [key, rows.slice(0, 10)])), homepageCoverage: result.homepageCoverage, aprilSeasonality: result.aprilSeasonality, aprilWindows: result.aprilWindows.filter(row => row.source === 'ga4' && row.site === 'ru'), productMonthly: { captcha: result.productMonthly['/captcha'], radar: result.productMonthly['/radar'] } }, null, 2));
