-- A link's base was written as a JSON string holding the object (encoded twice), so a sync never saw
-- which fields had changed since the last one. Unwrap the stored ones.
UPDATE sync_link SET base = (base #>> '{}')::jsonb WHERE jsonb_typeof(base) = 'string';
