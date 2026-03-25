CREATE TABLE IF NOT EXISTS event_types (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    key VARCHAR(255) NOT NULL UNIQUE,
    definition TEXT NOT NULL DEFAULT '',
    sources TEXT NOT NULL DEFAULT '',
    entities TEXT[] NOT NULL DEFAULT '{}',
    category VARCHAR(150) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_types_key ON event_types(key);
CREATE INDEX IF NOT EXISTS idx_event_types_category ON event_types(category);
CREATE INDEX IF NOT EXISTS idx_event_types_entities ON event_types USING GIN(entities);
