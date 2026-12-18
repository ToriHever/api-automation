const fs = require('fs');
const path = require('path');
const dir = __dirname;
const source = require('./gsc-page-groups-2026.json');
const round = (value, digits = 2) => Number(value.toFixed(digits));
const rows = [...source.months];
for (const month of [...new Set(rows.map(row => row.month))]) {
    for (const group of ['main', 'knowledge', 'blog']) {
        const parts = rows.filter(row => row.month === month && row.group === group);
        rows.push({
            site: 'combined', month, group,
            startDate: parts[0].startDate, endDate: parts[0].endDate,
            days: parts[0].days,
            clicks: parts.reduce((acc, row) => acc + row.clicks, 0),
            impressions: parts.reduce((acc, row) => acc + row.impressions, 0)
        });
    }
}
for (const site of ['ru', 'en', 'combined']) {
    for (const month of [...new Set(rows.map(row => row.month))]) {
        const parts = rows.filter(row => row.site === site && row.month === month);
        rows.push({
            site, month, group: 'total',
            startDate: parts[0].startDate, endDate: parts[0].endDate,
            days: parts[0].days,
            clicks: parts.reduce((acc, row) => acc + row.clicks, 0),
            impressions: parts.reduce((acc, row) => acc + row.impressions, 0)
        });
    }
}
const daily = rows.map(row => ({
    ...row,
    clicks_per_day: round(row.clicks / row.days, 4),
    impressions_per_day: round(row.impressions / row.days, 4),
    ctr_pct: round(row.clicks * 100 / row.impressions, 4)
}));
const csv = [ 'site;month;group;start_date;end_date;days;clicks;impressions;clicks_per_day;impressions_per_day;ctr_pct',
    ...daily.map(row => [row.site, row.month, row.group, row.startDate, row.endDate, row.days, row.clicks, row.impressions, row.clicks_per_day, row.impressions_per_day, row.ctr_pct].join(';'))
].join('\r\n');
fs.writeFileSync(path.join(dir, 'gsc-page-groups-monthly-2026.csv'), '﻿' + csv);
const comparisons = [];
for (const site of ['combined', 'ru', 'en']) {
    for (const group of ['main', 'knowledge', 'blog', 'total']) {
        const jan = daily.find(row => row.site === site && row.group === group && row.month === '2026-01');
        const nov = daily.find(row => row.site === site && row.group === group && row.month === '2026-11');
        const dec = daily.find(row => row.site === site && row.group === group && row.month === '2026-12');
        const change = (current, baseline) => round((current / baseline - 1) * 100);
        const monthly = (current, baseline) => round((Math.pow(current / baseline, 1 / 10) - 1) * 100);
        comparisons.push({
            site, group,
            jan_impressions_per_day: jan.impressions_per_day,
            nov_impressions_per_day: nov.impressions_per_day,
            dec_impressions_per_day: dec.impressions_per_day,
            jan_nov_impressions_change_pct: change(nov.impressions_per_day, jan.impressions_per_day),
            jan_dec_impressions_change_pct: change(dec.impressions_per_day, jan.impressions_per_day),
            jan_nov_impressions_cagr_pct: monthly(nov.impressions_per_day, jan.impressions_per_day),
            jan_clicks_per_day: jan.clicks_per_day,
            nov_clicks_per_day: nov.clicks_per_day,
            dec_clicks_per_day: dec.clicks_per_day,
            jan_nov_clicks_change_pct: change(nov.clicks_per_day, jan.clicks_per_day),
            jan_dec_clicks_change_pct: change(dec.clicks_per_day, jan.clicks_per_day),
            jan_nov_clicks_cagr_pct: monthly(nov.clicks_per_day, jan.clicks_per_day)
        });
    }
}
const result = { generatedAt: new Date().toISOString(), sourceErrors: source.errors, comparisons };
fs.writeFileSync(path.join(dir, 'gsc-page-groups-summary.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
