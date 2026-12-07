require('dotenv').config();
const DatabaseManager = require('../core/DatabaseManager');
const DatalensRepository = require('../services/datalens/DatalensRepository');
const { createDatalensApi } = require('../services/datalens/api');
const defaults = require('../services/datalens/config.json');

async function main() {
    const host = process.env.DATALENS_API_HOST || defaults.apiHost;
    const port = Number(process.env.DATALENS_API_PORT || defaults.apiPort);
    const token = process.env.DATALENS_API_TOKEN || null;
    const loopback = new Set(['127.0.0.1', 'localhost', '::1']);
    if (!loopback.has(host) && !token) {
        throw new Error('DATALENS_API_TOKEN is required when DATALENS_API_HOST is not loopback');
    }

    const db = new DatabaseManager('datalens-api');
    await db.connect();
    const repository = new DatalensRepository(db);
    const app = createDatalensApi(repository, { token });
    const server = app.listen(port, host, () => {
        console.log(`DataLens metadata API listening on http://${host}:${port}`);
    });

    async function shutdown() {
        server.close(async () => {
            await db.disconnect();
            process.exit(0);
        });
    }
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
}

main().catch(error => {
    console.error(`DataLens metadata API failed: ${error.message}`);
    process.exit(1);
});
