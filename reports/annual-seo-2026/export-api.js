require('dotenv').config();
const axios = require('axios');
const GoogleAuthManager = require('/opt/api-automation/core/GoogleAuthManager');

const out = { generatedAt: new Date().toISOString(), ga4: {}, metrika: {}, gsc: {}, errors: [] };
const auth = new GoogleAuthManager();
auth.logger.info = () => {};
auth.logger.warn = () => {};
auth.logger.error = () => {};
const originalLog = console.log;
console.log = () => {};
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function retry(fn, label, attempts = 5) {
    for (let i = 1; ; i++) {
        try { return await fn(); }
        catch (e) {
            const status = e.response?.status;
            if (i >= attempts || (status && status !== 429 && status < 500)) {
                out.errors.push({ label, status: status || null, message: e.response?.data?.error?.message || e.message });
                return null;
            }
            await sleep(i * 2000);
        }
    }
}

async function headers() { return auth.getAuthHeaders(); }
async function ga4(site, body) {
    const property = process.env[`GA4_PROPERTY_ID_${site.toUpperCase()}`] || process.env.GA4_PROPERTY_ID;
    const rows = [];
    let offset = 0;
    while (true) {
        const data = await retry(async () => (await axios.post(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, { ...body, limit: 100000, offset }, { headers: await headers(), timeout: 60000 })).data, `ga4 ${site}`);
        if (!data) return null;
        rows.push(...(data.rows || []));
        if ((data.rows || []).length < 100000) return rows;
        offset += 100000;
    }
}
const dim = (...names) => names.map(name => ({ name }));
const met = (...names) => names.map(name => ({ name }));
const hostFilter = (host, organic = true) => organic ? { andGroup: { expressions: [
    { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: host } } },
    { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: 'Organic Search' } } }
] } } : { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: host } } };
const range2026 = [{ startDate: '2026-01-01', endDate: '2026-12-13' }];
const rangeMonthly = [{ startDate: '2025-01-01', endDate: '2026-12-13' }];

async function metrica(site, dimensions) {
    const id = process.env[`YANDEX_METRIKA_COUNTER_ID_${site.toUpperCase()}`] || process.env.YANDEX_METRIKA_COUNTER_ID;
    const host = site === 'ru' ? 'ddos-guard.ru' : 'ddos-guard.net';
    const data = await retry(async () => (await axios.get('https://api-metrica.yandex.net/stat/v1/data', { params: {
        ids: id, date1: '2025-01-01', date2: '2026-12-13', dimensions,
        metrics: 'ym:s:visits,ym:s:users,ym:s:pageviews,ym:s:bounceRate,ym:s:pageDepth,ym:s:avgVisitDurationSeconds',
        filters: `ym:s:lastTrafficSource=='organic' AND ym:s:startURLDomain=='${host}'`,
        accuracy: 'full', lang: 'ru', limit: 100000, offset: 1
    }, headers: { Authorization: `OAuth ${process.env.YANDEX_METRIKA_TOKEN}` }, timeout: 60000 })).data, `metrika ${site}`);
    return data ? { sampled: data.sampled, rows: data.data || [] } : null;
}

async function gsc(site, dimensions, startDate = '2026-01-01', endDate = '2026-12-12') {
    const property = site === 'ru' ? 'sc-domain:ddos-guard.ru' : 'https://ddos-guard.net/';
    const rows = [];
    let startRow = 0;
    while (true) {
        const data = await retry(async () => (await axios.post(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
            startDate, endDate, type: 'web', dataState: 'final', dimensions, rowLimit: 25000, startRow
        }, { headers: await headers(), timeout: 60000 })).data, `gsc ${site} ${dimensions.join(',')}`);
        if (!data) return null;
        rows.push(...(data.rows || []));
        if ((data.rows || []).length < 25000) return rows;
        startRow += 25000;
    }
}

(async () => {
    for (const site of ['ru', 'en']) {
        const host = site === 'ru' ? 'ddos-guard.ru' : 'ddos-guard.net';
        out.ga4[site] = {
            annual2025: await ga4(site, { dateRanges: [{ startDate: '2025-01-01', endDate: '2025-12-13' }], metrics: met('sessions', 'engagedSessions', 'totalUsers', 'newUsers', 'screenPageViews'), dimensionFilter: hostFilter(host) }),
            annual2026: await ga4(site, { dateRanges: range2026, metrics: met('sessions', 'engagedSessions', 'totalUsers', 'newUsers', 'screenPageViews'), dimensionFilter: hostFilter(host) }),
            monthly: await ga4(site, { dateRanges: rangeMonthly, dimensions: dim('yearMonth'), metrics: met('sessions', 'engagedSessions', 'totalUsers', 'newUsers', 'screenPageViews'), dimensionFilter: hostFilter(host), orderBys: [{ dimension: { dimensionName: 'yearMonth' } }] }),
            devices: await ga4(site, { dateRanges: range2026, dimensions: dim('deviceCategory'), metrics: met('sessions', 'engagedSessions', 'totalUsers', 'newUsers'), dimensionFilter: hostFilter(host) }),
            countries: await ga4(site, { dateRanges: range2026, dimensions: dim('country'), metrics: met('sessions', 'engagedSessions', 'totalUsers'), dimensionFilter: hostFilter(host), orderBys: [{ metric: { metricName: 'sessions' }, desc: true }] }),
            keyEventsMonthly: await ga4(site, { dateRanges: range2026, dimensions: dim('yearMonth', 'eventName'), metrics: met('keyEvents'), dimensionFilter: hostFilter(host) }),
            keyEventsChannels: await ga4(site, { dateRanges: range2026, dimensions: dim('sessionDefaultChannelGroup'), metrics: met('sessions', 'keyEvents'), dimensionFilter: hostFilter(host, false) })
        };
        out.metrika[site] = { daily: await metrica(site, 'ym:s:date') };
        const daily = await gsc(site, ['date'], '2025-08-01', '2026-12-12');
        const monthly = {};
        for (const r of daily || []) {
            const m = r.keys[0].slice(0, 7);
            const x = monthly[m] ||= { mon: m, clicks: 0, impressions: 0, weightedPosition: 0, days: 0 };
            x.clicks += r.clicks; x.impressions += r.impressions; x.weightedPosition += (r.position || 0) * r.impressions; x.days++;
        }
        out.gsc[site] = {
            monthly: Object.values(monthly).map(x => ({ ...x, ctr: x.impressions ? x.clicks * 100 / x.impressions : 0, avgPosition: x.impressions ? x.weightedPosition / x.impressions : null })),
            devices: await gsc(site, ['device']),
            countries: await gsc(site, ['country'])
        };
    }
    console.log = originalLog;
    originalLog(JSON.stringify(out));
})().catch(e => {
    console.log = originalLog;
    console.error(e.response?.data || e);
    process.exit(1);
});
