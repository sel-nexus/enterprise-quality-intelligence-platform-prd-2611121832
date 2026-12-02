# Local simulation security review

## Release boundary

This application is an authorized local-development simulation, not a production security certification. The human approved retaining the tested dependency stack with explicitly disclosed residual advisories rather than undertaking major Prisma, Zod and React Router migrations during this run.

## Dependency findings

Audits executed with `npm audit --omit=dev --json` in each tier reported:

| Tier | Findings | Affected packages |
|---|---|---|
| Backend | 6 high, 2 moderate | Prisma configuration chain (`prisma`, `@prisma/config`, `deepmerge-ts`, `effect`); `zod`; `image-size`; ExcelJS's `uuid` |
| Frontend | 3 high | `react-router-dom`, `react-router`, `@remix-run/router` |

Counts include propagated dependency findings; they are not counts of independently exploitable application vulnerabilities. Exact installed versions are pinned in the tier manifests and lockfiles. Audit evidence is retained in `backend/backend_runtime_audit.json` and `frontend/frontend_runtime_audit.json`.

- **Zod:** collection-validation memory-exhaustion advisory includes installed 3.25.76. The API enforces a 16 KB JSON limit before validation, reducing but not proving elimination of exposure. A patched version in the reported range requires migration to Zod 4.
- **Prisma configuration dependencies:** recursive-merge exhaustion and Effect context/regex advisories affect the retained migration CLI configuration chain. Application runtime uses Prisma Client. The CLI remains installed and is used at startup; it must not be treated as absent simply because declared under development dependencies. No request-controlled Prisma configuration or Effect RPC/schema path was identified in source inspection. This is an exposure assessment, not immunity.
- **image-size:** installed transitively through PptxGenJS; vulnerable image parsers can loop. Current reporting generation uses text-only slides, not uploaded image parsing. Do not add untrusted images without patching and verifying this dependency.
- **uuid:** ExcelJS's transitive version has bounds issues in v3/v5/v6 with a caller-supplied buffer. Inspected ExcelJS usage is v4 without arguments; app exports XLSX and does not import spreadsheets. Residual advisory remains.
- **React Router:** redirect/XSS and hydration advisories affect the installed routing stack. App-generated saved links are validated as allowlisted internal routes; external/protocol-relative/traversal/unknown-query destinations are rejected. The app is a client SPA, not SSR hydration. These controls do not replace a patched routing dependency.

No force upgrade, advisory suppression, unsafe transitive override, or fabricated clean audit was applied. Before internet-facing deployment, migrate to patched supported versions and repeat build, authentication, navigation, validation, migration and export verification.

## Implemented controls

Opaque hash-only server sessions, HttpOnly SameSite cookies, current persisted role/scope resolution, trusted Origin and authenticated CSRF checks, bounded input, scoped SQL reads, optimistic versions, distinct human approvals, append-only audit/history, private checksum-verified exports, and explicit simulated integrations/AI/runners. Browser errors remain test failures except strictly paired, case-local expected negative-response diagnostics.

## Production work not certified

TLS and secure cookies; vault-managed credentials; least-privilege migration/runtime database roles; encryption and backup/restore; central logging/monitoring; retention/quarantine operations; live enterprise SSO and provider contracts; calibrated AI; load, availability, penetration and compliance testing. Synthetic labels must never contain patient data. The export mask is defense-in-depth, not a general PHI classifier.
