-- Run after 002. Lets a broadcast target hand-picked people or a search result.
ALTER TABLE broadcasts ADD COLUMN IF NOT EXISTS audience jsonb;
