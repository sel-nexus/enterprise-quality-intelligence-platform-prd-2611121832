# Identity development policy

All 25 PRD roles are persisted. All ten permission classes are constrained in PostgreSQL. This slice seeds only identity:View for each role and all ten identity classes for Platform Administrator. All future resource grants default-deny; this is not a completed permission matrix for future features.

User.role is the identity label. Non-administrators receive grants through explicit UserScope assignments, limited to the assigned segment or application. Application/segment mismatches are omitted. Vendors must have an application assignment and are limited to applications/demand resources. Platform Administrator bypasses scopes only for granted resources. Pending and disabled accounts cannot authenticate. Each authenticated request rereads persisted authorization.

Login rotates the presented session, persists only token and CSRF hashes, updates last login, and appends LoginSucceeded atomically. LoginDenied records no submitted identity or credential. Logout revokes sessions and appends an event. AccessRequested commits with pending intake and never creates users or assignments. Audit UPDATE/DELETE is forbidden by a PostgreSQL trigger.

All unsafe calls require an exact configured Origin. Logout and cookie-authenticated intake require X-CSRF-Token. The browser stores only an HttpOnly session cookie and in-memory non-secret proof. Absolute expiry defaults to eight hours and is configurable. Production forces secure cookies and disables synthetic seeding. Live SSO, least-privilege DB users, TLS, audit retention, distributed rate limits, and operational security review remain deployment decisions.

## Application and segment context

Seed adds View on applications/segments to all 25 roles. Platform Administrator receives Create/Edit/Delete on those resources. Application Owner, Product Owner, Quality Engineering Manager and Director Quality Engineering receive application Create/Edit, scoped through explicit assignments; all other roles are view-only for this slice. Vendors remain application-assignment-only. No identity policy is replaced, and existing grants/users are preserved. Creation of a new segment requires a global administrator grant.

Application codes are unique; full-field create is strict, PATCH requires version, and delete requires `{version}`. Owner IDs must identify active users assigned to the application or segment. Dependencies must exist, be visible and same-segment, and cannot form cycles. Production records and records with assignments or dependencies cannot be deleted; retire instead. Related records prevent segment moves. Audit and mutations commit in serializable transactions; concurrency, duplicate and foreign-key conflicts return 409.

All search, pages and insights apply server-side authorization before totals. Page is one-based; pageSize 1–100. Orphan means none of the three owner IDs are assigned. Below70 excludes unknown scores. Percentages use matching authorized inventory; an empty denominator is unavailable. Technology and owner counts count distinct persisted values. Integration/environment totals and change indicators remain unavailable until those features and historical snapshots exist. APP-04 future reference fields must be empty, not fictional identifiers.
