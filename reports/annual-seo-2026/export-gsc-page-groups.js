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
const out = { generatedAt: new Date().toISOString(), months: [], errors: [] };

function groupFor(rawUrl) {
    const pathname = new URL(rawUrl).pathname;
    if (/^\/blog(?:\/|$)/.test(pathname)) return 'blog';
    if (/^\/(?:tutorials|terms|technologies|osi-model)(?:\/|$)/.test(pathname)) return 'knowledge';
    return 'main';
}

async function loadMonth(site, month, startDate, endDate) {
    const property = site === 'ru' ? 'sc-domain:ddos-guard.ru' : 'https://ddos-guard.net/';
    const host = site === 'ru' ? 'ddos-guard.ru' : 'ddos-guard.net';
    const groups = {};
    let rowsRead = 0;
    let startRow = 0;
    while (true) {
        let response;
        for (let attempt = 1; ; attempt++) {
            try {
                response = await axios.post(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
                    startDate, endDate, type: 'web', dataState: 'final', dimensions: ['date', 'page'], rowLimit: 25000, startRow
                }, { headers: await auth.getAuthHeaders(), timeout: 60000 });
                break;
            } catch (error) {
                const status = error.response?.status;
                if (attempt >= 5 || (status && status !== 429 && status < 500)) throw error;
                await sleep(attempt * 2000);
            }
        }
        const rows = response.data.rows || [];
        rowsRead += rows.length;
        for (const row of rows) {
            const url = new URL(row.keys[1]);
            if (url.hostname !== host) continue;
            const date = row.keys[0];
            const group = groupFor(row.keys[1]);
            const x = groups[group] ||= {};
            const d = x[date] ||= { clicks: 0, impressions: 0 };
            d.clicks += row.clicks;
            d.impressions += row.impressions;
        }
        if (rows.length < 25000) break;
        startRow += 25000;
    }
    for (const group of ['main', 'knowledge', 'blog']) {
        const days = Object.values(groups[group] || {});
        out.months.push({
            site, month, group, startDate, endDate,
            days: days.length,
            clicks: days.reduce((acc, row) => acc + row.clicks, 0),
            impressions: days.reduce((acc, row) => acc + row.impressions, 0),
            rowsRead
        });
    }
}

(async () => {
    for (const site of ['ru', 'en']) {
        for (let month = 1; month <= 12; month++) {
            const mon = `2026-${String(month).padStart(2, '0')}`;
            const startDate = `${mon}-01`;
            const endDate = month === 12 ? '2026-12-12' : new Date(Date.UTC(2026, month, 0)).toISOString().slice(0, 10);
            try {
                await loadMonth(site, mon, startDate, endDate);
            } catch (error) {
                out.errors.push({ site, month: mon, status: error.response?.status || null, message: error.response?.data?.error?.message || error.message });
            }
        }
    }
    console.log = log;
    log(JSON.stringify(out));
})().catch(error => { console.log = log; console.error(error.response?.data || error); process.exit(1); });
