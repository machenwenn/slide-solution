// Rate limit budgets for media reads. The flat 120 req/min/IP limit that
// applied before authorization could be exhausted by a single legitimate
// venue where 100+ participants share one NAT IP. Budgets are now
// differentiated by read context and applied AFTER authorization:
//
// - mediaReadIpBackstop: coarse per-IP ceiling that bounds the
//   authorization cost itself (database lookups). Set high enough for the
//   largest expected venue (200 participants x 4 images = 800 reads, plus
//   slide changes within the same minute) while still blunting abuse.
// - mediaReadOwner: per-user budget for authenticated owner reads (editor,
//   library). Independent of IP so a venue NAT does not throttle the host.
// - mediaReadSession: per-session budget for authorized public reads
//   (projector, players). Keyed by sessionId, not IP, so every participant
//   behind the same NAT draws from the same room budget sized for the
//   expected audience.
// - mediaReadRefused: strict per-IP budget for requests that fail
//   authorization. Prevents using the media endpoint as a free
//   authorization oracle.
export const MEDIA_READ_LIMITS = {
  ipBackstop: { limit: 1_200, windowMs: 60_000 },
  owner: { limit: 600, windowMs: 60_000 },
  session: { limit: 2_000, windowMs: 60_000 },
  refused: { limit: 30, windowMs: 60_000 },
} as const;
