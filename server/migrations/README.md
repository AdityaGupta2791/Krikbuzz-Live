# Database migrations

Add ordered, immutable `.sql` migrations here. The server applies unapplied files
in filename order at startup while holding a PostgreSQL advisory lock. Each
migration runs in its own transaction.

Any migration that creates a table must enable row-level security on that table
and must not add policies. The migration runner creates and protects the
`schema_migrations` metadata table itself. Module 1 adds the first application
table migration.
