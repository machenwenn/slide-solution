# ADR 0006 — Anonymous participants: the reconnect token (UUID) is the participant credential

## Status
Accepted (2026-12-15), updated (2026-12-26)

## Context
The participant app (`/play`) must stay frictionless: in a live event nobody wants to create an account on their phone to answer a quiz. At the same time, a participant who refreshes the page or loses the connection mid-question must recover their identity — same pseudo, same score, same answers — without re-entering anything.

## Decision
Participants never authenticate. On `player:join` the server creates a `Participant` row and returns a random unique `reconnectToken` (UUID), which the client stores in `localStorage` keyed by PIN. That token IS the participant's credential:

- `player:rejoin { pin, reconnectToken }` is the only way back into a session; the server validates token, participant, session and PIN together, rotates the token on every successful rejoin (the old one stops matching, i.e. it is revoked) and records an audit trail (`rejoinCount`, `lastRejoinAt`).
- Identity rule: the token, not the display name. Rejoining with a stored token restores the same participant even under a different typed pseudo; joining without a token always creates a new participant.
- Participant kick is disabled. The legacy `kickedAt` column is retained only for historical CSV exports and never filters the live roster, spinner, answers or reactions; rejoin does not rewrite that historical value.
- The token is a bearer secret: knowing it means playing as that participant. It is only ever transported over the Socket.IO connection (WSS in production behind nginx) and never appears in URLs, logs or exports.

Hosts, by contrast, DO authenticate (versioned session cookie, httpOnly) — see the auth router; `/host/[pin]` additionally checks `GameSession.hostId`. A host password change increments `User.authVersion`, revokes older host cookies and disconnects that host's sockets; it never revokes anonymous participant tokens.

## Consequences
- Zero-friction join (PIN + pseudo only), which is the point for live events.
- Token leakage = session hijack of one participant; mitigated by rotation on rejoin, WSS-only transport, and short-lived sessions (PINs are reusable once ended; ended sessions 404 after the 10-minute grace).
- No participant accounts means no participant-side GDPR erasure flow beyond deleting the session data with the session (cascade delete).
- If participant accounts are ever needed (e.g. persistent cross-session stats), they must be a separate, explicit opt-in — not a prerequisite to play.
