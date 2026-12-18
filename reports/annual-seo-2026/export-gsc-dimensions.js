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

async function query(property, body, label) {
    const rows = [];
    let startRow = 0;
    while (true) {
        let response;
        for (let attempt = 1; ; attempt++) {
            try {
                response = await axios.post(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, { ...body, startRow }, { headers: await auth.getAuthHeaders(), timeout: 60000 });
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

(async () => {
    const db = new DatabaseManager('annual-gsc-dimensions');
    await db.connect();
    try {
        const brands = (await db.query('SELECT keyword FROM common.brand_keywords')).rows.map(row => row.keyword);
        const out = { generatedAt: new Date().toISOString(), brands, data: {}, errors: [] };
        const periods = { year2026: ['2026-01-01', '2026-12-12'], q4_2026: ['2026-10-01', '2026-12-12'], q4_2025: ['2025-10-01', '2025-12-12'] };
        for (const site of ['ru', 'en']) {
            const property = site === 'ru' ? 'sc-domain:ddos-guard.ru' : 'https://ddos-guard.net/';
            out.data[site] = {};
            for (const [period, [startDate, endDate]] of Object.entries(periods)) {
                out.data[site][period] = {};
                for (const dimension of ['query', 'page']) {
                    const label = `${site} ${period} ${dimension}`;
                    try {
                        out.data[site][period][dimension] = await query(property, { startDate, endDate, type: 'web', dataState: 'final', dimensions: [dimension], rowLimit: 25000 }, label);
                    } catch (error) {
                        out.errors.push({ label, status: error.response?.status || null, message: error.response?.data?.error?.message || error.message });
                        out.data[site][period][dimension] = [];
                    }
                }
            }
        }
        console.log = log;
        log(JSON.stringify(out));
    } finally {
        await db.disconnect();
    }
})().catch(error => { console.log = log; console.error(error.response?.data || error); process.exit(1); });
