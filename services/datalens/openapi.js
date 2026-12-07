const openapi = {
    openapi: '3.1.0',
    info: {
        title: 'DataLens Metadata API',
        version: '1.0.0',
        description: 'Read-only metadata synchronized from Yandex DataLens. Chart data rows are not exposed.'
    },
    paths: {
        '/api/datalens/v1/charts': {
            get: {
                summary: 'List charts',
                parameters: [
                    { name: 'workbookId', in: 'query', schema: { type: 'string' } },
                    { name: 'type', in: 'query', schema: { type: 'string' } },
                    { name: 'updatedSince', in: 'query', schema: { type: 'string', format: 'date-time' } },
                    { name: 'includeDeleted', in: 'query', schema: { type: 'boolean', default: false } },
                    { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
                    { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } }
                ],
                responses: { '200': { description: 'Paginated chart list' } }
            }
        },
        '/api/datalens/v1/charts/{entryId}': {
            get: {
                summary: 'Get chart metadata, parameters, fields and relations',
                parameters: [{ name: 'entryId', in: 'path', required: true, schema: { type: 'string' } }],
                responses: { '200': { description: 'Chart metadata' }, '404': { description: 'Not found' } }
            }
        },
        '/api/datalens/v1/charts/{entryId}/fields': {
            get: {
                summary: 'Get chart fields and their usages',
                parameters: [{ name: 'entryId', in: 'path', required: true, schema: { type: 'string' } }],
                responses: { '200': { description: 'Chart fields' }, '404': { description: 'Not found' } }
            }
        },
        '/api/datalens/v1/charts/{entryId}/relations': {
            get: {
                summary: 'Get direct chart dependencies and dependents',
                parameters: [{ name: 'entryId', in: 'path', required: true, schema: { type: 'string' } }],
                responses: { '200': { description: 'Chart relations' }, '404': { description: 'Not found' } }
            }
        },
        '/api/datalens/v1/datasets/{entryId}': {
            get: {
                summary: 'Get dataset metadata and fields',
                parameters: [{ name: 'entryId', in: 'path', required: true, schema: { type: 'string' } }],
                responses: { '200': { description: 'Dataset metadata' }, '404': { description: 'Not found' } }
            }
        },
        '/api/datalens/v1/sync/status': {
            get: {
                summary: 'Get latest synchronization status',
                responses: { '200': { description: 'Synchronization status' } }
            }
        }
    }
};

module.exports = { openapi };
