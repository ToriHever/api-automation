const { extractDashboardPresentations } = require('./normalize');

class DatalensRepository {
    constructor(dbManager) {
        this.db = dbManager;
    }

    async createRun(mode, checkpointFrom, checkpointTo, startedAt) {
        const result = await this.db.query(
            `INSERT INTO datalens.sync_runs
                (mode, status, checkpoint_from, checkpoint_to, started_at)
             VALUES ($1, 'running', $2, $3, $4) RETURNING id`,
            [mode, checkpointFrom, checkpointTo, startedAt]
        );
        return result.rows[0].id;
    }

    async finishRun(id, status, stats, error = null) {
        await this.db.query(
            `UPDATE datalens.sync_runs
             SET status = $2, finished_at = now(), stats = $3::jsonb, error = $4
             WHERE id = $1`,
            [id, status, JSON.stringify(stats), error]
        );
    }

    async getCheckpoint() {
        const result = await this.db.query('SELECT checkpoint FROM datalens.sync_state WHERE id = TRUE');
        return result.rows[0]?.checkpoint || null;
    }

    async setCheckpoint(checkpoint) {
        await this.db.query(
            'UPDATE datalens.sync_state SET checkpoint = $1, updated_at = now() WHERE id = TRUE',
            [checkpoint]
        );
    }

    async saveVersion(entry, raw, syncedAt, branch = 'saved') {
        await this.db.query(
            `INSERT INTO datalens.entry_versions
                (entry_id, branch, rev_id, content_hash, config, synced_at)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6)
             ON CONFLICT (entry_id, branch, content_hash) DO NOTHING`,
            [entry.entryId, branch, entry.revId, entry.contentHash, JSON.stringify(raw), syncedAt]
        );
    }

    async saveEntry(normalized, syncedAt, { branch = 'saved', versionOnly = false } = {}) {
        const { entry, raw, params, fields, usages } = normalized;
        if (!entry.entryId) throw new Error('Cannot save DataLens entry without entryId');
        let inserted = false;
        let changed = true;
        await this.db.query('BEGIN');
        try {
            if (versionOnly) {
                await this.saveVersion(entry, raw, syncedAt, branch);
            } else {
                const previous = await this.db.query(
                    'SELECT content_hash, deleted_at FROM datalens.entries WHERE entry_id = $1',
                    [entry.entryId]
                );
                inserted = previous.rows.length === 0;
                changed = inserted || previous.rows[0].content_hash !== entry.contentHash || Boolean(previous.rows[0].deleted_at);
                await this.db.query(
                    `INSERT INTO datalens.entries (
                        entry_id, scope, type, workbook_id, collection_id, parent_folder_id,
                        key, display_key, name, description, rev_id, saved_id, published_id,
                        hidden, is_public, created_at, source_updated_at,
                        first_seen_at, last_seen_at, deleted_at, content_hash
                     ) VALUES (
                        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                        $14, $15, $16, $17, $18, $18, NULL, $19
                     )
                     ON CONFLICT (entry_id) DO UPDATE SET
                        scope = EXCLUDED.scope, type = EXCLUDED.type,
                        workbook_id = EXCLUDED.workbook_id, collection_id = EXCLUDED.collection_id,
                        parent_folder_id = EXCLUDED.parent_folder_id,
                        key = EXCLUDED.key, display_key = EXCLUDED.display_key,
                        name = EXCLUDED.name, description = EXCLUDED.description,
                        rev_id = EXCLUDED.rev_id, saved_id = EXCLUDED.saved_id,
                        published_id = EXCLUDED.published_id, hidden = EXCLUDED.hidden,
                        is_public = EXCLUDED.is_public, created_at = EXCLUDED.created_at,
                        source_updated_at = EXCLUDED.source_updated_at,
                        last_seen_at = EXCLUDED.last_seen_at, deleted_at = NULL,
                        content_hash = EXCLUDED.content_hash`,
                    [entry.entryId, entry.scope, entry.type, entry.workbookId, entry.collectionId,
                        entry.parentFolderId, entry.key, entry.displayKey, entry.name, entry.description,
                        entry.revId, entry.savedId, entry.publishedId, entry.hidden, entry.isPublic,
                        entry.createdAt, entry.sourceUpdatedAt, syncedAt, entry.contentHash]
                );
                await this.saveVersion(entry, raw, syncedAt, branch);
                await this.db.query('DELETE FROM datalens.chart_params WHERE entry_id = $1', [entry.entryId]);
                await this.db.query('DELETE FROM datalens.field_usages WHERE chart_id = $1', [entry.entryId]);
                await this.db.query('DELETE FROM datalens.fields WHERE owner_entry_id = $1', [entry.entryId]);
                for (const param of params) {
                    await this.db.query(
                        `INSERT INTO datalens.chart_params
                            (entry_id, name, type, default_value, position)
                         VALUES ($1, $2, $3, $4::jsonb, $5)`,
                        [entry.entryId, param.name, param.type, JSON.stringify(param.defaultValue), param.position]
                    );
                }
                for (const field of fields) {
                    await this.db.query(
                        `INSERT INTO datalens.fields (
                            owner_entry_id, field_key, guid, name, title, description,
                            data_type, cast_type, calc_mode, formula, dataset_id, source, rev_id
                         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
                        [entry.entryId, field.fieldKey, field.guid, field.name, field.title,
                            field.description, field.dataType, field.castType, field.calcMode,
                            field.formula, field.datasetId, field.source, entry.revId]
                    );
                }
                for (const usage of usages) {
                    await this.db.query(
                        `INSERT INTO datalens.field_usages (
                            chart_id, field_key, usage_type, usage_index,
                            field_guid, field_name, details
                         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
                        [entry.entryId, usage.fieldKey, usage.usageType, usage.usageIndex,
                            usage.fieldGuid, usage.fieldName, JSON.stringify(usage.details)]
                    );
                }
            }
            await this.db.query('COMMIT');
            return { inserted, changed };
        } catch (error) {
            await this.db.query('ROLLBACK');
            throw error;
        }
    }

    async saveStub(relation, syncedAt) {
        if (!relation.entryId) return;
        await this.db.query(
            `INSERT INTO datalens.entries (
                entry_id, scope, type, workbook_id, collection_id, key, name,
                created_at, is_public, first_seen_at, last_seen_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $9)
             ON CONFLICT (entry_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at`,
            [relation.entryId, relation.scope || 'unknown', relation.type || null,
                relation.workbookId || null, relation.collectionId || null, relation.key || null,
                relation.createdAt || null, relation.public ?? null, syncedAt]
        );
    }

    async saveRelations(sourceEntryId, direction, relations, syncedAt) {
        await this.db.query('BEGIN');
        try {
            for (const relation of relations) await this.saveStub(relation, syncedAt);
            await this.db.query(
                'DELETE FROM datalens.entry_relations WHERE source_entry_id = $1 AND direction = $2',
                [sourceEntryId, direction]
            );
            for (const relation of relations) {
                await this.db.query(
                    `INSERT INTO datalens.entry_relations (
                        source_entry_id, related_entry_id, direction,
                        related_scope, related_type, first_seen_at, last_seen_at
                     ) VALUES ($1, $2, $3, $4, $5, $6, $6)
                     ON CONFLICT (source_entry_id, related_entry_id, direction) DO UPDATE SET
                        related_scope = EXCLUDED.related_scope,
                        related_type = EXCLUDED.related_type,
                        last_seen_at = EXCLUDED.last_seen_at`,
                    [sourceEntryId, relation.entryId, direction, relation.scope || null,
                        relation.type || null, syncedAt]
                );
            }
            await this.db.query('COMMIT');
        } catch (error) {
            await this.db.query('ROLLBACK');
            throw error;
        }
    }

    async markDeleted(entryId, deletedAt) {
        await this.db.query(
            'UPDATE datalens.entries SET deleted_at = $2, last_seen_at = $2 WHERE entry_id = $1',
            [entryId, deletedAt]
        );
    }

    async markMissingDeleted(workbookIds, seenSince, deletedAt) {
        const result = await this.db.query(
            `UPDATE datalens.entries
             SET deleted_at = $3
             WHERE workbook_id = ANY($1::text[]) AND last_seen_at < $2 AND deleted_at IS NULL
               AND scope IN ('widget', 'dash', 'dataset', 'connection')
             RETURNING entry_id`,
            [workbookIds, seenSince, deletedAt]
        );
        return result.rowCount;
    }

    async getDashboardPresentations() {
        const result = await this.db.query(
            `SELECT DISTINCT ON (entry_id) entry_id, config
             FROM datalens.entry_versions
             WHERE entry_id IN (SELECT entry_id FROM datalens.entries WHERE scope = $1)
               AND branch = $2
             ORDER BY entry_id, id DESC`,
            ['dash', 'saved']
        );
        return result.rows.flatMap(row => extractDashboardPresentations(row.config).map(presentation => ({
            ...presentation,
            dashboardId: row.entry_id
        })));
    }

    async attachDashboardPresentations(entries) {
        const charts = entries.filter(entry => entry.scope === 'widget');
        if (charts.length === 0) return entries;
        const presentations = await this.getDashboardPresentations();
        return entries.map(entry => {
            if (entry.scope !== 'widget') return entry;
            const own = presentations.filter(item => item.chartId === entry.entryId);
            if (own.length === 0) return { ...entry, presentations: [] };
            const preferred = own.find(item => item.description) || own[0];
            return {
                ...entry,
                description: entry.description || preferred.description || null,
                dashboardDescription: preferred.description || null,
                descriptionEnabled: preferred.descriptionEnabled,
                presentations: own
            };
        });
    }

    mapEntry(row) {
        return {
            entryId: row.entry_id,
            scope: row.scope,
            type: row.type,
            workbookId: row.workbook_id,
            collectionId: row.collection_id,
            key: row.key,
            displayKey: row.display_key,
            name: row.name,
            description: row.description,
            revId: row.rev_id,
            savedId: row.saved_id,
            publishedId: row.published_id,
            hidden: row.hidden,
            public: row.is_public,
            createdAt: row.created_at,
            sourceUpdatedAt: row.source_updated_at,
            syncedAt: row.last_seen_at,
            deletedAt: row.deleted_at
        };
    }

    async listCharts(filters) {
        const values = [];
        const conditions = ["scope = 'widget'"];
        if (filters.workbookId) {
            values.push(filters.workbookId);
            conditions.push(`workbook_id = $${values.length}`);
        }
        if (filters.type) {
            values.push(filters.type);
            conditions.push(`type = $${values.length}`);
        }
        if (filters.updatedSince) {
            values.push(filters.updatedSince);
            conditions.push(`source_updated_at >= $${values.length}`);
        }
        if (!filters.includeDeleted) conditions.push('deleted_at IS NULL');
        const where = conditions.join(' AND ');
        const count = await this.db.query(`SELECT count(*)::int AS count FROM datalens.entries WHERE ${where}`, values);
        values.push(filters.pageSize, (filters.page - 1) * filters.pageSize);
        const result = await this.db.query(
            `SELECT * FROM datalens.entries WHERE ${where}
             ORDER BY name NULLS LAST, entry_id
             LIMIT $${values.length - 1} OFFSET $${values.length}`,
            values
        );
        return {
            items: await this.attachDashboardPresentations(result.rows.map(row => this.mapEntry(row))),
            page: filters.page,
            pageSize: filters.pageSize,
            total: count.rows[0].count
        };
    }

    async getEntry(entryId) {
        const result = await this.db.query('SELECT * FROM datalens.entries WHERE entry_id = $1', [entryId]);
        if (!result.rows[0]) return null;
        const [entry] = await this.attachDashboardPresentations([this.mapEntry(result.rows[0])]);
        return entry;
    }

    async getParams(entryId) {
        const result = await this.db.query(
            `SELECT name, type, default_value AS "defaultValue", position
             FROM datalens.chart_params WHERE entry_id = $1 ORDER BY position`,
            [entryId]
        );
        return result.rows;
    }

    async getFields(entryId) {
        const fields = await this.db.query(
            `SELECT field_key AS "fieldKey", guid, name, title, description,
                    data_type AS "dataType", cast_type AS "castType", calc_mode AS "calcMode",
                    formula, dataset_id AS "datasetId", source, rev_id AS "revId"
             FROM datalens.fields WHERE owner_entry_id = $1 ORDER BY title NULLS LAST, field_key`,
            [entryId]
        );
        const usages = await this.db.query(
            `SELECT field_key AS "fieldKey", field_guid AS "fieldGuid", field_name AS "fieldName",
                    usage_type AS "usageType", usage_index AS "usageIndex", details
             FROM datalens.field_usages WHERE chart_id = $1
             ORDER BY usage_type, usage_index`,
            [entryId]
        );
        return { fields: fields.rows, usages: usages.rows };
    }

    async getRelations(entryId) {
        const result = await this.db.query(
            `SELECT r.source_entry_id, r.related_entry_id, r.direction,
                    e.scope, e.type, e.name, e.workbook_id, e.deleted_at
             FROM datalens.entry_relations r
             JOIN datalens.entries e ON e.entry_id = r.related_entry_id
             WHERE r.source_entry_id = $1
             UNION
             SELECT r.related_entry_id, r.source_entry_id,
                    CASE r.direction WHEN 'from' THEN 'to' ELSE 'from' END,
                    e.scope, e.type, e.name, e.workbook_id, e.deleted_at
             FROM datalens.entry_relations r
             JOIN datalens.entries e ON e.entry_id = r.source_entry_id
             WHERE r.related_entry_id = $1
             ORDER BY direction, scope, name NULLS LAST`,
            [entryId]
        );
        return {
            dependencies: result.rows.filter(row => row.direction === 'from').map(relation => ({
                entryId: relation.related_entry_id,
                scope: relation.scope,
                type: relation.type,
                name: relation.name,
                workbookId: relation.workbook_id,
                deletedAt: relation.deleted_at
            })),
            dependents: result.rows.filter(row => row.direction === 'to').map(relation => ({
                entryId: relation.related_entry_id,
                scope: relation.scope,
                type: relation.type,
                name: relation.name,
                workbookId: relation.workbook_id,
                deletedAt: relation.deleted_at
            }))
        };
    }

    async getSyncStatus() {
        const run = await this.db.query(
            `SELECT id, mode, status, checkpoint_from AS "checkpointFrom",
                    checkpoint_to AS "checkpointTo", started_at AS "startedAt",
                    finished_at AS "finishedAt", stats, error
             FROM datalens.sync_runs ORDER BY started_at DESC LIMIT 1`
        );
        const state = await this.db.query(
            'SELECT checkpoint, updated_at AS "updatedAt" FROM datalens.sync_state WHERE id = TRUE'
        );
        const counts = await this.db.query(
            `SELECT scope, count(*)::int AS count FROM datalens.entries
             WHERE deleted_at IS NULL GROUP BY scope ORDER BY scope`
        );
        return {
            lastRun: run.rows[0] || null,
            checkpoint: state.rows[0]?.checkpoint || null,
            checkpointUpdatedAt: state.rows[0]?.updatedAt || null,
            entries: counts.rows
        };
    }
}

module.exports = DatalensRepository;
