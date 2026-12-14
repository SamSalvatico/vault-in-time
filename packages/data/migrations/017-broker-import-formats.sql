CREATE TABLE broker_import_formats (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
 format TEXT NOT NULL CHECK(json_valid(format))
) STRICT;
