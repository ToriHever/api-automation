const fs = require('fs');
const path = require('path');
const dir = __dirname;
const data = { 2025: require('./seo-recovery-daily-2025.json'), 2026: require('./seo-recovery-daily.json') };
const previous = require('./seo-recovery-analysis.json');
const round = (value, digits = 2) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
const aggregate = rows => {
    const clicks = rows.reduce((acc, row) => acc + row.clicks, 0);
    const impressions = rows.reduce((acc, row) => acc + row.impressions, 0);
    const weightedPosition = rows.reduce((acc, row) => acc + (row.weightedPosition || 0), 0);
    return { clicks, impressions, ctr_pct: impressions ? clicks * 100 / impressions : null, avg_position: impressions ? weightedPosition / impressions : null };
};
const periods = [
    { key: 'sep', start: '09-01', end: '09-30', days: 30 },
    { key: 'oct', start: '10-01', end: '10-31', days: 31 },
    { key: 'nov', start: '11-01', end: '11-30', days: 30 },
    { key: 'dec_1_12', start: '12-01', end: '12-12', days: 12 }
];
const monthly = [];
for (const group of ['blog', 'knowledge', 'main', 'total']) {
    for (const period of periods) {
        const values = {};
        for (const year of [2025, 2026]) {
            const rows = data[year].daily.filter(row => (group === 'total' || row.group === group) && row.date >= `${year}-${period.start}` && row.date <= `${year}-${period.end}`);
            const a = aggregate(rows);
            values[year] = { ...a, clicks_per_day: a.clicks / period.days, impressions_per_day: a.impressions / period.days };
        }
        monthly.push({
            group, period: period.key,
            clicks_2025: round(values[2025].clicks_per_day, 4), clicks_2026: round(values[2026].clicks_per_day, 4),
            clicks_yoy_pct: round((values[2026].clicks_per_day / values[2025].clicks_per_day - 1) * 100),
            impressions_2025: round(values[2025].impressions_per_day, 4), impressions_2026: round(values[2026].impressions_per_day, 4),
            impressions_yoy_pct: round((values[2026].impressions_per_day / values[2025].impressions_per_day - 1) * 100),
            ctr_2025_pct: round(values[2025].ctr_pct, 4), ctr_2026_pct: round(values[2026].ctr_pct, 4),
            ctr_yoy_pp: round(values[2026].ctr_pct - values[2025].ctr_pct, 4),
            position_2025: round(values[2025].avg_position), position_2026: round(values[2026].avg_position),
            position_yoy_change: round(values[2026].avg_position - values[2025].avg_position),
            seasonal_dec_vs_nov_clicks_pct: period.key === 'dec_1_12' ? round(((values[2026].clicks_per_day / monthly.find(row => row.group === group && row.period === 'nov').clicks_2026) / (values[2025].clicks_per_day / monthly.find(row => row.group === group && row.period === 'nov').clicks_2025) - 1) * 100) : null,
            seasonal_dec_vs_nov_impressions_pct: period.key === 'dec_1_12' ? round(((values[2026].impressions_per_day / monthly.find(row => row.group === group && row.period === 'nov').impressions_2026) / (values[2025].impressions_per_day / monthly.find(row => row.group === group && row.period === 'nov').impressions_2025) - 1) * 100) : null
        });
    }
}
const articles = [];
const rawArticles = [];
for (const current of previous.articles) {
    const values = {};
    for (const year of [2025, 2026]) {
        const before = aggregate(data[year].articles.filter(row => row.page === current.page && row.date >= current.beforeStart.replace('2026', String(year)) && row.date <= current.beforeEnd.replace('2026', String(year))));
        const after = aggregate(data[year].articles.filter(row => row.page === current.page && row.date >= current.published.replace('2026', String(year)) && row.date <= current.afterEnd.replace('2026', String(year))));
        values[year] = {
            clicks: { before: before.clicks / 28, after: after.clicks / current.afterDays },
            impressions: { before: before.impressions / 28, after: after.impressions / current.afterDays }
        };
    }
    rawArticles.push(values);
    articles.push({
        page: current.page,
        clicks_before_2025: round(values[2025].clicks.before, 4), clicks_after_2025: round(values[2025].clicks.after, 4),
        clicks_change_2025_pct: round((values[2025].clicks.after / values[2025].clicks.before - 1) * 100),
        clicks_change_2026_pct: round((values[2026].clicks.after / values[2026].clicks.before - 1) * 100),
        clicks_seasonally_adjusted_pct: round(((values[2026].clicks.after / values[2026].clicks.before) / (values[2025].clicks.after / values[2025].clicks.before) - 1) * 100),
        impressions_before_2025: round(values[2025].impressions.before, 4), impressions_after_2025: round(values[2025].impressions.after, 4),
        impressions_change_2025_pct: round((values[2025].impressions.after / values[2025].impressions.before - 1) * 100),
        impressions_change_2026_pct: round((values[2026].impressions.after / values[2026].impressions.before - 1) * 100),
        impressions_seasonally_adjusted_pct: round(((values[2026].impressions.after / values[2026].impressions.before) / (values[2025].impressions.after / values[2025].impressions.before) - 1) * 100)
    });
}
const combined = {};
for (const metric of ['clicks', 'impressions']) {
    const before26 = rawArticles.reduce((acc, row) => acc + row[2026][metric].before, 0);
    const after26 = rawArticles.reduce((acc, row) => acc + row[2026][metric].after, 0);
    const before25 = rawArticles.reduce((acc, row) => acc + row[2025][metric].before, 0);
    const after25 = rawArticles.reduce((acc, row) => acc + row[2025][metric].after, 0);
    combined[metric] = { before_2025: round(before25, 4), after_2025: round(after25, 4), before_2026: round(before26, 4), after_2026: round(after26, 4), seasonally_adjusted_pct: round(((after26 / before26) / (after25 / before25) - 1) * 100) };
}
const result = { generatedAt: new Date().toISOString(), monthly, articles, combined };
fs.writeFileSync(path.join(dir, 'seasonality-adjusted-analysis.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
