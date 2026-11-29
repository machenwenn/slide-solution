# ADR 0002 — Full Great Firewall compliance by construction

## Status
Accepted (2026-11-29)

## Context
The product must run reliably in mainland China, where Google services, Firebase, most Western CDNs and SaaS endpoints are blocked or unstable. Audited open-source alternatives were mostly clean, but their optional features (Google Fonts branding, external placeholder images) showed how easily blocked dependencies creep in.

## Decision
Zero runtime requests to any domain outside our own origin. Fonts, JS, images, media, auth: all self-hosted. A list of banned runtime dependencies is maintained in AGENTS.md and enforced by review. Any new dependency must be checked for offline operation, telemetry, and self-hosting.

## Consequences
- No vendor lock on US-hosted services; also a privacy argument for EU customers later.
- Slightly more work: self-host fonts, generate QR codes client-side, run our own auth.
- npm installs in China use the npmmirror registry; production builds must audit network egress (success criterion: zero external calls).
- Public deployment in China requires an ICP filing for the domain.
