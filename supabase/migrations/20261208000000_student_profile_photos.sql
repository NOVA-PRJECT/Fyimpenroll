-- Mandatory first-time profile photos for eligible students (IT all semesters; PES Semester 4 only).
-- Stores only the Storage object path on public.students, provisions the private profile-photos bucket,
-- and provides a durable storage_cleanup_tasks queue for retryable Storage object deletion.
BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS profile_photo_path text,
  ADD COLUMN IF NOT EXISTS profile_photo_updated_at timestamptz;

ALTER TABLE public.students DROP CONSTRAINT IF EXISTS students_profile_photo_path_valid;
ALTER TABLE public.students
  ADD CONSTRAINT students_profile_photo_path_valid
  CHECK (
    profile_photo_path IS NULL
    OR profile_photo_path ~ ('^' || id::text || '/profile(-[0-9a-f-]+)?\.(jpg|jpeg|png|webp)$')
  );

COMMENT ON COLUMN public.students.profile_photo_path IS
  'Relative Supabase Storage object path inside the private profile-photos bucket ({student_id}/profile-{uuid}.{ext}).';
COMMENT ON COLUMN public.students.profile_photo_updated_at IS
  'Timestamp when the student profile photo in Supabase Storage was last uploaded or updated.';

CREATE TABLE IF NOT EXISTS public.storage_cleanup_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL,
  object_path text NOT NULL,
  student_id uuid,
  reason text NOT NULL DEFAULT 'cleanup',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_until timestamptz,
  fence uuid,
  error text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (bucket_id, object_path)
);

CREATE INDEX IF NOT EXISTS storage_cleanup_ready
  ON public.storage_cleanup_tasks (status, next_attempt);

ALTER TABLE public.storage_cleanup_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.storage_cleanup_tasks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.storage_cleanup_tasks TO service_role;

DROP POLICY IF EXISTS backend_service_access ON public.storage_cleanup_tasks;
CREATE POLICY backend_service_access
  ON public.storage_cleanup_tasks
  AS PERMISSIVE
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.claim_storage_cleanup()
RETURNS SETOF public.storage_cleanup_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  task public.storage_cleanup_tasks;
  available integer;
BEGIN
  PERFORM pg_advisory_xact_lock(76102622134920::bigint);
  SELECT greatest(0, 10 - count(*)) INTO available
  FROM public.storage_cleanup_tasks
  WHERE status = 'running' AND lease_until > clock_timestamp();

  FOR task IN
    SELECT *
    FROM public.storage_cleanup_tasks
    WHERE (status = 'pending' AND next_attempt <= clock_timestamp())
       OR (status = 'running' AND lease_until <= clock_timestamp())
    ORDER BY created_at, id
    LIMIT available
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.storage_cleanup_tasks
    SET status = 'running',
        fence = gen_random_uuid(),
        attempts = attempts + 1,
        lease_until = clock_timestamp() + interval '60 seconds',
        updated_at = clock_timestamp()
    WHERE id = task.id
    RETURNING * INTO task;
    RETURN NEXT task;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.finish_storage_cleanup(p_id uuid, p_fence uuid, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.storage_cleanup_tasks
  SET status = CASE
        WHEN p_error IS NULL THEN 'completed'
        WHEN attempts >= 8 THEN 'failed'
        ELSE 'pending'
      END,
      error = left(p_error, 2000),
      next_attempt = clock_timestamp() + make_interval(secs => least(3600, 30 * power(2, least(attempts, 7))::int)),
      lease_until = NULL,
      updated_at = clock_timestamp()
  WHERE id = p_id
    AND fence = p_fence
    AND status = 'running'
    AND lease_until > clock_timestamp();
END $$;

REVOKE ALL ON FUNCTION public.claim_storage_cleanup(), public.finish_storage_cleanup(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_storage_cleanup(), public.finish_storage_cleanup(uuid, uuid, text) TO service_role;

-- Storage schema exists on hosted/self-hosted Supabase, while isolated PGlite/CI schemas omit storage.*.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL AND to_regclass('storage.objects') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'profile-photos',
      'profile-photos',
      false,
      5242880,
      ARRAY['image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

    DROP POLICY IF EXISTS profile_photos_service_role_all ON storage.objects;
    CREATE POLICY profile_photos_service_role_all
      ON storage.objects
      FOR ALL
      TO service_role
      USING (bucket_id = 'profile-photos')
      WITH CHECK (bucket_id = 'profile-photos');

    -- Defense-in-depth: disallow anonymous and cross-user reads; disallow direct client writes/deletes
    -- so all uploads pass backend eligibility, MIME, magic-byte, and size validation.
    DROP POLICY IF EXISTS profile_photos_owner_select ON storage.objects;
    CREATE POLICY profile_photos_owner_select
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'profile-photos'
        AND auth.uid() IS NOT NULL
        AND split_part(name, '/', 1) = auth.uid()::text
        AND name ~ ('^' || auth.uid()::text || '/profile(-[0-9a-f-]+)?\.(jpg|jpeg|png|webp)$')
      );
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
