const crypto = require('crypto');
const express = require('express');
const { openapi } = require('./openapi');

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function safeTokenMatch(actual, expected) {
    const left = Buffer.from(actual || '');
    const right = Buffer.from(expected || '');
    return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function stringQuery(value, fallback = null) {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function integerQuery(value, fallback, { min, max }) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isInteger(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
}

function createDatalensApi(repository, { token = null } = {}) {
    const app = express();
    app.disable('x-powered-by');
    app.use(express.json({ limit: '32kb' }));
    app.use((req, res, next) => {
        if (!token || req.path === '/health') return next();
        const expected = `Bearer ${token}`;
        if (!safeTokenMatch(req.get('authorization'), expected)) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        return next();
    });

    app.get('/health', (req, res) => res.json({ status: 'ok', service: 'datalens-metadata' }));
    app.get('/api/datalens/v1/openapi.json', (req, res) => res.json(openapi));

    app.get('/api/datalens/v1/charts', asyncRoute(async (req, res) => {
        const updatedSince = stringQuery(req.query.updatedSince);
        if (updatedSince && !Number.isFinite(Date.parse(updatedSince))) {
            return res.status(400).json({ error: 'updatedSince must be a valid date-time' });
        }
        const result = await repository.listCharts({
            workbookId: stringQuery(req.query.workbookId),
            type: stringQuery(req.query.type),
            updatedSince,
            includeDeleted: req.query.includeDeleted === 'true',
            page: integerQuery(req.query.page, 1, { min: 1, max: 1000000 }),
            pageSize: integerQuery(req.query.pageSize, 50, { min: 1, max: 200 })
        });
        return res.json(result);
    }));

    app.get('/api/datalens/v1/charts/:entryId', asyncRoute(async (req, res) => {
        const entry = await repository.getEntry(req.params.entryId);
        if (!entry || entry.scope !== 'widget') return res.status(404).json({ error: 'Chart not found' });
        const [params, fields, relations] = await Promise.all([
            repository.getParams(entry.entryId),
            repository.getFields(entry.entryId),
            repository.getRelations(entry.entryId)
        ]);
        return res.json({ ...entry, params, ...fields, relations });
    }));

    app.get('/api/datalens/v1/charts/:entryId/fields', asyncRoute(async (req, res) => {
        const entry = await repository.getEntry(req.params.entryId);
        if (!entry || entry.scope !== 'widget') return res.status(404).json({ error: 'Chart not found' });
        return res.json({ entryId: entry.entryId, ...await repository.getFields(entry.entryId) });
    }));

    app.get('/api/datalens/v1/charts/:entryId/relations', asyncRoute(async (req, res) => {
        const entry = await repository.getEntry(req.params.entryId);
        if (!entry || entry.scope !== 'widget') return res.status(404).json({ error: 'Chart not found' });
        return res.json({ entryId: entry.entryId, ...await repository.getRelations(entry.entryId) });
    }));

    app.get('/api/datalens/v1/datasets/:entryId', asyncRoute(async (req, res) => {
        const entry = await repository.getEntry(req.params.entryId);
        if (!entry || entry.scope !== 'dataset') return res.status(404).json({ error: 'Dataset not found' });
        const [fields, relations] = await Promise.all([
            repository.getFields(entry.entryId),
            repository.getRelations(entry.entryId)
        ]);
        return res.json({ ...entry, ...fields, relations });
    }));

    app.get('/api/datalens/v1/sync/status', asyncRoute(async (req, res) => {
        return res.json(await repository.getSyncStatus());
    }));

    app.use((req, res) => res.status(404).json({ error: 'Not found' }));
    app.use((error, req, res, next) => {
        res.status(500).json({ error: 'Internal server error' });
    });
    return app;
}

module.exports = { createDatalensApi, integerQuery, stringQuery, safeTokenMatch };
