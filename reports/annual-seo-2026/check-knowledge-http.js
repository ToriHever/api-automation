const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const source = require('./knowledge-pages-monthly-2026.json');
const urls = [...new Set(source.rows.map(row => row.page))].sort();

function request(url) {
    return new Promise(resolve => {
        const client = url.startsWith('https:') ? https : http;
        const req = client.get(url, { headers: { 'User-Agent': 'AnnualSEOAudit/1.0', Accept: 'text/html' }, timeout: 15000 }, response => {
            const result = { status: response.statusCode, location: response.headers.location || null };
            response.destroy();
            resolve(result);
        });
        req.on('timeout', () => { req.destroy(new Error('timeout')); });
        req.on('error', error => resolve({ status: null, error: error.message }));
    });
}

async function check(url) {
    const chain = [];
    let current = url;
    for (let step = 0; step < 6; step++) {
        const result = await request(current);
        chain.push({ url: current, ...result });
        if (!result.status || result.status < 300 || result.status >= 400 || !result.location) break;
        current = new URL(result.location, current).href;
    }
    return { page: url, initial_status: chain[0].status, final_status: chain[chain.length - 1].status, final_url: current, chain };
}

(async () => {
    const results = [];
    let cursor = 0;
    async function worker() {
        while (cursor < urls.length) {
            const index = cursor++;
            results[index] = await check(urls[index]);
        }
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    const out = { generatedAt: new Date().toISOString(), count: results.length, results };
    fs.writeFileSync(path.join(__dirname, 'knowledge-http-statuses.json'), JSON.stringify(out, null, 2));
    const counts = {};
    for (const row of results) {
        const key = `${row.initial_status || 'ERR'}->${row.final_status || 'ERR'}`;
        counts[key] = (counts[key] || 0) + 1;
    }
    console.log(JSON.stringify({ count: results.length, counts, failures: results.filter(row => row.initial_status !== 200 || row.final_status !== 200) }, null, 2));
})().catch(error => { console.error(error); process.exit(1); });
