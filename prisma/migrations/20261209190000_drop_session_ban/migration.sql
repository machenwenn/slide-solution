-- Rollback of the SessionBan table: for the MVP, anonymous players have no
-- reliable identity to ban (displayName is trivially changeable, IP is
-- unreliable behind CGNAT), so moderation is kick-only (host:kick).
-- A future ban keyed on reconnectToken / userId will reintroduce a table.
DROP TABLE IF EXISTS "SessionBan";
