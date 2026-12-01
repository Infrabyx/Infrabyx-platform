---
"@infrabyx/testing": patch
---

The IDENTITY test image moves to Keycloak's 26.8.2-3 rebuild (`keycloak/keycloak@sha256:7e66a96e…`, pushed 19 Nov 2026), whose OpenJDK `java-21-openjdk-headless` 1:21.0.13.1.2-1.2.el9 is Red Hat's fix for CVE-2026-114938 (CRITICAL) and CVE-2026-114939 to 114942 (RHSA-2026:100567). Trivy 0.76.0 with the database of 1 Dec 2026 finds no CRITICAL in it (PR-EQ-004; R1-D-375; guide §7gp). The `-XX:-UseBASE64Intrinsics` flag stays on every JVM.
