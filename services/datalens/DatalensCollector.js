const BaseCollector = require('../../core/BaseCollector');
const DatalensApiClient = require('./DatalensApiClient');
const DatalensRepository = require('./DatalensRepository');
const { normalizeDetails } = require('./normalize');

const SUPPORTED_SCOPES = new Set(['widget', 'dash', 'dataset', 'connection']);

class DatalensCollector extends BaseCollector {
    constructor() {
        super('datalens');
        const defaults = this.getConfig();
        this.config = {
            ...defaults,
            orgId: process.env.DATALENS_ORG_ID || defaults.orgId,
            serviceAccountKeyPath: process.env.DATALENS_SA_KEY_PATH || defaults.serviceAccountKeyPath,
            iamToken: process.env.DATALENS_IAM_TOKEN || null,
            workbookIds: (process.env.DATALENS_WORKBOOK_IDS || defaults.workbookIds.join(','))
                .split(',').map(value => value.trim()).filter(Boolean)
        };
        this.api = new DatalensApiClient(this.config, this.logger);
    }

    async checkApiConnection() {
        this.api.validateConfig();
        if (this.config.workbookIds.length === 0) throw new Error('DATALENS_WORKBOOK_IDS is required');
        return true;
    }

    async run() {
        this.startTime = new Date();
        this.stats = { processed: 0, inserted: 0, updated: 0, errors: 0, skipped: 0, deleted: 0, warnings: [] };
        let runId = null;
        let checkpointFrom = null;
        let mode = 'full';
        const startedAt = new Date();

        try {
            await this.dbManager.connect();
            await this.createSchema();
            await this.checkApiConnection();
            const repository = new DatalensRepository(this.dbManager);
            const checkpoint = await repository.getCheckpoint();
            const fullSync = process.env.DATALENS_FULL_SYNC === 'true' || !checkpoint;
            mode = fullSync ? 'full' : 'incremental';
            checkpointFrom = fullSync ? null : new Date(checkpoint.getTime() - this.config.overlapMinutes * 60000);
            runId = await repository.createRun(mode, checkpointFrom, startedAt, startedAt);
            this.logger.info(`DataLens ${mode} sync started`, { runId, workbooks: this.config.workbookIds.length });

            if (fullSync) {
                await this.fullSync(repository, startedAt);
            } else {
                await this.incrementalSync(repository, checkpointFrom, startedAt);
            }

            if (this.stats.errors > 0) {
                throw new Error(`DataLens sync completed with ${this.stats.errors} object errors`);
            }
            await repository.setCheckpoint(startedAt);
            await repository.finishRun(runId, 'success', this.stats);
            this.logger.info('DataLens sync completed', { ...this.stats, durationSeconds: this.getExecutionTime() });
            return this.stats;
        } catch (error) {
            this.stats.errors++;
            if (runId) await repositorySafeFinish(this.dbManager, runId, this.stats, error, this.logger);
            this.logger.error('DataLens sync failed', { error: error.message });
            await this.notifications.sendError(this.serviceName, error, this.getExecutionTime());
            throw error;
        } finally {
            await this.dbManager.disconnect();
        }
    }

    async fullSync(repository, startedAt) {
        for (const workbookId of this.config.workbookIds) {
            const workbook = { entryId: workbookId, scope: 'workbook', workbookId: null };
            await this.syncEntry(repository, workbook, startedAt, { syncRelations: false });
            const entries = await this.api.listWorkbookEntries(workbookId);
            this.logger.info(`DataLens workbook entries loaded`, { workbookId, entries: entries.length });
            for (const entry of entries) {
                if (!SUPPORTED_SCOPES.has(entry.scope)) {
                    this.stats.skipped++;
                    continue;
                }
                await this.syncEntry(repository, entry, startedAt);
            }
        }
        if (this.stats.errors === 0) {
            this.stats.deleted = await repository.markMissingDeleted(this.config.workbookIds, startedAt, startedAt);
        }
    }

    async incrementalSync(repository, checkpointFrom, startedAt) {
        const updates = await this.api.getAuditUpdates(checkpointFrom, startedAt);
        updates.sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)));
        const workbooks = new Set(this.config.workbookIds);
        const relevant = updates.filter(entry => workbooks.has(entry.workbookId) && SUPPORTED_SCOPES.has(entry.scope));
        this.logger.info('DataLens audit updates loaded', { total: updates.length, relevant: relevant.length });

        for (const entry of relevant) {
            if (entry.isDeleted) {
                await repository.markDeleted(entry.entryId, startedAt);
                this.stats.deleted++;
                continue;
            }
            await this.syncEntry(repository, entry, startedAt);
        }
    }

    async syncEntry(repository, entry, startedAt, { syncRelations = true } = {}) {
        try {
            const raw = await this.api.getEntity(entry, 'saved');
            const normalized = normalizeDetails(raw, entry);
            const result = await repository.saveEntry(normalized, startedAt);
            this.stats.processed++;
            if (result.inserted) this.stats.inserted++;
            if (result.changed && !result.inserted) this.stats.updated++;

            if (entry.scope === 'widget' && normalized.entry.publishedId && normalized.entry.publishedId !== normalized.entry.savedId) {
                const publishedRaw = await this.api.getEntity(entry, 'published');
                const published = normalizeDetails(publishedRaw, entry);
                await repository.saveEntry(published, startedAt, { branch: 'published', versionOnly: true });
            }

            if (syncRelations && SUPPORTED_SCOPES.has(entry.scope)) {
                const directions = entry.scope === 'widget' ? ['from', 'to'] : ['from'];
                for (const direction of directions) {
                    const relations = await this.api.getRelations(entry.entryId, direction);
                    await repository.saveRelations(entry.entryId, direction, relations, startedAt);
                }
            }
        } catch (error) {
            this.stats.errors++;
            this.logger.error('DataLens entry sync failed', {
                entryId: entry.entryId,
                scope: entry.scope,
                error: error.message
            });
        }
    }
}

async function repositorySafeFinish(dbManager, runId, stats, error, logger) {
    const repository = new DatalensRepository(dbManager);
    try {
        await repository.finishRun(runId, 'failed', stats, error.message.slice(0, 4000));
    } catch (finishError) {
        logger.error('Failed to finish DataLens sync run', { error: finishError.message });
    }
}

module.exports = DatalensCollector;
