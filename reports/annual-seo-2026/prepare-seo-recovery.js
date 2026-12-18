const fs = require('fs');
const path = require('path');
const dir = __dirname;
const daily = require('./seo-recovery-daily.json');
const monthly = require('./gsc-page-groups-2026.json');
const round = (value, digits = 2) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
const day = date => new Date(`${date}T00:00:00Z`);
const iso = date => date.toISOString().slice(0, 10);
const addDays = (date, count) => { const result = day(date); result.setUTCDate(result.getUTCDate() + count); return iso(result); };
const aggregate = rows => {
    const clicks = rows.reduce((acc, row) => acc + row.clicks, 0);
    const impressions = rows.reduce((acc, row) => acc + row.impressions, 0);
    const weightedPosition = rows.reduce((acc, row) => acc + (row.weightedPosition || 0), 0);
    return { clicks, impressions, ctr_pct: impressions ? round(clicks * 100 / impressions, 4) : null, avg_position: impressions ? round(weightedPosition / impressions, 4) : null };
};
const publications = {
    '/blog/kiberbezopasnost': '2026-10-29',
    '/blog/zashita-ot-ddos-atak-besplatno-chto-mozhet-predlozhit-rynok': '2026-11-06',
    '/blog/stoimost-zashchiti-ot-ddos-atak': '2026-11-06',
    '/blog/chto-delat-pri-ddos-atake': '2026-11-11',
    '/blog/dns-server': '2026-11-23'
};
const articles = [];
for (const [page, published] of Object.entries(publications)) {
    const beforeStart = addDays(published, -28);
    const beforeEnd = addDays(published, -1);
    const afterEnd = addDays(published, 27) < '2026-12-12' ? addDays(published, 27) : '2026-12-12';
    const rows = daily.articles.filter(row => row.page === page);
    const beforeRows = rows.filter(row => row.date >= beforeStart && row.date <= beforeEnd);
    const afterRows = rows.filter(row => row.date >= published && row.date <= afterEnd);
    const beforeDays = Math.round((day(beforeEnd) - day(beforeStart)) / 86400000) + 1;
    const afterDays = Math.round((day(afterEnd) - day(published)) / 86400000) + 1;
    const before = aggregate(beforeRows), after = aggregate(afterRows);
    articles.push({
        page, published, beforeStart, beforeEnd, afterStart: published, afterEnd, beforeDays, afterDays,
        before_clicks_per_day: round(before.clicks / beforeDays, 4), after_clicks_per_day: round(after.clicks / afterDays, 4),
        clicks_change_pct: before.clicks ? round(((after.clicks / afterDays) / (before.clicks / beforeDays) - 1) * 100) : null,
        before_impressions_per_day: round(before.impressions / beforeDays, 4), after_impressions_per_day: round(after.impressions / afterDays, 4),
        impressions_change_pct: before.impressions ? round(((after.impressions / afterDays) / (before.impressions / beforeDays) - 1) * 100) : null,
        before_ctr_pct: before.ctr_pct, after_ctr_pct: after.ctr_pct,
        ctr_change_pp: before.ctr_pct !== null && after.ctr_pct !== null ? round(after.ctr_pct - before.ctr_pct, 4) : null,
        before_position: before.avg_position, after_position: after.avg_position,
        position_change: before.avg_position !== null && after.avg_position !== null ? round(after.avg_position - before.avg_position) : null,
        before, after
    });
}
const monthlyCombined = [];
for (const month of [...new Set(monthly.months.map(row => row.month))]) {
    for (const group of ['main', 'knowledge', 'blog']) {
        const parts = monthly.months.filter(row => row.month === month && row.group === group);
        monthlyCombined.push({ month, group, days: parts[0].days, ...aggregate(parts) });
    }
}
const totals = monthlyCombined.filter(row => ['2026-01', '2026-09', '2026-10', '2026-11', '2026-12'].includes(row.month)).map(row => ({ ...row, clicks_per_day: round(row.clicks / row.days, 4), impressions_per_day: round(row.impressions / row.days, 4) }));
const recovery = [];
for (const group of ['blog', 'total']) {
    const pick = month => {
        const rows = group === 'total' ? monthly.months.filter(row => row.month === month) : monthly.months.filter(row => row.month === month && row.group === group);
        const days = rows[0].days;
        const values = aggregate(rows);
        return { days, ...values, clicks_per_day: values.clicks / days, impressions_per_day: values.impressions / days };
    };
    const jan = pick('2026-01'), nov = pick('2026-11'), dec = pick('2026-12');
    for (const metric of ['impressions_per_day', 'clicks_per_day']) {
        const decline = jan[metric] - nov[metric];
        const restored = dec[metric] - nov[metric];
        recovery.push({ group, metric, jan: round(jan[metric], 4), nov: round(nov[metric], 4), dec: round(dec[metric], 4), decline_to_nov: round(decline, 4), decline_pct: round((nov[metric] / jan[metric] - 1) * 100), dec_vs_nov_pct: round(restored / nov[metric] * 100), recovery_of_decline_pct: round(restored / decline * 100) });
    }
}
const result = { generatedAt: new Date().toISOString(), sourceErrors: daily.errors, articles, recovery, monthlyCombined: totals };
fs.writeFileSync(path.join(dir, 'seo-recovery-analysis.json'), JSON.stringify(result, null, 2));
fs.writeFileSync(path.join(dir, 'optimized-articles-gsc.csv'), '﻿' + Object.keys(articles[0]).filter(key => typeof articles[0][key] !== 'object').join(';') + '\r\n' + articles.map(row => Object.keys(row).filter(key => typeof row[key] !== 'object').map(key => row[key]).join(';')).join('\r\n'));
console.log(JSON.stringify(result, null, 2));
