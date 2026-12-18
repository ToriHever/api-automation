require('dotenv').config();
const DatabaseManager = require('/opt/api-automation/core/DatabaseManager');
(async () => {
    const db = new DatabaseManager('annual-topvisor');
    await db.connect();
    try {
        const join = `FROM topvisor.positions p JOIN common.dim_projects_engines m ON m.id=p.project_engine_id JOIN topvisor.dim_projects dp ON dp.id=m.topvisor_project_id::int JOIN topvisor.dim_project_regions r ON r.id=m.topvisor_region_id::int JOIN topvisor.dim_searchers ds ON ds.id=r.searcher_id`;
        const out = {};
        out.monthly = (await db.query(`SELECT to_char(date_trunc('month',p.event_date),'YYYY-MM') mon,dp.name project,ds.name engine,COUNT(*) keywords,COUNT(p.position) positioned,COUNT(*) FILTER(WHERE p.position<=3) top3,COUNT(*) FILTER(WHERE p.position<=10) top10,COUNT(*) FILTER(WHERE p.position<=50) top50,AVG(p.position) avg_position,MAX(p.event_date)::text last_date ${join} WHERE p.event_date BETWEEN date '2025-01-01' AND date '2026-12-14' GROUP BY 1,2,3 ORDER BY 2,3,1`)).rows;
        out.snapshots = (await db.query(`SELECT p.event_date::text,dp.name project,ds.name engine,COUNT(*) keywords,COUNT(p.position) positioned,COUNT(*) FILTER(WHERE p.position<=3) top3,COUNT(*) FILTER(WHERE p.position<=10) top10,COUNT(*) FILTER(WHERE p.position<=50) top50,AVG(p.position) avg_position ${join} WHERE p.event_date IN(date '2025-10-10',date '2025-12-14',date '2026-10-10',date '2026-12-14') GROUP BY 1,2,3 ORDER BY 2,3,1`)).rows;
        out.mapping = (await db.query(`SELECT m.id,m.topvisor_project_id,m.topvisor_region_id,dp.name project,ds.name engine FROM common.dim_projects_engines m JOIN topvisor.dim_projects dp ON dp.id=m.topvisor_project_id::int JOIN topvisor.dim_project_regions r ON r.id=m.topvisor_region_id::int JOIN topvisor.dim_searchers ds ON ds.id=r.searcher_id ORDER BY m.id`)).rows;
        console.log(JSON.stringify(out));
    } finally { await db.disconnect(); }
})().catch(e => { console.error(e.message); process.exit(1); });
