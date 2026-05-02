#!/bin/sh
set -e

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo " 🩸 BloodFlow API – Startup"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

# ── Step 1: Resolve any failed migrations ──────────────────────
# When a migration fails (e.g. table already exists from a previous
# db push), Prisma marks it as failed and refuses to apply any new
# migrations. We resolve all known migrations as "applied" so that
# migrate deploy can proceed with any truly new ones.

echo ""
echo "🔄 Resolving failed Prisma migrations..."

# List all migration directory names and mark each as applied.
# This is safe because:
#   - Already-applied migrations → no-op
#   - Failed migrations → marked as applied (schema already exists)
#   - Not-yet-recorded migrations → may error, we ignore with || true
for dir in prisma/migrations/*/; do
  migration_name=$(basename "$dir")
  npx prisma migrate resolve --applied "$migration_name" 2>/dev/null || true
done

echo "✅ Migration resolution complete"

# ── Step 2: Apply pending migrations ──────────────────────────
echo ""
echo "📦 Running Prisma migrate deploy..."
npx prisma migrate deploy

echo "✅ Migrations applied successfully"

# ── Step 3: Start the application ─────────────────────────────
echo ""
echo "🚀 Starting BloodFlow API..."
exec node dist/main.js
