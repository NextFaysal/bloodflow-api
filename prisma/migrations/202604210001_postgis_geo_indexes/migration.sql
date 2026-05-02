-- PostGIS is not required in this environment.
-- Keep simple btree indexes for location-based filtering and joins.
DO $$
BEGIN
  IF to_regclass('public."UserLocation"') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS "UserLocation_lat_lon_idx" ON "UserLocation" ("latitude", "longitude")';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."BloodRequest"') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS "BloodRequest_lat_lon_idx" ON "BloodRequest" ("latitude", "longitude")';
  END IF;
END $$;

-- Helper indexes for alert recipient filtering.
DO $$
BEGIN
  IF to_regclass('public."User"') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS "User_donor_alert_idx" ON "User" ("role", "isActive", "isBanned", "blood")';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."UserProfile"') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS "UserProfile_alert_idx" ON "UserProfile" ("isAvailable", "district")';
  END IF;
END $$;
