# ADR 0001 — No Docker: direct Node.js deployment on a VM

## Status
Accepted (MVP); amended 2026-12-26 (Redis optional)

## Context
The team evaluated Docker-based deployment while testing existing open-source alternatives (QuizDock, Razzia), which both ship as Docker images.

## Decision
Deploy as plain processes on a Linux VM: Node.js under systemd, nginx reverse proxy, and native PostgreSQL. No Docker, docker-compose, or container-only tooling anywhere in the project.

Amendment (2026-12-26): PostgreSQL remains required. Redis is optional for shared rate limiting; a single-process deployment uses the in-memory fallback when `REDIS_URL` is absent. Live rooms remain in memory and are mirrored to PostgreSQL.

## Consequences
- Simpler ops for a small team; debugging is direct (logs, `journalctl`, htop).
- We lose image-based reproducibility: compensate with a locked `pnpm-lock.yaml`, Node LTS pinned in `.nvmrc`, and a tested `scripts/deploy.sh`.
- Environment drift risk between dev machines and the VM: compensate by documenting exact versions and using the same Node major.
- Migration to containers later remains possible; this decision does not forbid it forever, it excludes it from MVP scope.
