require('dotenv').config();
const axios = require('axios');
const GoogleAuthManager = require('/opt/api-automation/core/GoogleAuthManager');
const auth = new GoogleAuthManager();
auth.logger.info = () => {};
auth.logger.warn = () => {};
auth.logger.error = () => {};
const log = console.log;
console.log = () => {};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const out = { generatedAt: new Date().toISOString(), dailyGroups: [], dailyTargets: [], queryPage: [], errors: [] };
const targetPath = pathname => pathname === '/' || /^\/(?:web-protection|network-protection|radar|migration|captcha|server|hosting|vds-vps)(?:\/)?$/.test(pathname);
const groupFor = pathname => {
    if (/^\/blog(?:\/|$)/.test(pathname)) return 'blog';
    if (/^\/(?:tutorials|terms|technologies|osi-model)(?:\/|$)/.test(pathname)) return 'knowledge';
    return 'main';
};
async function query(site, body, label) {
    const property = site === 'ru' ? 'sc-domain:ddos-guard.ru' : 'https://ddos-guard.net/';
    const rows = [];
    let startRow = 0;
    while (true) {
        let response;
        for (let attempt = 1; ; attempt++) {
            try {
                response = await axios.post(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, { ...body, type: 'web', dataState: 'final', rowLimit: 25000, startRow }, { headers: await auth.getAuthHeaders(), timeout: 60000 });
                break;
            } catch (error) {
                const status = error.response?.status;
                if (attempt >= 5 || (status && status !== 429 && status < 500)) throw error;
                await sleep(attempt * 2000);
            }
        }
        const batch = response.data.rows || [];
        rows.push(...batch);
        if (batch.length < 25000) return rows;
        startRow += 25000;
    }
}
const monthRanges = [
    ['2026-01-01', '2026-01-31'], ['2026-02-01', '2026-02-28'], ['2026-03-01', '2026-03-31'],
    ['2026-04-01', '2026-04-30'], ['2026-05-01', '2026-05-31'], ['2026-06-01', '2026-06-30'],
    ['2026-07-01', '2026-07-31'], ['2026-08-01', '2026-08-31'], ['2026-09-01', '2026-09-30'],
    ['2026-10-01', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-12']
];
const comparisonPeriods = {
    comparison_2025: ['2025-08-13', '2025-12-12'],
    comparison_2026: ['2026-08-13', '2026-12-12'],
    jan_2026: ['2026-01-01', '2026-01-31'],
    nov_2026: ['2026-11-01', '2026-11-30']
};
(async () => {
    for (const site of ['ru', 'en']) {
        const host = site === 'ru' ? 'ddos-guard.ru' : 'ddos-guard.net';
        const groups = {};
        const targets = {};
        for (const [startDate, endDate] of monthRanges) {
            const label = `${site} daily ${startDate}`;
            try {
                const rows = await query(site, { startDate, endDate, dimensions: ['date', 'page'] }, label);
                for (const row of rows) {
                    const url = new URL(row.keys[1]);
                    if (url.hostname !== host) continue;
                    const date = row.keys[0], pathname = url.pathname, group = groupFor(pathname);
                    const g = groups[`${date}|${group}`] ||= { site, date, group, clicks: 0, impressions: 0, weightedPosition: 0 };
                    g.clicks += row.clicks; g.impressions += row.impressions; g.weightedPosition += row.position * row.impressions;
                    if (targetPath(pathname)) {
                        const t = targets[`${date}|${pathname}`] ||= { site, date, page: pathname, clicks: 0, impressions: 0, weightedPosition: 0 };
                        t.clicks += row.clicks; t.impressions += row.impressions; t.weightedPosition += row.position * row.impressions;
                    }
                }
            } catch (error) {
                out.errors.push({ label, status: error.response?.status || null, message: error.response?.data?.error?.message || error.message });
            }
        }
        out.dailyGroups.push(...Object.values(groups));
        out.dailyTargets.push(...Object.values(targets));
        for (const [period, [startDate, endDate]] of Object.entries(comparisonPeriods)) {
            const label = `${site} ${period} query-page`;
            try {
                const rows = await query(site, { startDate, endDate, dimensions: ['query', 'page'] }, label);
                for (const row of rows) {
                    const url = new URL(row.keys[1]);
                    if (url.hostname !== host) continue;
                    if (site === 'en' && !targetPath(url.pathname)) continue;
                    out.queryPage.push({ period, site, query: row.keys[0].trim().toLowerCase().replace(/\s+/g, ' '), page: url.pathname, group: groupFor(url.pathname), clicks: row.clicks, impressions: row.impressions, weightedPosition: row.position * row.impressions });
                }
            } catch (error) {
                out.errors.push({ label, status: error.response?.status || null, message: error.response?.data?.error?.message || error.message });
            }
        }
    }
    console.log = log;
    log(JSON.stringify(out));
})().catch(error => { console.log = log; console.error(error.response?.data || error); process.exit(1); });
