require('dotenv').config();
const DatabaseManager = require('/opt/api-automation/core/DatabaseManager');
(async () => {
    const db = new DatabaseManager('annual-yoy');
    await db.connect();
    try {
        const out = {};
        out.organic = (await db.query(`SELECT source,site,EXTRACT(year FROM event_date)::int AS yr,SUM(sessions) sessions,SUM(users) user_days,SUM(new_users) new_users,SUM(pageviews) pageviews,COUNT(DISTINCT event_date) days FROM reports.traffic_daily WHERE (event_date BETWEEN date '2025-01-01' AND date '2025-12-13' OR event_date BETWEEN date '2026-01-01' AND date '2026-12-13') AND channel IN ('Organic Search','Переходы из поисковых систем') GROUP BY 1,2,3 ORDER BY 1,2,3`)).rows;
        out.engines = (await db.query(`SELECT source,site,engine,EXTRACT(year FROM event_date)::int AS yr,SUM(sessions) sessions,COUNT(DISTINCT event_date) days FROM reports.traffic_organic_engine WHERE (event_date BETWEEN date '2025-01-01' AND date '2025-12-13' OR event_date BETWEEN date '2026-01-01' AND date '2026-12-13') GROUP BY 1,2,3,4 ORDER BY 1,2,3,4`)).rows;
        out.channels = (await db.query(`SELECT source,site,channel,EXTRACT(year FROM event_date)::int AS yr,SUM(sessions) sessions FROM reports.traffic_daily WHERE (event_date BETWEEN date '2025-01-01' AND date '2025-12-13' OR event_date BETWEEN date '2026-01-01' AND date '2026-12-13') GROUP BY 1,2,3,4 ORDER BY 1,2,3,4`)).rows;
        console.log(JSON.stringify(out));
    } finally { await db.disconnect(); }
})().catch(e => { console.error(e.message); process.exit(1); });
