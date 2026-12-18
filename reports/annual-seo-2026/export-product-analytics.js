require('dotenv').config();
const axios = require('axios');
const DatabaseManager = require('/opt/api-automation/core/DatabaseManager');
const GoogleAuthManager = require('/opt/api-automation/core/GoogleAuthManager');
const auth = new GoogleAuthManager();
auth.logger.info = () => {};
auth.logger.warn = () => {};
auth.logger.error = () => {};
const log = console.log;
console.log = () => {};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const out = { generatedAt: new Date().toISOString(), metrikaLanding: [], ga4: [], errors: [] };
const periods = {
    comparison_2025: ['2025-08-13', '2025-12-12'], comparison_2026: ['2026-08-13', '2026-12-12'],
    q4_2025: ['2025-10-01', '2025-12-12'], q4_2026: ['2026-10-01', '2026-12-12'],
    l3_pre_2025: ['2025-03-19', '2025-04-15'], l3_post_2025: ['2025-04-16', '2025-05-13'],
    l3_pre_2026: ['2026-03-19', '2026-04-15'], l3_post_2026: ['2026-04-16', '2026-05-13'],
    captcha_post_2026: ['2026-09-15', '2026-12-12']
};
const targetPath = pathname => pathname === '/' || /^\/(?:web-protection|network-protection|radar|migration|captcha|server|hosting|vds-vps)(?:\/)?$/.test(pathname);
const dim = (...names) => names.map(name => ({ name }));
const met = (...names) => names.map(name => ({ name }));
const hostFilter = host => ({ andGroup: { expressions: [
    { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: host } } },
    { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: 'Organic Search' } } }
] } });
async function ga4(site, period, body, label) {
    const property = process.env[`GA4_PROPERTY_ID_${site.toUpperCase()}`] || process.env.GA4_PROPERTY_ID;
    let offset = 0;
    const rows = [];
    while (true) {
        let data;
        for (let attempt = 1; ; attempt++) {
            try {
                data = (await axios.post(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, { ...body, limit: 100000, offset }, { headers: await auth.getAuthHeaders(), timeout: 60000 })).data;
                break;
            } catch (error) {
                const status = error.response?.status;
                if (attempt >= 5 || (status && status !== 429 && status < 500)) throw error;
                await sleep(attempt * 2000);
            }
        }
        const batch = data.rows || [];
        rows.push(...batch);
        if (batch.length < 100000) return rows;
        offset += 100000;
    }
}
(async () => {
    const db = new DatabaseManager('product-analytics');
    await db.connect();
    try {
        out.metrikaLanding = (await db.query(`SELECT source,site,to_char(month,'YYYY-MM-DD') mon,page,engine,SUM(sessions)::int sessions FROM reports.traffic_organic_landing WHERE month BETWEEN date '2025-01-01' AND date '2026-11-01' AND (page ~ '^https://ddos-guard\\.(ru|net)(/|$)' OR page ~ '^https://ddos-guard\\.(ru|net)/(web-protection|network-protection|radar|migration|captcha|server|hosting|vds-vps)/?$') GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5`)).rows;
        for (const site of ['ru', 'en']) {
            const host = site === 'ru' ? 'ddos-guard.ru' : 'ddos-guard.net';
            for (const [period, [startDate, endDate]] of Object.entries(periods)) {
                if (period.endsWith('2025') && site === 'en') continue;
                for (const kind of ['sessions', 'events']) {
                    const label = `${site} ${period} ${kind}`;
                    try {
                        const body = kind === 'sessions'
                            ? { dateRanges: [{ startDate, endDate }], dimensions: dim('landingPage'), metrics: met('sessions', 'engagedSessions', 'totalUsers', 'newUsers'), dimensionFilter: hostFilter(host) }
                            : { dateRanges: [{ startDate, endDate }], dimensions: dim('landingPage', 'eventName'), metrics: met('sessions', 'keyEvents', 'eventCount'), dimensionFilter: hostFilter(host) };
                        const rows = await ga4(site, period, body, label);
                        for (const row of rows) {
                            const rawPage = row.dimensionValues[0].value;
                            const pathname = rawPage.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
                            if (!targetPath(pathname)) continue;
                            out.ga4.push({ site, period, kind, page: pathname, event: kind === 'events' ? row.dimensionValues[1].value : null, values: row.metricValues.map(value => Number(value.value)) });
                        }
                    } catch (error) {
                        out.errors.push({ label, status: error.response?.status || null, message: error.response?.data?.error?.message || error.message });
                    }
                }
            }
        }
        console.log = log;
        log(JSON.stringify(out));
    } finally { await db.disconnect(); }
})().catch(error => { console.log = log; console.error(error.response?.data || error); process.exit(1); });
