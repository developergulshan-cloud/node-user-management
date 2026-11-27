# Spec: User Management Package

Status legend: ✅ done · ⚠️ partial / differs from intent · ❌ not implemented · ❓ needs your decision

## Problem
Every new application needs user management (authentication, roles, permissions,
sessions, OTP). Today we re-implement or copy this logic from an existing app for each
new project, which wastes time and lets the copies drift apart.

## Goal
Build user management once as a reusable module that plugs into any new project with
minimal setup, in one of two modes:

1. **npm package** (`um-auth-api`): `createApp(...)` returns an Express app the host
   mounts. ✅
2. **Standalone microservice**: the same code run as its own service. ⚠️ `npm run dev`
   starts it, but `npm start` (`node dist/index.js`) only loads the library and never
   calls `listen()`, and the package has no CLI/server entry point.

The host supplies all required configuration at initialization time (see
[Configuration](#configuration)).

## Current implementation (summary)
- **Stack:** Node.js 20+, TypeScript, Express 5, MySQL (`mysql2`), passport-local,
  passport-google-oauth20, bcryptjs, nodemailer, esbuild (single-file bundle).
- **Auth model:** signed bearer token (custom HMAC, 24 h) backed by a row in
  `um_sessions`, so logout and deactivation can revoke it. The express-session cookie
  is used only for the Google OAuth state handshake.
- **Auth routes (`/api/auth`):** `login`, `request-otp`, `login-with-otp`,
  `forgot-password`, `reset-password-with-otp`, `profile`, `logout`, and Google
  `signup` / `login` / `callback`.
- **Authorization:** role → permission check (join of `um_user_roles` and
  `um_permissions`) enforced in Express for any DAB endpoint that declares
  `requiredPermission`.
- **Tables (auto-created, `CREATE TABLE IF NOT EXISTS`):** `um_users`, `um_sessions`,
  `um_otps`, `um_roles`, `um_permissions`, `um_policies`, `um_user_roles`.
- **DAB endpoints (`/api`):** POST/GET `/roles`, POST/GET `/permissions`,
  POST `/policies`, POST/GET `/user-roles`, DELETE `/user-roles/:id`.

## Data model (ERD)
Source of truth: `docs/user-management-erd.pdf` (MySQL Workbench). The current
`CREATE TABLE` statements in `src/config/db.ts` match it table for table. Any schema
change must update the ERD, the migration files and this section together.

```mermaid
erDiagram
    um_users ||--o{ um_user_roles : "has"
    um_roles ||--o{ um_user_roles : "assigned in"
    um_policies ||--o{ um_user_roles : "constrains"
    um_roles ||--o{ um_permissions : "grants"
    um_users { BIGINT id PK }
    um_roles { BIGINT id PK }
    um_policies { BIGINT id PK }
    um_permissions { BIGINT id PK }
    um_user_roles { BIGINT id PK }
```

| Table | Columns | Notes |
|---|---|---|
| `um_users` | `id` BIGINT PK, `email` VARCHAR(255) unique, `password` VARCHAR(255), `name` VARCHAR(255), `is_active` TINYINT(1), `attrs` JSON, `reset_token` VARCHAR(255), `reset_token_expiry` DATETIME, `created_at`, `updated_at` | `attrs` is the per-user attribute bag for ABAC |
| `um_roles` | `id` BIGINT PK, `name` VARCHAR(50) unique, `description` TEXT, `created_at`, `updated_at` | |
| `um_permissions` | `id` BIGINT PK, `name` VARCHAR(45), `um_roles_id` BIGINT FK → `um_roles.id` | A permission row belongs to one role (not a many-to-many table); deleting the role cascades |
| `um_policies` | `id` BIGINT PK, `name` VARCHAR(45), `effect` INT, `conditions` JSON | Meaning of `effect` and shape of `conditions` are open (question 5) |
| `um_user_roles` | `id` BIGINT PK, `user_id` FK → `um_users.id`, `role_id` FK → `um_roles.id`, `um_policies_id` FK → `um_policies.id` (nullable), `assigned_at` | Unique on (`user_id`, `role_id`, `um_policies_id`); a user's role can carry a policy |
| `um_otps` | `id` BIGINT PK, `email` VARCHAR(255), `otp` VARCHAR(10), `purpose` VARCHAR(50), `expires_at` DATETIME, `attempts` INT, `created_at` | Standalone (no FK); unique on (`email`, `purpose`) so login and reset codes coexist |
| `um_sessions` | `id` BIGINT PK, `session_id` VARCHAR(128) unique, `expires` INT, `data` MEDIUMTEXT, `um_sessionscol` VARCHAR(45) | Standalone; holds bearer-token sessions and the OAuth state session. `um_sessionscol` is unused |

Relationships (from the ERD): one user has many `um_user_roles`; one role has many
`um_user_roles` and many `um_permissions`; one policy can be referenced by many
`um_user_roles`. A policy is attached to a user's role assignment, not to a permission.

Design constraints: all ids are `BIGINT`; every table uses the `um_` prefix; keep the
schema small (no new table or column without a requirement in this spec).

## Requirements

### Functional
| # | Requirement | Status |
|---|---|---|
| F1 | Initialize with a configuration object | ⚠️ works, but nothing is validated (see Configuration) |
| F2 | Email + password login | ✅ |
| F3 | Email OTP login and OTP password reset | ✅ |
| F4 | Google OAuth signup and login | ✅ (optional; needs both client ID and secret) |
| F5 | Logout revokes the token | ✅ |
| F6 | Role and permission management APIs | ⚠️ create/read only; no update or delete for roles, permissions or policies, and no `GET /policies` |
| F7 | RBAC (roles → permissions) | ✅ |
| F8 | ABAC (policy conditions evaluated at request time) | ❌ `um_policies` and `um_user_roles.um_policies_id` exist, but conditions are never evaluated and `effect` is an undefined `INT` |
| F9 | Create a local (email + password) user | ❌ no register endpoint; only Google signup creates users |
| F10 | Admin user management: list, get, update, deactivate | ❌ designed in `docs/POST_PACKAGING_USER_MANAGEMENT.md`, not built |
| F11 | Reusable permission guard for host routes (e.g. `requirePermission('x')`) | ❌ the check exists only inside `app.ts` and is not exported |
| F12 | Bootstrap: seed initial roles, permissions and first admin | ❌ every role/permission API needs a permission, so a fresh database has no way to create the first admin |
| F13 | Schema migrations | ❌ `IF NOT EXISTS` only; existing tables are never altered |

### Implementation constraints
1. Every new API must be built with `dynamic-api-builder-js` (DAB).
2. If an API cannot be built with DAB, **stop and ask me** before implementing it. The
   report must state the API needed, why DAB cannot express it, and the options.

**Existing exceptions (hand-written Express, never approved) ❓**
- All `/api/auth/*` routes (login, OTP, Google OAuth, logout, profile): they involve
  passport, token issuing and email sending.
- The permission-check middleware in `app.ts`.

Decide whether to approve these as permanent exceptions. Any new admin user endpoints
(F9, F10) must go through the same check: try DAB first, ask me if it can't.

## Configuration
Required inputs, supplied by the host at init (`createApp(databaseConfig, sessionConfig?, googleOAuthConfig?)`):

| Key | Required | Current behavior | Target behavior |
|---|---|---|---|
| DB host/port/user/password/database | Yes | Silently defaults to `localhost` / `3306` / `root` / empty password / `user_management` | Fail with a clear error if missing |
| `AUTH_TOKEN_SECRET` | Yes | Falls back to `SESSION_SECRET`, then the hard-coded `'dev-secret'` | Fail if missing; no fallback |
| `SESSION_SECRET` | Yes | Falls back to `'dev-secret'` | Fail if missing; no fallback |
| SMTP (host, port, user, pass, `EMAIL_FROM`, `APP_URL`) | Yes if OTP is used | Read from env inside `EmailService` | Pass explicitly or via env; validate at init |
| Google client ID + secret (+ callback URL) | No | Both-or-neither is validated | Keep |
| Table prefix | No | Hard-coded `um_` | ❓ Make configurable? (default `um_`) |
| Token TTL, OTP length/expiry | No | Hard-coded (24 h, 6 digits, 10 min) | ❓ Make configurable? |
| `PORT` | No | Listed in `.env.example` but not read; always 3000 | Read it in standalone mode |

Configuration may come from the `createApp()` arguments or from environment variables
(arguments take precedence). `dotenv.config()` currently runs on import of the library;
it should run only in standalone mode so a host app's environment is not altered.

## Out of scope
- UI screens (login, admin). ❓ confirm
- Databases other than MySQL.
- Multi-tenancy.
- Other social providers beyond Google. ❓ confirm
- MFA beyond email OTP. ❓ confirm

## Edge cases
- **Missing config:** if any required key is missing or invalid, `createApp()` / startup
  throws one error naming **every** missing key (not just the first), before any
  connection or table creation. ❌ currently silently uses defaults.
- Unreachable database: error at startup with a clear message. ⚠️ the raw driver error
  is rethrown.
- `createApp()` called twice in one process (the `google` passport strategy and the DAB
  router are registered globally). ❌ untested
- DAB opens its own database connection from the same credentials, in addition to the
  shared pool.
- Existing tables that don't match the expected schema. ❌ no migration.
- OTP: expired, reused, wrong code (README says three attempts, then the code is
  deleted), repeated requests. ❌ no throttling on `request-otp` / `forgot-password`.
- User with no roles → permission-protected endpoints return 403. ✅
- Deactivated user with a live token → 401. ✅
- Deleting a role that is still assigned (FKs cascade). ❓ confirm this is wanted.
- Two policies that conflict once ABAC exists. ❓ define precedence (suggest: deny wins).

## Acceptance criteria
- [ ] A new project integrates the package with only a config object and a few lines of
      mount code, documented in the README.
- [ ] Starting without any required key fails with one error listing all missing keys;
      no `dev-secret` or default DB credentials are ever used.
- [ ] Standalone mode: `npm start` actually starts the server and reads `PORT`.
- [ ] Register (local), login, profile and logout work end to end.
- [ ] A host can protect its own routes with an exported `requirePermission(name)` guard
      that returns 401 without a valid token and 403 without the permission.
- [ ] Role, permission and policy APIs support create, read, update and delete.
- [ ] A fresh database can be bootstrapped with initial permissions and a first admin
      through a seed step (not an open endpoint).
- [ ] ABAC policy conditions are evaluated and deny takes precedence over allow.
- [ ] Every API is built with DAB, or has a documented, approved exception.
- [ ] Verified by installing the packed tarball in a clean consumer project.

## Known issues to fix (found in the current code)
1. **Secret in source:** `src/constant.ts` contains a commented-out database user and
   password. Remove it and rotate that password, since it is in the git history and in
   the zip.
2. **OTP randomness:** `generateOtpCode` uses `Math.random()`; use `crypto.randomInt`.
3. **Account enumeration:** `request-otp` and `forgot-password` return 404 for unknown
   emails. Return the same generic success response either way. `forgot-password` also
   does not check `is_active`.
4. **Rate limiting and security headers:** `createRateLimiter` and `securityHeaders` are
   exported but not applied to any route; `isNotAuthenticated` is a no-op.
5. **`sanitizeInput` on auth routes:** it HTML-escapes the body, including passwords
   (`<`, `>`, `"`, `'`, `/`), so what is hashed is not what the user typed and the
   effective password length changes. Skip it for password fields and escape on output
   instead.
6. **CORS:** `origin: true` allows every origin. Make it configurable.
7. **CSRF:** `csurf` is deprecated and not used by the bearer-token flow. Remove it or
   document it as optional.
8. **Typings:** `dist/index.d.ts` is a hand-written string in `build.js` and can drift
   from `src`; generate it with `tsc --emitDeclarationOnly`.
9. **Tables:** `um_permissions.name` is not unique (the same permission can be inserted
   twice per role); `um_sessions.um_sessionscol` is unused; `um_permissions.um_roles_id`
   is nullable, so a permission can exist with no role.
10. **Duplicate role assignments:** the unique key on `um_user_roles`
   (`user_id`, `role_id`, `um_policies_id`) does not stop duplicates when
   `um_policies_id` is `NULL`, because MySQL treats each `NULL` as distinct. The same
   user can be given the same role many times with no policy. Fix in a migration (for
   example a generated column that maps `NULL` to `0` and a unique key on it) or enforce
   it in the assign endpoint.
11. **Typos and housekeeping:** `sevices/` directory, "Manangement" in the old spec
    title, and the project's `debug.log`, `hs_err_pid*.log` and `replay_pid*.log` files
    should not ship in the repo or the zip. `specs/plan.md`, `specs/tasks.md` and
    `AGENTS.md` are empty.

## Open questions
1. Package, microservice, or both for the first release? (Code supports the package;
   standalone start needs work.)
2. Approve the hand-written `/api/auth/*` routes as a permanent exception to the DAB rule?
3. Make the table prefix configurable, or keep `um_` fixed?
4. Migrations: add a versioned migration tool, or keep auto-create only?
5. ABAC: what does `effect` mean (`1` = allow, `0` = deny?) and which attributes can
   `conditions` reference?
6. How is the first admin created (seed script, CLI command, or init option)?
7. Do you want admin user APIs (F10) in this package, or left to each host app?