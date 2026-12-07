const fs = require('fs');
const crypto = require('crypto');
const axios = require('axios');

const ENTITY_METHODS = {
    workbook: ['getWorkbook', 'workbookId'],
    dash: ['getDashboard', 'dashboardId'],
    dataset: ['getDataset', 'datasetId'],
    connection: ['getConnection', 'connectionId']
};

function chartMethod(entry) {
    const type = String(entry.type || '').toLowerCase();
    if (type.includes('ql')) return 'getQLChart';
    if (type.includes('editor')) return 'getEditorChart';
    return 'getWizardChart';
}

function errorMessage(error) {
    const data = error.response?.data;
    return [error.response?.status, data?.code || error.code, data?.message || error.message]
        .filter(Boolean).join(' ');
}

class DatalensApiClient {
    constructor(config, logger = console) {
        this.config = config;
        this.logger = logger;
        this.baseUrl = config.apiUrl.replace(/\/$/, '');
        this.iamToken = config.iamToken || null;
        this.iamTokenExpiresAt = this.iamToken ? Infinity : 0;
        this.lastRequestAt = 0;
    }

    validateConfig() {
        if (!this.config.orgId) throw new Error('DATALENS_ORG_ID is required');
        if (!this.iamToken && !this.config.serviceAccountKeyPath) {
            throw new Error('DATALENS_SA_KEY_PATH or DATALENS_IAM_TOKEN is required');
        }
    }

    createJwt(key) {
        const now = Math.floor(Date.now() / 1000);
        const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
        const header = encode({ typ: 'JWT', alg: 'PS256', kid: key.id });
        const payload = encode({
            iss: key.service_account_id,
            aud: this.config.iamTokenUrl,
            iat: now,
            exp: now + 3600
        });
        const unsigned = `${header}.${payload}`;
        const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), {
            key: key.private_key,
            padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
            saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST
        }).toString('base64url');
        return `${unsigned}.${signature}`;
    }

    async getIamToken(force = false) {
        if (this.iamToken && !force && Date.now() < this.iamTokenExpiresAt - 300000) return this.iamToken;
        if (this.config.iamToken) {
            if (force) throw new Error('Static IAM token was rejected');
            return this.iamToken;
        }
        const key = JSON.parse(fs.readFileSync(this.config.serviceAccountKeyPath, 'utf8'));
        if (!key.id || !key.service_account_id || !key.private_key) {
            throw new Error('DataLens service account key is missing id, service_account_id or private_key');
        }
        const response = await axios.post(this.config.iamTokenUrl, { jwt: this.createJwt(key) }, {
            headers: { 'Content-Type': 'application/json' },
            timeout: this.config.requestTimeout
        });
        if (!response.data.iamToken) throw new Error('IAM response does not contain iamToken');
        this.iamToken = response.data.iamToken;
        const expiresAt = Date.parse(response.data.expiresAt);
        this.iamTokenExpiresAt = Number.isFinite(expiresAt) ? expiresAt : Date.now() + 3600000;
        return this.iamToken;
    }

    async waitForRateLimit() {
        const elapsed = Date.now() - this.lastRequestAt;
        const delay = Math.max(0, this.config.requestDelayMs - elapsed);
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    }

    async request(method, body = {}, { audit = true } = {}) {
        this.validateConfig();
        let reauthenticated = false;
        for (let attempt = 1; attempt <= this.config.retries; attempt++) {
            await this.waitForRateLimit();
            try {
                const token = await this.getIamToken();
                const response = await axios.post(`${this.baseUrl}/${method}`, body, {
                    headers: {
                        Authorization: `Bearer ${token}`,
                        'x-dl-org-id': this.config.orgId,
                        'x-dl-api-version': this.config.apiVersion,
                        ...(audit ? { 'x-dl-audit-mode': 'true' } : {}),
                        'Content-Type': 'application/json'
                    },
                    timeout: this.config.requestTimeout
                });
                this.lastRequestAt = Date.now();
                return response.data;
            } catch (error) {
                this.lastRequestAt = Date.now();
                const status = error.response?.status;
                if (status === 401 && !reauthenticated && !this.config.iamToken) {
                    reauthenticated = true;
                    await this.getIamToken(true);
                    continue;
                }
                const retryable = status === 429 || status >= 500 || !status;
                if (!retryable || attempt === this.config.retries) {
                    const wrapped = new Error(`${method}: ${errorMessage(error)}`);
                    wrapped.cause = error;
                    throw wrapped;
                }
                const retryAfter = Number(error.response?.headers?.['retry-after']);
                const delay = Number.isFinite(retryAfter) ? retryAfter * 1000 : attempt * 2000;
                this.logger.warn(`Повтор ${method} через ${delay} мс`, { attempt, status: status || null });
                await new Promise(resolve => setTimeout(resolve, Math.min(delay, 30000)));
            }
        }
        throw new Error(`${method}: request failed`);
    }

    async getWorkbook(workbookId) {
        return this.request('getWorkbook', { workbookId, includePermissions: false });
    }

    async listWorkbookEntries(workbookId) {
        const entries = [];
        let page = 0;
        while (true) {
            const response = await this.request('getWorkbookEntries', {
                workbookId,
                includePermissionsInfo: false,
                page,
                pageSize: this.config.pageSize,
                orderBy: { field: 'name', direction: 'asc' }
            });
            const batch = Array.isArray(response.entries) ? response.entries : [];
            entries.push(...batch);
            if (!response.nextPageToken || batch.length === 0) return entries;
            page++;
        }
    }

    async getAuditUpdates(from, to) {
        const entries = [];
        let pageToken;
        do {
            const response = await this.request('getAuditEntriesUpdates', {
                from: from.toISOString(),
                to: to.toISOString(),
                limit: this.config.pageSize,
                ...(pageToken ? { pageToken } : {})
            }, { audit: false });
            entries.push(...(Array.isArray(response.entries) ? response.entries : []));
            pageToken = response.nextPageToken;
        } while (pageToken);
        return entries;
    }

    async getEntity(entry, branch = 'saved') {
        if (entry.scope === 'widget') {
            return this.request(chartMethod(entry), {
                chartId: entry.entryId,
                workbookId: entry.workbookId || null,
                includePermissions: false,
                includeLinks: true,
                branch
            });
        }
        const definition = ENTITY_METHODS[entry.scope];
        if (!definition) throw new Error(`Unsupported DataLens scope: ${entry.scope}`);
        const [method, idField] = definition;
        return this.request(method, {
            [idField]: entry.entryId,
            ...(entry.scope === 'workbook' ? {} : { workbookId: entry.workbookId || null })
        });
    }

    async getRelations(entryId, linkDirection) {
        const relations = [];
        let pageToken;
        do {
            const response = await this.request('getEntriesRelations', {
                entryIds: [entryId],
                linkDirection,
                includePermissionsInfo: false,
                limit: this.config.pageSize,
                ...(pageToken ? { pageToken } : {})
            });
            relations.push(...(Array.isArray(response.relations) ? response.relations : []));
            pageToken = response.nextPageToken;
        } while (pageToken);
        return relations;
    }
}

module.exports = DatalensApiClient;
module.exports.chartMethod = chartMethod;
module.exports.errorMessage = errorMessage;
