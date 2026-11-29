# MainlandPortal Slide solution for events

**Live presentation & interaction platform** (AhaSlides/Kahoot category) designed from day one to run reliably **inside mainland China**, and built to be sold as a SaaS.

https://mainlandportal.com

- Host presents a deck of interactive slides (quiz, poll, word cloud, free text) on the big screen
- Participants join instantly from their phone: PIN or QR code, no account, no app install
- Everything (app, database, realtime, media, fonts) is self-hosted on a single server: no external CDN, no blocked third-party service

## Repository layout

```
AGENTS.md                  Context and rules for AI coding agents (start here)
CLAUDE.md                  Pointer for Claude Code
docs/PRD.md                Product requirements: scope, slides, scoring, roles
docs/architecture.md       Stack, data model, Socket.IO protocol, deployment
docs/decisions/            Architecture Decision Records (ADRs)
```

## Status

MVP in-development. This repository currently contains the product and architecture brief that all development (human or AI-assisted) must follow.
