// scripts/metrika-page-sessions.js
// Выгрузка сеансов (визитов) Яндекс.Метрики, в которых был просмотр заданной страницы, плюс сводка по
// посетителям (первый/последний визит, всего визитов, общее время, цели). Через Logs API — это
// единственный способ получить данные по каждому визиту: обычный API отчётов (stat/v1/data) отдаёт
// только агрегаты.
//
// Как работает:
//   1. Просмотры (hits) за период -> берём те, чей URL = страница (ym:pv:URL), и их visitID.
//      (ym:pv:visitID в просмотрах есть с 2025-10-10.)
//   2. Визиты (visits) за окно истории (по умолчанию 364 дня до конца периода) — по ним собираем детали
//      выбранных визитов и итоги по посетителям (clientID): первый/последний визит, число визитов, время.
//   3. Названия целей — из Management API (goals).
//   Результат: два CSV в scripts/output/ (папка в .gitignore): сеансы и посетители.
//
// Нужно в .env: YANDEX_METRIKA_TOKEN (OAuth, metrika:read — тот же, что для отчётов),
// YANDEX_METRIKA_COUNTER_ID. Счётчик у ru и en общий, поэтому страницу задавайте полным URL с хостом.
//
// Запуск:
//   node scripts/metrika-page-sessions.js --evaluate                       # только проверить, что выгрузка возможна
//   node scripts/metrika-page-sessions.js --page https://ddos-guard.ru/captcha --from 2026-09-15 --to 2026-10-19
//   node scripts/metrika-page-sessions.js ... --mode entry                 # только визиты, НАЧАВШИЕСЯ с этой страницы
//   node scripts/metrika-page-sessions.js ... --match prefix               # страница и вложенные (/captcha/...)
//   node scripts/metrika-page-sessions.js ... --history-days 180 --keep-logs --no-extras
//
// Ограничения Logs API: период одного запроса до 1 года; date2 не позднее вчера; визиты за последние
// ~3 дня могут быть неполными (99% визитов завершаются в течение 3 дней); квота 10 ГБ на счётчик
// (подготовленные логи скрипт чистит, если не указан --keep-logs).

require('dotenv').config();
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const BASE = (process.env.METRIKA_LOGS_API_URL || 'https://api-metrika.yandex.net').replace(/\/$/, '');
const OUT_DIR = path.join(__dirname, 'output');
const POLL_MS = Number(process.env.METRIKA_LOGS_POLL_MS || 15000);
const POLL_TIMEOUT_MS = 40 * 60 * 1000;

const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > -1 ? process.argv[i + 1] : def;
};
const flag = name => process.argv.includes(`--${name}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const HIT_FIELDS = ['ym:pv:watchID', 'ym:pv:visitID', 'ym:pv:dateTime', 'ym:pv:URL', 'ym:pv:clientID'];
const VISIT_CORE = ['ym:s:visitID', 'ym:s:clientID', 'ym:s:dateTime', 'ym:s:visitDuration', 'ym:s:pageViews', 'ym:s:bounce',
    'ym:s:isNewUser', 'ym:s:startURL', 'ym:s:endURL', 'ym:s:referer', 'ym:s:lastTrafficSource', 'ym:s:goalsID', 'ym:s:goalsDateTime'];
const VISIT_EXTRA = ['ym:s:deviceCategory', 'ym:s:regionCity'];
const DEVICE = { 1: 'desktop', 2: 'mobile', 3: 'tablet', 4: 'tv' };

// ---------- утилиты ----------
const fmtDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return fmtDate(d); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

// Нормализация URL для сравнения: хост и путь в нижнем регистре, без query/hash и закрывающего слеша
function normUrl(u) {
    let s = String(u || '').trim().toLowerCase().split('#')[0].split('?')[0];
    s = s.replace(/^http:\/\//, 'https://').replace(/^https:\/\/www\./, 'https://');
    return s.replace(/\/+$/, '');
}

// Logs API TSV: поля разделены табуляцией, внутри значений экранированы \t \n \\ (и \')
const unescapeTsv = v => v.replace(/\\([tn\\'])/g, (_, c) => (c === 't' ? '\t' : c === 'n' ? '\n' : c));

// Массивы приходят как [1,2,3] или ['2026-09-20 12:00:00','...']
function parseArray(v) {
    const s = (v || '').trim();
    if (!s || s === '[]') return [];
    return s.replace(/^\[|\]$/g, '').split(',').map(x => x.trim().replace(/^'|'$/g, '')).filter(x => x !== '');
}

const csvEsc = v => {
    const s = v === null || v === undefined ? '' : String(v).replace(/[\r\n\t]+/g, ' ');
    return /[",;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// ---------- Logs API ----------
function client(token) {
    const headers = { Authorization: `OAuth ${token}` };
    const call = async (fn, label) => {
        try { return await fn(); } catch (e) {
            const d = e.response && e.response.data;
            const msg = d && (d.message || (d.errors && d.errors.map(x => x.message).join('; '))) || e.message;
            throw new Error(`${label}: HTTP ${e.response ? e.response.status : '—'} ${msg}`);
        }
    };
    return {
        evaluate: (cid, date1, date2, fields, source) => call(async () =>
            (await axios.get(`${BASE}/management/v1/counter/${cid}/logrequests/evaluate`,
                { headers, params: { date1, date2, fields: fields.join(','), source }, timeout: 60000 })).data.log_request_evaluation, `evaluate(${source})`),
        create: (cid, date1, date2, fields, source) => call(async () =>
            (await axios.post(`${BASE}/management/v1/counter/${cid}/logrequests`, null,
                { headers, params: { date1, date2, fields: fields.join(','), source }, timeout: 60000 })).data.log_request, `create(${source})`),
        status: (cid, id) => call(async () =>
            (await axios.get(`${BASE}/management/v1/counter/${cid}/logrequest/${id}`, { headers, timeout: 60000 })).data.log_request, 'status'),
        clean: (cid, id) => call(async () =>
            (await axios.post(`${BASE}/management/v1/counter/${cid}/logrequest/${id}/clean`, null, { headers, timeout: 60000 })).data, 'clean'),
        part: (cid, id, n) => call(async () =>
            (await axios.get(`${BASE}/management/v1/counter/${cid}/logrequest/${id}/part/${n}/download`,
                { headers, responseType: 'stream', timeout: 0 })).data, `download part ${n}`),
        goals: cid => call(async () =>
            (await axios.get(`${BASE}/management/v1/counter/${cid}/goals`, { headers, timeout: 60000 })).data.goals || [], 'goals'),
    };
}

async function waitProcessed(api, cid, id, label) {
    const t0 = Date.now();
    while (true) {
        const r = await api.status(cid, id);
        if (r.status === 'processed') return r;
        if (['processing_failed', 'canceled', 'cleaned_by_user', 'cleaned_automatically_as_too_old'].includes(r.status)) {
            throw new Error(`${label}: запрос логов завершился статусом ${r.status}`);
        }
        if (Date.now() - t0 > POLL_TIMEOUT_MS) throw new Error(`${label}: не дождались подготовки логов за ${POLL_TIMEOUT_MS / 60000} мин (статус ${r.status})`);
        process.stdout.write(`  ${label}: статус ${r.status}…\r`);
        await sleep(POLL_MS);
    }
}

// Потоковое чтение всех частей лога; onRow получает объект {поле: значение}
async function streamLog(api, cid, req, onRow) {
    let rows = 0;
    let header = null;   // заголовок могут повторять в каждой части или давать только в первой — читаем оба варианта
    for (const p of req.parts || []) {
        const stream = await api.part(cid, req.request_id, p.part_number);
        const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
        for await (const line of rl) {
            if (!line) continue;
            const cols = line.split('\t');
            if (cols[0].startsWith('ym:')) { header = cols; continue; }
            if (!header) throw new Error('В логе нет строки заголовка (ожидались имена полей ym:...)');
            const row = {};
            header.forEach((h, i) => { row[h] = unescapeTsv(cols[i] === undefined ? '' : cols[i]); });
            onRow(row);
            rows++;
        }
    }
    return rows;
}

async function fetchLog(api, cid, date1, date2, fields, source, label, keep) {
    const created = await api.create(cid, date1, date2, fields, source);
    try {
        const ready = await waitProcessed(api, cid, created.request_id, label);
        return { req: ready, id: created.request_id };
    } catch (e) {
        await api.clean(cid, created.request_id).catch(() => {});
        throw e;
    }
}

// ---------- основной сценарий ----------
async function main() {
    const token = process.env.YANDEX_METRIKA_TOKEN;
    const cid = process.env.YANDEX_METRIKA_COUNTER_ID;
    if (!token) throw new Error('Не задан YANDEX_METRIKA_TOKEN');
    if (!cid || !/^\d+$/.test(cid)) throw new Error(`YANDEX_METRIKA_COUNTER_ID должен быть числом, сейчас: "${cid}". Если на сервере там заглушка — выполните unset YANDEX_METRIKA_COUNTER_ID`);

    const page = arg('page', 'https://ddos-guard.ru/captcha');
    const from = arg('from', '2026-09-15');
    const to = arg('to', '2026-10-19');
    const mode = arg('mode', 'viewed');            // viewed | entry
    const match = arg('match', 'exact');           // exact | prefix
    const historyDays = Math.min(Number(arg('history-days', 364)), 364);
    const keep = flag('keep-logs');
    const extras = !flag('no-extras');
    const evaluateOnly = flag('evaluate');

    const today = fmtDate(new Date());
    if (to >= today) throw new Error(`--to должен быть не позднее вчера (${addDays(today, -1)}): Logs API не отдаёт текущий день`);
    if (daysBetween(from, to) > 364) throw new Error('Период одного запроса Logs API — не больше 1 года');
    if (from > to) throw new Error('--from позже --to');
    const histFrom = addDays(to, -historyDays);
    const visitFields = [...VISIT_CORE, ...(extras ? VISIT_EXTRA : [])];
    const target = normUrl(page);
    const isTarget = u => { const n = normUrl(u); return match === 'prefix' ? (n === target || n.startsWith(target + '/')) : n === target; };

    console.log(`Страница: ${page} (${match}), режим: ${mode === 'entry' ? 'визиты, начавшиеся со страницы' : 'визиты с просмотром страницы'}`);
    console.log(`Период визитов: ${from} .. ${to}; окно истории для итогов по посетителям: ${histFrom} .. ${to}`);
    if (daysBetween(to, today) <= 3) console.log(`⚠ Последние дни (до 3 суток от сегодня) могут быть неполными: 99% визитов Метрика закрывает в течение 3 дней.`);
    if (mode === 'viewed' && from < '2025-10-10') console.log('⚠ ym:pv:visitID в просмотрах доступен только с 2025-10-10: для более ранних дат режим viewed неполный.');

    const api = client(token);

    // 0. проверка возможности
    const evHits = mode === 'viewed' ? await api.evaluate(cid, from, to, HIT_FIELDS, 'hits') : null;
    const evVisits = await api.evaluate(cid, histFrom, to, visitFields, 'visits');
    console.log(`evaluate: hits ${evHits ? (evHits.possible ? 'возможно' : 'НЕВОЗМОЖНО, макс. дней ' + evHits.max_possible_day_quantity) : 'не нужны'}; `
        + `visits ${evVisits.possible ? 'возможно' : 'НЕВОЗМОЖНО, макс. дней ' + evVisits.max_possible_day_quantity}`);
    if ((evHits && !evHits.possible) || !evVisits.possible) throw new Error('Квота логов Метрики не позволяет создать запрос: очистите подготовленные логи (clean) или сократите период / --history-days');
    if (evaluateOnly) { console.log('Режим --evaluate: запросы логов не создавались.'); return; }

    const goalNames = new Map();
    try { for (const g of await api.goals(cid)) goalNames.set(String(g.id), g.name); }
    catch (e) { console.log(`⚠ Названия целей не получены (${e.message}) — в выгрузке будут номера целей`); }

    const created = [];
    try {
        // 1. просмотры страницы -> visitID
        const visitIdsWithPage = new Map();   // visitID -> { hits, first }
        if (mode === 'viewed') {
            console.log('Запрашиваю просмотры (hits)…');
            const h = await fetchLog(api, cid, from, to, HIT_FIELDS, 'hits', 'hits', keep);
            created.push(h.id);
            const n = await streamLog(api, cid, h.req, row => {
                if (!isTarget(row['ym:pv:URL'])) return;
                const vid = row['ym:pv:visitID'];
                if (!vid || vid === '0') return;
                const cur = visitIdsWithPage.get(vid) || { hits: 0, first: null };
                cur.hits++;
                const t = row['ym:pv:dateTime'];
                if (!cur.first || t < cur.first) cur.first = t;
                visitIdsWithPage.set(vid, cur);
            });
            console.log(`  просмотров в логе: ${n}, визитов со страницей: ${visitIdsWithPage.size}`);
        }

        // 2. визиты за окно истории
        console.log('Запрашиваю визиты (visits)…');
        const v = await fetchLog(api, cid, histFrom, to, visitFields, 'visits', 'visits', keep);
        created.push(v.id);

        const selected = new Map();    // visitID -> row
        const selectedClients = new Set();
        const rowsAll = [];            // лёгкие записи для итогов: подбираем после определения выбранных клиентов
        const pass1 = [];
        const nv = await streamLog(api, cid, v.req, row => {
            const vid = row['ym:s:visitID'];
            const day = (row['ym:s:dateTime'] || '').slice(0, 10);
            const inPeriod = day >= from && day <= to;
            const hit = inPeriod && (mode === 'entry' ? isTarget(row['ym:s:startURL']) : visitIdsWithPage.has(vid));
            if (hit) { selected.set(vid, row); selectedClients.add(row['ym:s:clientID']); }
            pass1.push([row['ym:s:clientID'], row['ym:s:dateTime'], Number(row['ym:s:visitDuration']) || 0, Number(row['ym:s:pageViews']) || 0,
                row['ym:s:isNewUser'] === '1', row['ym:s:goalsID'], row['ym:s:goalsDateTime'], day, vid]);
        });
        console.log(`  визитов в логе: ${nv}, выбрано сеансов: ${selected.size}, посетителей: ${selectedClients.size}`);

        // 3. итоги по выбранным посетителям
        const visitors = new Map();
        for (const [cl, dt, dur, pv, isNew, gid, gdt, day, vid] of pass1) {
            if (!selectedClients.has(cl)) continue;
            const a = visitors.get(cl) || { first: dt, last: dt, total: 0, time: 0, pageViews: 0, inPeriod: 0, withPage: 0, exact: false, goals: new Map() };
            if (dt < a.first) a.first = dt;
            if (dt > a.last) a.last = dt;
            a.total++; a.time += dur; a.pageViews += pv;
            if (isNew) a.exact = true;
            if (day >= from && day <= to) a.inPeriod++;
            if (selected.has(vid)) a.withPage++;
            for (const g of parseArray(gid)) a.goals.set(g, (a.goals.get(g) || 0) + 1);
            visitors.set(cl, a);
        }
        const gName = id => goalNames.get(String(id)) || `цель ${id}`;

        // 4. CSV
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const tag = `${from}_${to}`;
        const pageSlug = normUrl(page).replace(/^https:\/\//, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        const sessionsFile = path.join(OUT_DIR, `sessions_${pageSlug}_${tag}.csv`);
        const visitorsFile = path.join(OUT_DIR, `visitors_${pageSlug}_${tag}.csv`);

        const sHeader = ['visit_id', 'client_id', 'visit_start', 'duration_sec', 'page_views', 'bounce', 'is_new_user', 'page_hits', 'page_first_view',
            'start_url', 'end_url', 'referer', 'traffic_source', ...(extras ? ['device', 'city'] : []), 'goals_count', 'goals', 'goals_time',
            'visitor_first_visit', 'visitor_last_visit', 'visitor_total_visits', 'visitor_total_time_sec'];
        const sLines = [sHeader.join(';')];
        const sorted = [...selected.values()].sort((a, b) => (a['ym:s:dateTime'] < b['ym:s:dateTime'] ? -1 : 1));
        for (const r of sorted) {
            const vid = r['ym:s:visitID'];
            const ph = visitIdsWithPage.get(vid) || {};
            const va = visitors.get(r['ym:s:clientID']) || {};
            const goals = parseArray(r['ym:s:goalsID']);
            sLines.push([vid, r['ym:s:clientID'], r['ym:s:dateTime'], r['ym:s:visitDuration'], r['ym:s:pageViews'], r['ym:s:bounce'], r['ym:s:isNewUser'],
                ph.hits || '', ph.first || '', r['ym:s:startURL'], r['ym:s:endURL'], r['ym:s:referer'], r['ym:s:lastTrafficSource'],
                ...(extras ? [DEVICE[r['ym:s:deviceCategory']] || r['ym:s:deviceCategory'] || '', r['ym:s:regionCity'] || ''] : []),
                goals.length, goals.map(gName).join(' | '), parseArray(r['ym:s:goalsDateTime']).join(' | '),
                va.first || '', va.last || '', va.total || '', va.time || ''].map(csvEsc).join(';'));
        }
        fs.writeFileSync(sessionsFile, '﻿' + sLines.join('\n') + '\n', 'utf8');

        const vHeader = ['client_id', 'first_visit', 'first_visit_exact', 'last_visit', 'total_visits', 'total_time_sec', 'total_page_views',
            'visits_in_period', 'visits_with_page', 'goals'];
        const vLines = [vHeader.join(';')];
        for (const [cl, a] of [...visitors.entries()].sort((x, y) => (x[1].last < y[1].last ? 1 : -1))) {
            vLines.push([cl, a.first, a.exact ? 'да' : 'нет (раньше окна)', a.last, a.total, a.time, a.pageViews, a.inPeriod, a.withPage,
                [...a.goals.entries()].map(([g, c]) => `${gName(g)} ×${c}`).join(' | ')].map(csvEsc).join(';'));
        }
        fs.writeFileSync(visitorsFile, '﻿' + vLines.join('\n') + '\n', 'utf8');

        console.log(`\n→ ${path.relative(process.cwd(), sessionsFile)} (${sorted.length} сеансов)`);
        console.log(`→ ${path.relative(process.cwd(), visitorsFile)} (${visitors.size} посетителей)`);
        console.log(`Итоги по посетителям считаются за окно ${histFrom} .. ${to}; «first_visit_exact = нет» — посетитель мог впервые прийти раньше окна.`);
    } finally {
        if (!keep) for (const id of created) await api.clean(cid, id).then(() => console.log(`  лог ${id} очищен`)).catch(e => console.log(`  ⚠ лог ${id} не очищен: ${e.message}`));
    }
}

module.exports = { normUrl, parseArray, unescapeTsv };

if (require.main === module) {
    main().catch(e => { console.error('\n✗ ' + e.message); process.exit(1); });
}
