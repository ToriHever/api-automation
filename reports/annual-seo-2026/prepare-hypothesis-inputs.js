const fs = require('fs');
const path = require('path');

const dir = __dirname;
const brands = require('./gsc-dimensions.json').brands.map(value => value.toLowerCase());
const files = {
    l7: 'C:/Users/DDGWindows/Downloads/ddos-guard.ru-Performance-on-Search-2026-12-14 - Запросы.csv',
    hosting: 'C:/Users/DDGWindows/Downloads/ddos-guard.ru-Performance-on-Search-2026-12-14 - Запросы (1).csv'
};

function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (char === '"') {
            if (quoted && text[i + 1] === '"') { field += '"'; i++; }
            else quoted = !quoted;
        } else if (char === ',' && !quoted) {
            row.push(field); field = '';
        } else if ((char === '\n' || char === '\r') && !quoted) {
            if (char === '\r' && text[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.some(value => value !== '')) rows.push(row);
            row = [];
        } else field += char;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows;
}
const number = value => Number(String(value || 0).replace('%', '').replace(/\s/g, '').replace(',', '.')) || 0;
const normalize = value => value.trim().toLowerCase().replace(/\s+/g, ' ');
const isBrand = query => brands.some(brand => query.includes(brand)) || /(?:site:|https?:\/\/|www\.)?\s*ddos-guard\.(?:ru|net)\b/i.test(query) || /(?:^|\s)ddos\s+g(?:\s|$)/i.test(query);
const result = { generatedAt: new Date().toISOString(), comparison: { current: ['2026-08-13', '2026-12-13'], previous: ['2025-08-13', '2025-12-13'] }, groups: {}, errors: [] };
for (const [group, file] of Object.entries(files)) {
    try {
        const rows = parseCsv(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        const data = rows.slice(1).filter(row => row[0]).map(row => ({
            query: normalize(row[0]), original_query: row[0], brand: isBrand(normalize(row[0])),
            clicks_current: number(row[1]), clicks_previous: number(row[2]),
            impressions_current: number(row[3]), impressions_previous: number(row[4]),
            ctr_current_pct: number(row[5]), ctr_previous_pct: number(row[6]),
            position_current: number(row[7]), position_previous: number(row[8])
        }));
        result.groups[group] = { sourceFile: file, rows: data };
    } catch (error) {
        result.errors.push({ group, message: error.message });
    }
}
fs.writeFileSync(path.join(dir, 'hypothesis-query-seeds.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ errors: result.errors, groups: Object.fromEntries(Object.entries(result.groups).map(([group, value]) => [group, {
    rows: value.rows.length,
    brandRows: value.rows.filter(row => row.brand).length,
    nonbrandRows: value.rows.filter(row => !row.brand).length,
    clicksCurrent: value.rows.reduce((sum, row) => sum + row.clicks_current, 0),
    clicksPrevious: value.rows.reduce((sum, row) => sum + row.clicks_previous, 0),
    impressionsCurrent: value.rows.reduce((sum, row) => sum + row.impressions_current, 0),
    impressionsPrevious: value.rows.reduce((sum, row) => sum + row.impressions_previous, 0)
}])) }, null, 2));
