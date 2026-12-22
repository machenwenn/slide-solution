-- Optional display name: nullable, non-unique, max 40 chars (enforced app-side).
-- Existing accounts keep NULL.
ALTER TABLE "User" ADD COLUMN "displayName" TEXT;
