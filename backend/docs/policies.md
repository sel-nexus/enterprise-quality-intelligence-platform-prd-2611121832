# Identity development policy

All 25 PRD roles are persisted. All ten permission classes are constrained in PostgreSQL. This slice seeds only identity:View for each role and all ten identity classes for Platform Administrator. All future resource grants default-deny; this is not a completed permission matrix for future features.

User.role is the identity label. Non-administrators receive grants through explicit UserScope assignments, limited to the assigned segment or application. Application/segment mismatches are omitted. Vendors must have an application assignment and are limited to applications/demand resources. Platform Administrator bypasses scopes only for granted resources. Pending and disabled accounts cannot authenticate. Each authenticated request rereads persisted authorization.

Login rotates the presented session, persists only token and CSRF hashes, updates last login, and appends LoginSucceeded atomically. LoginDenied records no submitted identity or credential. Logout revokes sessions and appends an event. AccessRequested commits with pending intake and never creates users or assignments. Audit UPDATE/DELETE is forbidden by a PostgreSQL trigger.

All unsafe calls require an exact configured Origin. Logout and cookie-authenticated intake require X-CSRF-Token. The browser stores only an HttpOnly session cookie and in-memory non-secret proof. Absolute expiry defaults to eight hours and is configurable. Production forces secure cookies and disables synthetic seeding. Live SSO, least-privilege DB users, TLS, audit retention, distributed rate limits, and operational security review remain deployment decisions.
