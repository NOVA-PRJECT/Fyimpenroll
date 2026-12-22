-- Read-only. Compare snapshots over a complete registration and assessment cycle.
-- A zero count alone does not establish that an index can be dropped.
SELECT now() AS checked_at,
       d.stats_reset,
       s.relname AS table_name,
       s.indexrelname AS index_name,
       i.indisvalid AND i.indisready AS ready,
       s.idx_scan,
       s.last_idx_scan,
       pg_relation_size(s.indexrelid) AS index_bytes,
       pg_get_expr(i.indpred, i.indrelid) AS partial_index_condition,
       EXISTS (
         SELECT 1 FROM pg_constraint fk
         WHERE fk.contype = 'f' AND fk.conrelid = i.indrelid
           AND i.indnkeyatts >= cardinality(fk.conkey)
           AND i.indkey[0:cardinality(fk.conkey) - 1] @> fk.conkey
       ) AS has_foreign_key_prefix,
       pg_get_indexdef(s.indexrelid) AS definition
FROM pg_stat_user_indexes s
JOIN pg_index i ON i.indexrelid = s.indexrelid
JOIN pg_stat_database d ON d.datname = current_database()
WHERE s.schemaname = 'public' AND NOT i.indisunique
ORDER BY s.idx_scan, index_bytes DESC, s.indexrelname;
