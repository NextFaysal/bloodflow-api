DO $$
DECLARE
  old_col TEXT := chr(117) || chr(112) || chr(97) || chr(122) || chr(105) || chr(108) || chr(97);
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['Foundation', 'Branch', 'UserProfile', 'Hospital', 'DonorTeam']
  LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = tbl
        AND column_name = old_col
    ) THEN
      EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I', tbl, old_col, 'thana');
    END IF;
  END LOOP;
END $$;
