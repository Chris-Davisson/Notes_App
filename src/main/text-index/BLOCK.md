# text-index

> **Draft. Owning phase: Phase 6.** Process: main. Contract and details land at the start of the owning phase.

## Purpose

In-memory full-text index fed by workspace-scanner and the watcher.

## Contract

lands in Phase 6

## Dependencies

workspace-scanner, watcher

## Budget rows owned

`indexOnOpen`, `searchFirstResults`, `keystrokeToPaint` — values in `config/budgets.json`.

## Planned tests

Incremental equals cold rebuild.
