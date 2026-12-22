-- Keep the actively used (user_id, policy_version, accepted_at DESC) lookup.
-- Only retire a plain single-column index when its replacement is valid.
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_index old_idx
    JOIN pg_index covering ON covering.indrelid = old_idx.indrelid
    JOIN pg_attribute a ON a.attrelid = old_idx.indrelid AND a.attname = 'user_id'
    WHERE old_idx.indrelid = 'public.consent_records'::regclass
      AND old_idx.indexrelid = to_regclass('public.idx_consent_records_user_id')
      AND old_idx.indnkeyatts = 1 AND old_idx.indnatts = 1
      AND NOT old_idx.indisunique AND NOT old_idx.indisreplident
      AND old_idx.indpred IS NULL AND old_idx.indkey[0] = a.attnum
      AND covering.indexrelid = to_regclass('public.idx_consent_records_user_policy')
      AND covering.indisvalid AND covering.indisready AND covering.indpred IS NULL
      AND covering.indkey[0] = a.attnum AND covering.indclass[0] = old_idx.indclass[0]
      AND covering.indcollation[0] = old_idx.indcollation[0]
  ) THEN
    DROP INDEX public.idx_consent_records_user_id;
  END IF;
END $$;
