require('dotenv').config();
const DatabaseManager = require('/opt/api-automation/core/DatabaseManager');

(async () => {
    const db = new DatabaseManager('annual-cwv-details');
    await db.connect();
    try {
        const pages = (await db.query(`SELECT sm.url page,w.metric_name,to_char(date_trunc('month',w.event_date),'YYYY-MM') mon,SUM(w.metric_value*w.event_count)/NULLIF(SUM(w.event_count),0) weighted_value,SUM(w.event_count) events FROM ga4.web_vitals w JOIN common.site_map sm ON sm.id=w.target_url WHERE w.event_date BETWEEN date '2026-10-01' AND date '2026-12-13' AND w.metric_name IN ('INP','LCP') GROUP BY 1,2,3 HAVING SUM(w.event_count)>=5 ORDER BY 2,3,4 DESC`)).rows;
        const daily = (await db.query(`SELECT w.event_date::text,w.metric_name,SUM(w.metric_value*w.event_count)/NULLIF(SUM(w.event_count),0) weighted_value,SUM(w.event_count) events FROM ga4.web_vitals w WHERE w.event_date BETWEEN date '2026-10-15' AND date '2026-12-13' AND w.metric_name IN ('INP','LCP') GROUP BY 1,2 ORDER BY 2,1`)).rows;
        console.log(JSON.stringify({ pages, daily }));
    } finally {
        await db.disconnect();
    }
})().catch(e => { console.error(e.message); process.exit(1); });
