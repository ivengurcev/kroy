-- migrate:up
CREATE TABLE document_media (
    id UUID PRIMARY KEY,
    site_id UUID NOT NULL REFERENCES sites(id),
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL CHECK (octet_length(original_name) BETWEEN 1 AND 255),
    mime_type TEXT NOT NULL CHECK (mime_type IN (
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    )),
    size BIGINT NOT NULL CHECK (size > 0 AND size <= 10485760),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (site_id, filename)
);

-- migrate:down
DROP TABLE document_media;
