# ADR-0026 — Expo SDK 58 for the products with an app

- **Status:** Accepted — owner's answer of 31 Dec 2026 to PR-114
- **Date:** 2026-12-31
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **IPB sections:** IPB-01-05, §01.4.12; IPB-12 F6; Ecosystem Spec, the table of runtimes

## Context

IPB-01 named Expo SDK 57. SDK 58 has been out since 29 September 2026, and the two apps of the group use it. A major version needs an ADR.

## Decision

The products with an app use Expo SDK 58. Read on npm on 31 December 2026: `expo` 58.1.5, whose template takes React Native 0.88.2 and React 19.3.0.

## Consequences

- No package of the platform uses Expo, so no code changes here.
- A later minor or patch version follows the seven-day rule. SDK 59 needs an ADR of its own.
- IPB-12 F6 stays as it is: it tells how 57 became 58.
