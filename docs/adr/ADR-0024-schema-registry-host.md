# ADR-0024 — The host of the message schemas is `registry.infrabyx.com`

- **Status:** Accepted — owner's answer to question #403, 30 Dec 2026 (R1-D-781)
- **Date:** 2026-12-30
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **Specification sections:** Ecosystem Spec §3.2 (`dataschema`), §3.3 (registry), Annex A ("the registry host fixed by ADR")

## Context

Every message between two products carries `dataschema`, a web address that names its schema. The Specification leaves the host to an ADR and uses `registry.infrabyx.example` in its examples. The code used the same placeholder. The address is stored with each message and signed with it, so it should not change once two products are connected. None are yet.

## Decision

The host is `registry.infrabyx.com`. The code has it once, as `SCHEMA_REGISTRY` in `@infrabyx/contracts/events`.

It is a name only. No address is set up and no file is published there. A receiver never fetches it: the schemas are in `@infrabyx/contracts`.

## Consequences

- A product takes `SCHEMA_REGISTRY` and writes no host of its own.
- A receiver does not refuse a message because of another host in `dataschema`; the check stays "a web address". A message with the placeholder is still read.
- Publishing the schemas there later is a separate step with its own cost, for the owner to order.
- The examples of the Specification change with its next version (PR-105).
