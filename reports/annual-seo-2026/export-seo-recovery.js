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
const targets = [
    '/blog/chto-delat-pri-ddos-atake',
    '/blog/zashita-ot-ddos-atak-besplatno-chto-mozhet-predlozhit-rynok',
    '/blog/stoimost-zashchiti-ot-ddos-atak',
    '/blog/dns-server',
    '/blog/kiberbezopasnost'
];
const out = { generatedAt: new Date().toISOString(), daily: [], articles: [], errors: [] };
function groupFor(pathname) {
    if (/^\/blog(?:\/|$)/.test(pathname)) return 'blog';
    if (/^\/(?:tutorials|terms|technologies|osi-model)(?:\/|$)/.test(pathname)) return 'knowledge';
    return 'main';
}
(async () => {
    for (const site of ['ru', 'en']) {
        const property = site === 'ru' ? 'sc-domain:ddos-guard.ru' : 'https://ddos-guard.net/';
        const host = site === 'ru' ? 'ddos-guard.ru' : 'ddos-guard.net';
        const groups = {};
        const articles = {};
        let startRow = 0;
        try {
            while (true) {
                let response;
                for (let attempt = 1; ; attempt++) {
                    try {
                        response = await axios.post(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
                            startDate: `${process.env.REPORT_YEAR || '2026'}-08-01`, endDate: `${process.env.REPORT_YEAR || '2026'}-12-12`, type: 'web', dataState: 'final', dimensions: ['date', 'page'], rowLimit: 25000, startRow
                        }, { headers: await auth.getAuthHeaders(), timeout: 60000 });
                        break;
                    } catch (error) {
                        const status = error.response?.status;
                        if (attempt >= 5 || (status && status !== 429 && status < 500)) throw error;
                        await sleep(attempt * 2000);
                    }
                }
                const rows = response.data.rows || [];
                for (const row of rows) {
                    const url = new URL(row.keys[1]);
                    if (url.hostname !== host) continue;
                    const date = row.keys[0];
                    const group = groupFor(url.pathname);
                    const x = groups[`${date}|${group}`] ||= { site, date, group, clicks: 0, impressions: 0, weightedPosition: 0 };
                    x.clicks += row.clicks;
                    x.impressions += row.impressions;
                    x.weightedPosition += row.position * row.impressions;
                    if (site === 'ru' && targets.includes(url.pathname)) {
                        const a = articles[`${date}|${url.pathname}`] ||= { date, page: url.pathname, clicks: 0, impressions: 0, weightedPosition: 0 };
                        a.clicks += row.clicks;
                        a.impressions += row.impressions;
                        a.weightedPosition += row.position * row.impressions;
                    }
                }
                if (rows.length < 25000) break;
                startRow += 25000;
            }
        } catch (error) {
            out.errors.push({ site, status: error.response?.status || null, message: error.response?.data?.error?.message || error.message });
        }
        out.daily.push(...Object.values(groups));
        out.articles.push(...Object.values(articles));
    }
    console.log = log;
    log(JSON.stringify(out));
})().catch(error => { console.log = log; console.error(error.response?.data || error); process.exit(1); });
