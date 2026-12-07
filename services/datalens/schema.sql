CREATE SCHEMA IF NOT EXISTS datalens;

CREATE TABLE IF NOT EXISTS datalens.entries (
    entry_id              TEXT PRIMARY KEY,
    scope                 TEXT NOT NULL,
    type                  TEXT,
    workbook_id           TEXT,
    collection_id         TEXT,
    parent_folder_id      TEXT,
    key                   TEXT,
    display_key           TEXT,
    name                  TEXT,
    description           TEXT,
    rev_id                TEXT,
    saved_id              TEXT,
    published_id          TEXT,
    hidden                BOOLEAN,
    is_public             BOOLEAN,
    created_at            TIMESTAMPTZ,
    source_updated_at     TIMESTAMPTZ,
    first_seen_at         TIMESTAMPTZ NOT NULL,
    last_seen_at          TIMESTAMPTZ NOT NULL,
    deleted_at            TIMESTAMPTZ,
    content_hash          TEXT
);

CREATE INDEX IF NOT EXISTS idx_datalens_entries_workbook_scope
    ON datalens.entries(workbook_id, scope) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_datalens_entries_updated
    ON datalens.entries(source_updated_at);

CREATE TABLE IF NOT EXISTS datalens.entry_versions (
    id                    BIGSERIAL PRIMARY KEY,
    entry_id              TEXT NOT NULL REFERENCES datalens.entries(entry_id),
    branch                TEXT NOT NULL,
    rev_id                TEXT,
    content_hash          TEXT NOT NULL,
    config                JSONB NOT NULL,
    synced_at             TIMESTAMPTZ NOT NULL,
    UNIQUE (entry_id, branch, content_hash)
);

CREATE INDEX IF NOT EXISTS idx_datalens_versions_entry
    ON datalens.entry_versions(entry_id, synced_at DESC);

CREATE TABLE IF NOT EXISTS datalens.chart_params (
    entry_id              TEXT NOT NULL REFERENCES datalens.entries(entry_id) ON DELETE CASCADE,
    name                  TEXT NOT NULL,
    type                  TEXT,
    default_value         JSONB,
    position              INTEGER NOT NULL,
    PRIMARY KEY (entry_id, name)
);

CREATE TABLE IF NOT EXISTS datalens.fields (
    owner_entry_id        TEXT NOT NULL REFERENCES datalens.entries(entry_id) ON DELETE CASCADE,
    field_key             TEXT NOT NULL,
    guid                  TEXT,
    name                  TEXT,
    title                 TEXT,
    description           TEXT,
    data_type             TEXT,
    cast_type             TEXT,
    calc_mode             TEXT,
    formula               TEXT,
    dataset_id            TEXT,
    source                TEXT NOT NULL,
    rev_id                TEXT,
    PRIMARY KEY (owner_entry_id, field_key)
);

CREATE INDEX IF NOT EXISTS idx_datalens_fields_dataset
    ON datalens.fields(dataset_id);

CREATE TABLE IF NOT EXISTS datalens.field_usages (
    chart_id              TEXT NOT NULL REFERENCES datalens.entries(entry_id) ON DELETE CASCADE,
    field_key             TEXT NOT NULL,
    usage_type            TEXT NOT NULL,
    usage_index           INTEGER NOT NULL,
    field_guid            TEXT,
    field_name            TEXT,
    details               JSONB,
    PRIMARY KEY (chart_id, field_key, usage_type, usage_index)
);

CREATE TABLE IF NOT EXISTS datalens.entry_relations (
    source_entry_id       TEXT NOT NULL REFERENCES datalens.entries(entry_id) ON DELETE CASCADE,
    related_entry_id      TEXT NOT NULL REFERENCES datalens.entries(entry_id),
    direction             TEXT NOT NULL CHECK (direction IN ('from', 'to')),
    related_scope         TEXT,
    related_type          TEXT,
    first_seen_at         TIMESTAMPTZ NOT NULL,
    last_seen_at          TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (source_entry_id, related_entry_id, direction)
);

CREATE INDEX IF NOT EXISTS idx_datalens_relations_related
    ON datalens.entry_relations(related_entry_id, direction);

CREATE TABLE IF NOT EXISTS datalens.sync_runs (
    id                    BIGSERIAL PRIMARY KEY,
    mode                  TEXT NOT NULL,
    status                TEXT NOT NULL,
    checkpoint_from       TIMESTAMPTZ,
    checkpoint_to         TIMESTAMPTZ,
    started_at            TIMESTAMPTZ NOT NULL,
    finished_at           TIMESTAMPTZ,
    stats                 JSONB,
    error                 TEXT
);

CREATE INDEX IF NOT EXISTS idx_datalens_sync_runs_started
    ON datalens.sync_runs(started_at DESC);

CREATE TABLE IF NOT EXISTS datalens.sync_state (
    id                    BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    checkpoint            TIMESTAMPTZ,
    updated_at            TIMESTAMPTZ NOT NULL
);

INSERT INTO datalens.sync_state (id, checkpoint, updated_at)
VALUES (TRUE, NULL, now())
ON CONFLICT (id) DO NOTHING;
