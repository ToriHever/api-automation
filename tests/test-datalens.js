const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    redactSecrets,
    stableStringify,
    contentHash,
    normalizeDetails,
    extractDashboardPresentations
} = require('../services/datalens/normalize');
const DatalensApiClient = require('../services/datalens/DatalensApiClient');
const { chartMethod } = require('../services/datalens/DatalensApiClient');
const { createDatalensApi, integerQuery, stringQuery, safeTokenMatch } = require('../services/datalens/api');
const DatalensRepository = require('../services/datalens/DatalensRepository');
const defaults = require('../services/datalens/config.json');

function qlFixture() {
    return {
        entryId: 'chart12345678',
        scope: 'widget',
        type: 'table_ql_node',
        workbookId: 'workbook1',
        key: 'Charts/QL example',
        revId: 'rev1',
        savedId: 'saved1',
        publishedId: 'published1',
        annotation: { description: 'Machine-readable chart' },
        data: {
            connection: { entryId: 'connection1', dataExportForbidden: false },
            params: [{ name: 'date_from', type: 'date', defaultValue: '2026-01-01' }],
            queryValue: 'SELECT 1',
            visualization: {
                placeholders: [{
                    id: 'columns',
                    items: [{
                        guid: 'field1',
                        title: 'Clicks',
                        data_type: 'integer',
                        calc_mode: 'direct',
                        datasetId: 'dataset1'
                    }]
                }]
            },
            filters: [{ guid: 'field1', title: 'Clicks' }],
            apiToken: 'must-not-be-stored'
        }
    };
}

test('normalizeDetails extracts QL metadata, params, fields and usages', () => {
    const result = normalizeDetails(qlFixture());
    assert.equal(result.entry.entryId, 'chart12345678');
    assert.equal(result.entry.name, 'Charts/QL example');
    assert.equal(result.entry.description, 'Machine-readable chart');
    assert.deepEqual(result.params, [{ name: 'date_from', type: 'date', defaultValue: '2026-01-01', position: 0 }]);
    assert.equal(result.fields.length, 1);
    assert.equal(result.fields[0].fieldKey, 'field1');
    assert.equal(result.fields[0].dataType, 'integer');
    assert.equal(result.usages.length, 2);
    assert.deepEqual(result.usages.map(item => item.usageType), ['placeholder:columns', 'filters']);
    assert.equal(result.raw.data.apiToken, '[redacted]');
});

test('normalizer deduplicates chart parameters by name', () => {
    const fixture = qlFixture();
    fixture.data.params = [
        { name: 'date_from', type: 'date', defaultValue: '2026-01-01' },
        { name: 'date_from', type: 'date', defaultValue: '2026-01-01' }
    ];
    const result = normalizeDetails(fixture);
    assert.equal(result.params.length, 1);
    assert.equal(result.params[0].name, 'date_from');
});

test('normalizers support dataset fields and secret redaction', () => {
    const result = normalizeDetails({
        entryId: 'dataset123456',
        scope: 'dataset',
        type: 'postgres',
        data: {
            fields: [{ guid: 'f1', title: 'Revenue', data_type: 'float', formula: 'SUM([amount])' }],
            password: 'hidden'
        }
    });
    assert.equal(result.fields[0].source, 'dataset');
    assert.equal(result.fields[0].formula, 'SUM([amount])');
    assert.equal(result.raw.data.password, '[redacted]');
    assert.deepEqual(redactSecrets([{ private_key: 'hidden', safe: 1 }]), [{ private_key: '[redacted]', safe: 1 }]);
});

test('normalizer extracts Wizard fields from sources and visualization sections', () => {
    const result = normalizeDetails({
        entry: {
            ...qlFixture(),
            type: 'graph_wizard_node',
            data: {
                sources: {
                    updates: [{ field: { guid: 'field1', title: 'Clicks', data_type: 'integer' } }],
                    filters: [{ guid: 'field1', datasetId: 'dataset1' }]
                },
                visualization: {
                    dimensions: { items: [{ guid: 'field1', datasetId: 'dataset1' }] },
                    measures: { items: [{ guid: 'field1', fakeTitle: 'Total clicks' }] }
                }
            }
        }
    });
    assert.equal(result.fields.length, 1);
    assert.equal(result.fields[0].dataType, 'integer');
    assert.deepEqual(result.usages.map(item => item.usageType), [
        'sources.updates', 'sources.filters', 'visualization:dimensions', 'visualization:measures'
    ]);
});

test('normalizers adapt dashboard, dataset and connection API wrappers', () => {
    const dashboard = normalizeDetails({ entry: qlFixture() });
    assert.equal(dashboard.entry.entryId, 'chart12345678');
    assert.ok(dashboard.raw.data);

    const dataset = normalizeDetails({
        id: 'dataset123456',
        name: 'Dataset',
        workbook_id: 'workbook1',
        dataset: {
            description: 'Fields',
            result_schema: [{ guid: 'f1', title: 'Revenue', data_type: 'float' }]
        }
    }, { entryId: 'dataset123456', scope: 'dataset', type: 'postgres' });
    assert.equal(dataset.entry.name, 'Dataset');
    assert.equal(dataset.entry.description, 'Fields');
    assert.equal(dataset.fields.length, 1);

    const connection = normalizeDetails({
        id: 'connection1234',
        db_type: 'postgres',
        name: 'Connection',
        host: 'internal-host',
        username: 'internal-user',
        data_export_forbidden: false
    });
    assert.equal(connection.entry.entryId, 'connection1234');
    assert.equal(connection.raw.host, undefined);
    assert.equal(connection.raw.username, undefined);
    assert.equal(connection.raw.data.dataExportForbidden, false);
});

test('dashboard descriptions enrich charts even when widget display is disabled', async () => {
    const dashboard = {
        data: {
            tabs: [{
                items: [{
                    data: {
                        tabs: [{
                            id: 'me0',
                            title: 'Релевантность по запросам',
                            description: 'Описание виджета дашборда',
                            enableDescription: false,
                            chartId: 'chart12345678'
                        }]
                    }
                }]
            }]
        }
    };
    const presentations = extractDashboardPresentations(dashboard);
    assert.equal(presentations.length, 1);
    assert.equal(presentations[0].chartId, 'chart12345678');
    assert.equal(presentations[0].descriptionEnabled, false);

    const repository = new DatalensRepository({
        query: async () => ({ rows: [{ entry_id: 'dash12345678', config: dashboard }] })
    });
    const [chart] = await repository.attachDashboardPresentations([{
        entryId: 'chart12345678',
        scope: 'widget',
        description: null
    }]);
    assert.equal(chart.description, 'Описание виджета дашборда');
    assert.equal(chart.dashboardDescription, 'Описание виджета дашборда');
    assert.equal(chart.descriptionEnabled, false);
    assert.equal(chart.presentations[0].dashboardId, 'dash12345678');
});

test('stableStringify and contentHash ignore object key order and revision ids', () => {
    assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }));
    const first = qlFixture();
    const second = { ...qlFixture(), revId: 'another-revision' };
    assert.equal(contentHash(first), contentHash(second));
});

test('chart method detects QL, Editor and Wizard charts', () => {
    assert.equal(chartMethod({ type: 'table_ql_node' }), 'getQLChart');
    assert.equal(chartMethod({ type: 'editor' }), 'getEditorChart');
    assert.equal(chartMethod({ type: 'table_datalens_node' }), 'getWizardChart');
});

test('repository saveEntry returns insert and update status without scope errors', async () => {
    const statements = [];
    let previousRows = [];
    const db = {
        query: async (sql, params) => {
            statements.push(sql);
            if (sql.startsWith('SELECT content_hash')) return { rows: previousRows };
            return { rows: [], rowCount: 0 };
        }
    };
    const repository = new DatalensRepository(db);
    const normalized = normalizeDetails(qlFixture());

    const inserted = await repository.saveEntry(normalized, new Date());
    assert.deepEqual(inserted, { inserted: true, changed: true });

    previousRows = [{ content_hash: normalized.entry.contentHash, deleted_at: null }];
    const unchanged = await repository.saveEntry(normalized, new Date());
    assert.deepEqual(unchanged, { inserted: false, changed: false });
    assert.equal(statements.filter(sql => sql === 'COMMIT').length, 2);
});

test('query and authorization helpers validate input', () => {
    assert.equal(integerQuery('20', 50, { min: 1, max: 200 }), 20);
    assert.equal(integerQuery('1000', 50, { min: 1, max: 200 }), 200);
    assert.equal(stringQuery(' value '), 'value');
    assert.equal(stringQuery(undefined, 'fallback'), 'fallback');
    assert.equal(safeTokenMatch('Bearer secret', 'Bearer secret'), true);
    assert.equal(safeTokenMatch('Bearer wrong', 'Bearer secret'), false);
});

test('read-only API returns chart metadata and enforces configured token', async t => {
    const chart = {
        entryId: 'chart12345678',
        scope: 'widget',
        type: 'table_ql_node',
        name: 'QL example'
    };
    const repository = {
        getEntry: async () => chart,
        getParams: async () => [{ name: 'date_from', type: 'date', defaultValue: null, position: 0 }],
        getFields: async () => ({ fields: [{ fieldKey: 'field1', title: 'Clicks' }], usages: [] }),
        getRelations: async () => ({ dependencies: [{ entryId: 'connection1' }], dependents: [] })
    };
    const app = createDatalensApi(repository, { token: 'secret' });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    const url = `http://127.0.0.1:${address.port}/api/datalens/v1/charts/chart12345678`;

    const unauthorized = await fetch(url);
    assert.equal(unauthorized.status, 401);
    const response = await fetch(url, { headers: { Authorization: 'Bearer secret' } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.entryId, chart.entryId);
    assert.equal(body.params.length, 1);
    assert.equal(body.fields[0].title, 'Clicks');
    assert.equal(body.relations.dependencies[0].entryId, 'connection1');
});

test('real DataLens QL metadata is readable with metaReader', { skip: !process.env.DATALENS_TEST_CHART_ID }, async () => {
    const client = new DatalensApiClient({
        ...defaults,
        orgId: process.env.DATALENS_ORG_ID || defaults.orgId,
        serviceAccountKeyPath: process.env.DATALENS_SA_KEY_PATH || defaults.serviceAccountKeyPath,
        iamToken: process.env.DATALENS_IAM_TOKEN || null,
        requestDelayMs: 0
    });
    const entry = {
        entryId: process.env.DATALENS_TEST_CHART_ID,
        scope: 'widget',
        type: process.env.DATALENS_TEST_CHART_TYPE || 'table_ql_node',
        workbookId: process.env.DATALENS_WORKBOOK_IDS?.split(',')[0] || defaults.workbookIds[0]
    };
    const raw = await client.getEntity(entry);
    const normalized = normalizeDetails(raw, entry);
    assert.equal(normalized.entry.entryId, entry.entryId);
    assert.equal(normalized.entry.scope, 'widget');
    assert.ok(normalized.entry.name);
    assert.ok(normalized.raw.data);
    assert.ok(normalized.params.length > 0);
    assert.ok(normalized.fields.length > 0);
});
