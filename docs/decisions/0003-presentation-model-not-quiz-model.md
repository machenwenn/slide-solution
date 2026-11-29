# ADR 0003 — Presentation model (AhaSlides-like), not quiz model (Kahoot-like)

## Status
Accepted (2026-11-29)

## Context
Market scan: in China, existing tools are quiz-only; the "slides + poll + quiz" live presentation category with event-grade UX is unoccupied. Kahoot-clone open-source projects (QuizDock, Razzia) were evaluated and found shallow: functional ceiling is the live MCQ quiz, no slide system, weak product design. Forking them to add a slide system would cost as much as building from scratch, plus unfamiliar code debt.

## Decision
Build from scratch with a deck-of-slides model: mixed slide types (quiz, poll, word cloud, open text, content) ordered freely by the author. Games are sessions run over decks. Scoring exists only on quiz slides.

## Consequences
- Product design (slide types, templates, host UX) is the differentiator, not quiz mechanics.
- We copy proven patterns from audited projects by hand (scoring, reconnection, hardening) without inheriting their code.
- Slide types must be designed as a plugin-like interface from sprint 1 to stay extensible.
