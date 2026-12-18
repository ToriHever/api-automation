const fs = require('fs');
const path = require('path');
const dir = __dirname;
const gsc = require('./seo-hypotheses-gsc.json');
const previousDaily = require('./seo-recovery-daily-2025.json').daily;
const seeds = require('./hypothesis-query-seeds.json');
const brands = require('./gsc-dimensions.json').brands.map(value => value.toLowerCase());
const round = (value, digits = 2) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
const pct = (current, previous) => previous ? (current / previous - 1) * 100 : null;
const isBrand = query => brands.some(brand => query.includes(brand)) || /(?:site:|https?:\/\/|www\.)?\s*ddos-guard\.(?:ru|net)\b/i.test(query) || /(?:^|\s)ddos\s+g(?:\s|$)/i.test(query);
const aggregate = rows => {
    const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
    const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
    const weightedPosition = rows.reduce((sum, row) => sum + (row.weightedPosition || 0), 0);
    return { clicks, impressions, ctr_pct: impressions ? clicks * 100 / impressions : null, position: impressions ? weightedPosition / impressions : null };
};
const metricView = value => ({ clicks: value.clicks, impressions: value.impressions, ctr_pct: round(value.ctr_pct, 4), position: round(value.position, 4) });
const periodDates = {
    comparison_2025: ['2025-08-13', '2025-12-12'], comparison_2026: ['2026-08-13', '2026-12-12'],
    jan_2026: ['2026-01-01', '2026-01-31'], nov_2026: ['2026-11-01', '2026-11-30']
};
function fullPeriod(site, period) {
    const [start, end] = periodDates[period];
    const source = period.endsWith('2025') ? previousDaily : gsc.dailyGroups;
    return aggregate(source.filter(row => row.site === site && row.date >= start && row.date <= end));
}
const result = { generatedAt: new Date().toISOString(), sourceErrors: [...gsc.errors, ...seeds.errors], mainCtrDecomposition: [], april: [], composition: [], queryGroups: {} };

for (const site of ['ru', 'en', 'combined']) {
    for (const group of ['main', 'knowledge', 'blog', 'total']) {
        const select = period => gsc.dailyGroups.filter(row => (site === 'combined' || row.site === site) && (group === 'total' || row.group === group) && row.date >= periodDates[period][0] && row.date <= periodDates[period][1]);
        const before = aggregate(select('jan_2026')), after = aggregate(select('nov_2026'));
        const ctr0 = before.ctr_pct / 100, ctr1 = after.ctr_pct / 100;
        result.mainCtrDecomposition.push({ site, group, jan: metricView(before), nov: metricView(after), clicks_change_pct: round(pct(after.clicks, before.clicks)), impressions_change_pct: round(pct(after.impressions, before.impressions)), click_delta: after.clicks - before.clicks, impressions_effect_clicks: round((after.impressions - before.impressions) * ctr0), ctr_effect_clicks: round(after.impressions * (ctr1 - ctr0)) });
    }
}

const aprilWindows = {
    mar_2026: ['2026-03-01', '2026-03-31'], apr_2026: ['2026-04-01', '2026-04-30'], may_2026: ['2026-05-01', '2026-05-31'], jun_2026: ['2026-06-01', '2026-06-30'],
    baseline_mar1_26: ['2026-03-01', '2026-03-26'], core_mar27_apr15: ['2026-03-27', '2026-04-15'], post_nuxt_apr16_may13: ['2026-04-16', '2026-05-13'],
    pre_may_apr23_may20: ['2026-04-23', '2026-05-20'], may_update_may21_jun2: ['2026-05-21', '2026-06-02']
};
for (const site of ['ru', 'en']) for (const group of ['main', 'knowledge', 'blog', 'total']) for (const [window, [start, end]] of Object.entries(aprilWindows)) {
    const rows = gsc.dailyGroups.filter(row => row.site === site && (group === 'total' || row.group === group) && row.date >= start && row.date <= end);
    const days = Math.round((new Date(end) - new Date(start)) / 86400000) + 1;
    const a = aggregate(rows);
    result.april.push({ site, group, window, start, end, days, clicks: a.clicks, impressions: a.impressions, clicks_per_day: round(a.clicks / days, 4), impressions_per_day: round(a.impressions / days, 4), ctr_pct: round(a.ctr_pct, 4), position: round(a.position, 4) });
}

function queryMap(period, site, group) {
    const map = new Map();
    for (const row of gsc.queryPage.filter(row => row.period === period && row.site === site && (group === 'all' || row.group === group))) {
        const key = `${row.query}|${row.page}`;
        const current = map.get(key) || { query: row.query, page: row.page, clicks: 0, impressions: 0, weightedPosition: 0 };
        current.clicks += row.clicks; current.impressions += row.impressions; current.weightedPosition += row.weightedPosition;
        map.set(key, current);
    }
    return map;
}
function composition(site, group, beforePeriod, afterPeriod, label) {
    const before = queryMap(beforePeriod, site, group), after = queryMap(afterPeriod, site, group);
    const common = [], lost = [], added = [];
    for (const [key, value] of before) (after.has(key) ? common : lost).push([key, value, after.get(key)]);
    for (const [key, value] of after) if (!before.has(key)) added.push([key, null, value]);
    const commonBefore = aggregate(common.map(([, value]) => value));
    const commonAfter = aggregate(common.map(([, , value]) => value));
    const lostAgg = aggregate(lost.map(([, value]) => value)), addedAgg = aggregate(added.map(([, , value]) => value));
    let fixedWeight = 0, fixedWeightImpressions = 0, fixedPositionBefore = 0, fixedPositionAfter = 0;
    for (const [, b, a] of common) {
        const weight = (b.impressions + a.impressions) / 2;
        fixedWeight += weight;
        fixedWeightImpressions += weight;
        fixedPositionBefore += (b.weightedPosition / b.impressions) * weight;
        fixedPositionAfter += (a.weightedPosition / a.impressions) * weight;
    }
    const allBefore = aggregate([...before.values()]), allAfter = aggregate([...after.values()]);
    const brandBefore = aggregate([...before.values()].filter(row => isBrand(row.query)));
    const brandAfter = aggregate([...after.values()].filter(row => isBrand(row.query)));
    const fullBefore = fullPeriod(site, beforePeriod), fullAfter = fullPeriod(site, afterPeriod);
    return {
        label, site, group, beforePeriod, afterPeriod,
        queryRowsBefore: before.size, queryRowsAfter: after.size, commonRows: common.length,
        coverage_before: { clicks_pct: round(allBefore.clicks * 100 / fullBefore.clicks), impressions_pct: round(allBefore.impressions * 100 / fullBefore.impressions) },
        coverage_after: { clicks_pct: round(allAfter.clicks * 100 / fullAfter.clicks), impressions_pct: round(allAfter.impressions * 100 / fullAfter.impressions) },
        all_before: metricView(allBefore), all_after: metricView(allAfter),
        common_before: metricView(commonBefore), common_after: metricView(commonAfter),
        fixed_weight_position_before: round(fixedPositionBefore / fixedWeight, 4), fixed_weight_position_after: round(fixedPositionAfter / fixedWeight, 4),
        lost: {...metricView(lostAgg), share_impressions_above_20_pct: round(lost.filter(([, row]) => row.weightedPosition / row.impressions > 20).reduce((sum, [, row]) => sum + row.impressions, 0) * 100 / lostAgg.impressions)},
        added: {...metricView(addedAgg), share_impressions_above_20_pct: round(added.filter(([, , row]) => row.weightedPosition / row.impressions > 20).reduce((sum, [, , row]) => sum + row.impressions, 0) * 100 / addedAgg.impressions)},
        brand_impressions_share_before_pct: round(brandBefore.impressions * 100 / allBefore.impressions), brand_impressions_share_after_pct: round(brandAfter.impressions * 100 / allAfter.impressions),
        brand_clicks_share_before_pct: round(brandBefore.clicks * 100 / allBefore.clicks), brand_clicks_share_after_pct: round(brandAfter.clicks * 100 / allAfter.clicks)
    };
}
result.composition.push(composition('ru', 'all', 'comparison_2025', 'comparison_2026', 'aug_dec_yoy'));
result.composition.push(composition('ru', 'main', 'comparison_2025', 'comparison_2026', 'aug_dec_yoy'));
result.composition.push(composition('ru', 'all', 'jan_2026', 'nov_2026', 'jan_nov'));
result.composition.push(composition('ru', 'main', 'jan_2026', 'nov_2026', 'jan_nov'));

function analyzeQueryGroup(groupName) {
    const groupSeeds = seeds.groups[groupName].rows;
    const target = groupName === 'l7' ? '/web-protection' : '/hosting';
    const summary = [];
    for (const brand of [false, true]) {
        const selected = groupSeeds.filter(row => row.brand === brand);
        const querySet = new Set(selected.map(row => row.query));
        const periods = {};
        for (const period of ['comparison_2025', 'comparison_2026']) {
            const rows = gsc.queryPage.filter(row => row.period === period && row.site === 'ru' && querySet.has(row.query));
            const targetRows = rows.filter(row => row.page === target);
            periods[period] = { total: aggregate(rows), target: aggregate(targetRows), other: aggregate(rows.filter(row => row.page !== target)), rows };
        }
        summary.push({ brand, seedRows: selected.length, before: { total: metricView(periods.comparison_2025.total), target: metricView(periods.comparison_2025.target), other: metricView(periods.comparison_2025.other) }, after: { total: metricView(periods.comparison_2026.total), target: metricView(periods.comparison_2026.target), other: metricView(periods.comparison_2026.other) }, total_impressions_change_pct: round(pct(periods.comparison_2026.total.impressions, periods.comparison_2025.total.impressions)), total_clicks_change_pct: round(pct(periods.comparison_2026.total.clicks, periods.comparison_2025.total.clicks)), target_impressions_change_pct: round(pct(periods.comparison_2026.target.impressions, periods.comparison_2025.target.impressions)), target_clicks_change_pct: round(pct(periods.comparison_2026.target.clicks, periods.comparison_2025.target.clicks)) });
    }
    const querySet = new Set(groupSeeds.map(row => row.query));
    const recipientMap = new Map(), queryChanges = [];
    for (const query of querySet) {
        const rows = {};
        for (const period of ['comparison_2025', 'comparison_2026']) rows[period] = gsc.queryPage.filter(row => row.period === period && row.site === 'ru' && row.query === query);
        const before = aggregate(rows.comparison_2025), after = aggregate(rows.comparison_2026);
        const targetBefore = aggregate(rows.comparison_2025.filter(row => row.page === target)), targetAfter = aggregate(rows.comparison_2026.filter(row => row.page === target));
        const otherBefore = aggregate(rows.comparison_2025.filter(row => row.page !== target)), otherAfter = aggregate(rows.comparison_2026.filter(row => row.page !== target));
        const targetLoss = targetBefore.impressions - targetAfter.impressions;
        let status = 'not_target_loss';
        if (targetLoss > 0) {
            if (after.impressions < before.impressions) status = otherAfter.impressions > otherBefore.impressions ? 'mixed_site_loss_with_redistribution' : 'site_loss';
            else if (otherAfter.impressions > otherBefore.impressions) status = 'redistribution';
            else status = 'composition_change';
        }
        queryChanges.push({ query, brand: isBrand(query), status, before_impressions: before.impressions, after_impressions: after.impressions, target_before_impressions: targetBefore.impressions, target_after_impressions: targetAfter.impressions, other_before_impressions: otherBefore.impressions, other_after_impressions: otherAfter.impressions, before_clicks: before.clicks, after_clicks: after.clicks });
        for (const period of ['comparison_2025', 'comparison_2026']) for (const row of rows[period]) {
            const key = row.page;
            const value = recipientMap.get(key) || { page: key, before_clicks: 0, after_clicks: 0, before_impressions: 0, after_impressions: 0 };
            const suffix = period === 'comparison_2025' ? 'before' : 'after';
            value[`${suffix}_clicks`] += row.clicks; value[`${suffix}_impressions`] += row.impressions;
            recipientMap.set(key, value);
        }
    }
    const recipients = [...recipientMap.values()].map(row => ({ ...row, click_delta: row.after_clicks - row.before_clicks, impression_delta: row.after_impressions - row.before_impressions })).sort((a, b) => b.impression_delta - a.impression_delta);
    const statuses = {};
    for (const row of queryChanges) {
        const x = statuses[row.status] ||= { queries: 0, before_impressions: 0, after_impressions: 0, target_before_impressions: 0, target_after_impressions: 0, other_before_impressions: 0, other_after_impressions: 0 };
        for (const key of Object.keys(x)) x[key] += key === 'queries' ? 1 : row[key];
    }
    return { targetPage: target, summary, statuses, topRecipients: recipients.slice(0, 12), topRecipientLosses: recipients.slice(-12).reverse(), topQueryLosses: queryChanges.sort((a, b) => (a.after_impressions - a.before_impressions) - (b.after_impressions - b.before_impressions)).slice(0, 30) };
}
for (const groupName of ['l7', 'hosting']) result.queryGroups[groupName] = analyzeQueryGroup(groupName);
fs.writeFileSync(path.join(dir, 'gsc-hypothesis-findings.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ sourceErrors: result.sourceErrors, mainCtrDecomposition: result.mainCtrDecomposition.filter(row => row.site === 'combined'), composition: result.composition, queryGroups: Object.fromEntries(Object.entries(result.queryGroups).map(([key, value]) => [key, { summary: value.summary, statuses: value.statuses, topRecipients: value.topRecipients.slice(0, 6) }])) }, null, 2));
