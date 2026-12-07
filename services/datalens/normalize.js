const crypto = require('crypto');

const SENSITIVE_KEY = /password|passwd|secret|token|private[_-]?key|credential|access[_-]?key/i;

function redactSecrets(value) {
    if (Array.isArray(value)) return value.map(redactSecrets);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
        key,
        SENSITIVE_KEY.test(key) ? '[redacted]' : redactSecrets(item)
    ]));
}

function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function contentHash(raw) {
    const content = {
        scope: raw.scope,
        type: raw.type,
        workbookId: raw.workbookId,
        collectionId: raw.collectionId,
        key: raw.key,
        displayKey: raw.displayKey,
        hidden: raw.hidden,
        public: raw.public,
        annotation: raw.annotation,
        data: raw.data
    };
    return crypto.createHash('sha256').update(stableStringify(content)).digest('hex');
}

function normalizeEntry(raw, fallback = {}) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
        entryId: source.entryId || fallback.entryId,
        scope: source.scope || fallback.scope || 'unknown',
        type: source.type || fallback.type || null,
        workbookId: source.workbookId !== undefined ? source.workbookId : fallback.workbookId || null,
        collectionId: source.collectionId !== undefined ? source.collectionId : fallback.collectionId || null,
        parentFolderId: source.parentFolderId || fallback.parentFolderId || null,
        key: source.key || fallback.key || null,
        displayKey: source.displayKey || fallback.displayKey || null,
        name: source.displayKey || source.key || fallback.displayKey || fallback.key || source.entryId || fallback.entryId,
        description: source.annotation?.description || null,
        revId: source.revId || null,
        savedId: source.savedId || null,
        publishedId: source.publishedId || null,
        hidden: source.hidden ?? null,
        isPublic: source.public ?? null,
        createdAt: source.createdAt || fallback.createdAt || null,
        sourceUpdatedAt: source.updatedAt || fallback.updatedAt || null,
        contentHash: contentHash(source)
    };
}

function fieldFromItem(item, source) {
    if (!item || typeof item !== 'object') return null;
    const guid = item.guid || item.fieldGuid || item.field?.guid || null;
    const name = item.name || item.field?.name || null;
    const title = item.title || item.fakeTitle || item.label || item.field?.title || name;
    const fieldKey = guid || `name:${title || name}`;
    if (!guid && !title && !name) return null;
    return {
        fieldKey,
        guid,
        name,
        title,
        description: item.description || null,
        dataType: item.data_type || item.dataType || item.type || null,
        castType: item.cast || item.castType || null,
        calcMode: item.calc_mode || item.calcMode || null,
        formula: item.formula || null,
        datasetId: item.datasetId || item.dataset_id || null,
        source
    };
}

function extractChart(raw) {
    const data = raw.data || {};
    const params = [...new Map((Array.isArray(data.params) ? data.params : []).map((param, index) => ({
        name: param.name,
        type: param.type || null,
        defaultValue: param.defaultValue !== undefined ? param.defaultValue : null,
        position: index
    })).filter(param => param.name).map(param => [param.name, param])).values()];
    const fields = new Map();
    const usages = [];

    function add(item, source, usageType, usageIndex) {
        const field = fieldFromItem(item, source);
        if (!field) return;
        const previous = fields.get(field.fieldKey);
        if (previous) {
            for (const [key, value] of Object.entries(field)) {
                if (value === null || value === undefined) field[key] = previous[key];
            }
        }
        fields.set(field.fieldKey, field);
        usages.push({
            fieldKey: field.fieldKey,
            fieldGuid: field.guid,
            fieldName: field.title || field.name,
            usageType,
            usageIndex,
            details: redactSecrets(item)
        });
    }

    if (Array.isArray(data.sources?.updates)) {
        data.sources.updates.forEach((update, index) => add(update.field, 'config', 'sources.updates', index));
    }
    if (Array.isArray(data.sources?.filters)) {
        data.sources.filters.forEach((item, index) => add(item, 'config', 'sources.filters', index));
    }

    const placeholders = data.visualization?.placeholders;
    if (Array.isArray(placeholders)) {
        placeholders.forEach((placeholder, placeholderIndex) => {
            const usageType = `placeholder:${placeholder.id || placeholder.type || placeholderIndex}`;
            (Array.isArray(placeholder.items) ? placeholder.items : []).forEach((item, index) => {
                add(item, 'config', usageType, index);
            });
        });
    }

    for (const key of ['dimensions', 'measures', 'colors', 'labels', 'tooltips', 'shapes', 'sort']) {
        const items = data.visualization?.[key]?.items;
        if (Array.isArray(items)) items.forEach((item, index) => add(item, 'config', `visualization:${key}`, index));
    }

    for (const key of ['colors', 'labels', 'tooltips', 'shapes', 'filters', 'sort']) {
        const items = data[key];
        if (Array.isArray(items)) items.forEach((item, index) => add(item, 'config', key, index));
    }

    return { params, fields: [...fields.values()], usages };
}

function extractDataset(raw) {
    const source = raw.data || {};
    const items = Array.isArray(source.result_schema) ? source.result_schema :
        (Array.isArray(source.fields) ? source.fields : []);
    return {
        params: [],
        fields: items.map(item => fieldFromItem(item, 'dataset')).filter(Boolean),
        usages: []
    };
}

function extractDashboardPresentations(raw) {
    const presentations = [];
    const seen = new Set();

    function visit(value, path = 'root') {
        if (Array.isArray(value)) {
            value.forEach((item, index) => visit(item, `${path}.${index}`));
            return;
        }
        if (!value || typeof value !== 'object') return;

        if (value.title !== undefined || value.description !== undefined) {
            for (const item of Object.values(value)) {
                if (typeof item !== 'string' || !/^[a-z0-9]{13}$/i.test(item)) continue;
                const key = `${item}|${path}`;
                if (seen.has(key)) continue;
                seen.add(key);
                presentations.push({
                    chartId: item,
                    title: value.title || null,
                    description: value.description || null,
                    descriptionEnabled: value.enableDescription ?? null,
                    path
                });
            }
        }
        for (const [key, item] of Object.entries(value)) visit(item, `${path}.${key}`);
    }

    visit(raw);
    return presentations.sort((left, right) => {
        return Number(Boolean(right.description)) - Number(Boolean(left.description)) ||
            left.chartId.localeCompare(right.chartId) || left.path.localeCompare(right.path);
    });
}

function canonicalizeRaw(input, fallback = {}) {
    if (input?.entry) return input.entry;
    if (input?.workbookId && input?.title) {
        return {
            entryId: input.workbookId,
            scope: 'workbook',
            type: 'workbook',
            collectionId: input.collectionId || null,
            key: input.title,
            displayKey: input.title,
            createdAt: input.createdAt || null,
            updatedAt: input.updatedAt || null,
            annotation: { description: input.description || null },
            data: {}
        };
    }
    if (input?.dataset) {
        return {
            entryId: input.id || fallback.entryId,
            scope: 'dataset',
            type: fallback.type || input.dataset.sources?.[0]?.source_type || null,
            workbookId: input.workbook_id || fallback.workbookId || null,
            key: input.key || input.name || fallback.key || null,
            displayKey: input.name || input.key || fallback.displayKey || null,
            revId: input.revId || null,
            savedId: input.savedId || null,
            publishedId: input.publishedId || null,
            createdAt: input.created_at || fallback.createdAt || null,
            updatedAt: input.updated_at || fallback.updatedAt || null,
            annotation: { description: input.dataset.description || null },
            data: input.dataset
        };
    }
    if (input?.db_type && input?.id) {
        return {
            entryId: input.id,
            scope: 'connection',
            type: input.db_type,
            workbookId: input.workbook_id || fallback.workbookId || null,
            key: input.key || input.name || fallback.key || null,
            displayKey: input.name || input.key || fallback.displayKey || null,
            createdAt: input.created_at || fallback.createdAt || null,
            updatedAt: input.updated_at || fallback.updatedAt || null,
            annotation: { description: input.description || null },
            data: {
                type: input.db_type,
                dataExportForbidden: input.data_export_forbidden ?? null
            }
        };
    }
    return input || {};
}

function normalizeDetails(rawInput, fallback = {}) {
    const raw = redactSecrets(canonicalizeRaw(rawInput, fallback));
    const entry = normalizeEntry(raw, fallback);
    const extracted = entry.scope === 'dataset' ? extractDataset(raw) : extractChart(raw);
    return { entry, raw, ...extracted };
}

module.exports = {
    canonicalizeRaw,
    redactSecrets,
    stableStringify,
    contentHash,
    normalizeEntry,
    normalizeDetails,
    fieldFromItem,
    extractChart,
    extractDataset,
    extractDashboardPresentations
};
