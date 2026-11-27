# Copilot Instructions: User Management Package (`um-auth-api`)

Place this file at `.github/copilot-instructions.md`.

## What this project is
A reusable Node.js + TypeScript user-management module (authentication, OTP, Google
OAuth, roles, permissions, ABAC policies, sessions) that must plug into any new project
with minimal setup. It ships in two modes from one codebase:
- **npm package**: `createApp(databaseConfig, sessionConfig?, googleOAuthConfig?)` returns an Express app the host mounts.
- **Standalone microservice**: the same code run as its own service.

Read `specs/spec.md`, `specs/plan.md` and `specs/tasks.md` before starting any task.
Work on one task ID at a time and tick its box only when its "Check" passes.

## Hard rules
1. **Every new API must be built with `dynamic-api-builder-js` (DAB)**, by adding to
   `src/api-config.json`. Do not hand-write a new Express route for something DAB can do.
2. **If an API cannot be built with DAB, stop and ask me what to do.** Do not work around
   it. Say which API is needed, why DAB cannot express it, and the options you see.
3. **Required configuration must never have a silent default.** If a required key is
   missing at init, throw one error that lists every missing key. Never add fallbacks
   such as `'dev-secret'` or default database credentials.
4. **Never put secrets in source, comments, logs or examples.** Use placeholders.
5. Do not change database tables by editing `CREATE TABLE IF NOT EXISTS` for tables that
   already exist; schema changes go in a new numbered migration.
6. **The ERD is the source of truth for the schema** (`docs/user-management-erd.pdf`; see
   "Data model" below). Do not add, rename or drop a table or column unless a requirement
   in `specs/spec.md` needs it, and update the ERD, the migration and the spec's data
   model section together. If the ERD and `src/config/db.ts` disagree, stop and ask.

## Stack
Node.js 20+, TypeScript, Express 5, MySQL via `mysql2`, passport-local,
passport-google-oauth20, bcryptjs (not `bcrypt`, to keep the bundle free of native
dependencies), nodemailer, esbuild (bundles everything into `dist/index.js`).
There is no test framework yet; verify changes with the "Check" in `specs/tasks.md`.

## Commands
| Command | Purpose |
|---|---|
| `npm run dev` | Run `src/app.ts` with ts-node-dev |
| `npm run build` | Bundle to `dist/index.js` and write `dist/index.d.ts` |
| `npm run build:pack` | Same, plus `dist/package.json` for packing |
| `npm pack ./dist` | Create the installable tarball |

Developers use Windows PowerShell; give shell examples in PowerShell (`curl.exe`, not `curl`).

## Project layout
```
src/app.ts                  AppServer: DB init, middleware, routes, DAB router, permission check
src/index.ts                Public exports and createApp()
src/api-config.json         DAB endpoint definitions (mounted at /api)
src/config/                 db.ts (pool + table creation), passport.ts, session.ts
src/routes/authRoutes.ts    /api/auth/* (login, OTP, Google, profile, logout)
src/middleware/             auth.ts (isAuthenticated, validators, rate limiter, ...)
src/models/userModel.ts     SQL queries for users, OTPs, auth sessions
src/utils/                  authToken.ts (signed bearer token), otp.ts
src/sevices/                emailService.ts (directory name is a typo; rename is task T-8.2)
build.js                    esbuild build and packed manifest
```

## Architecture to keep in mind
- **Auth is a signed bearer token** (`Authorization: Bearer <token>`), backed by a row in
  `um_sessions` so logout and deactivation can revoke it. The express-session cookie is
  used only for the Google OAuth state handshake. Do not reintroduce cookie-based API auth.
- **Authorization** is a join of `um_user_roles` and `um_permissions`. DAB does not read
  authorization metadata, so `requiredPermission` entries in `api-config.json` are
  enforced by Express middleware before the DAB router. Every new DAB endpoint that
  changes or reads protected data needs a `requiredPermission`.
- Permission names look like `resource:action` (`roles:read`, `user-roles:assign`, `users:update`).
- Tables use the `um_` prefix and `BIGINT` ids. Keep the schema small.
- Existing hand-written routes under `/api/auth/*` are an accepted exception to rule 1 only
  once I approve them (task T-DAB-1). Do not add more hand-written routes.

## Data model
Seven MySQL tables, all prefixed `um_`, all with a `BIGINT` auto-increment `id`:

| Table | Key columns | Relationships |
|---|---|---|
| `um_users` | `email` (unique), `password`, `name`, `is_active`, `attrs` JSON, `reset_token`, `reset_token_expiry` | 1 user → many `um_user_roles` |
| `um_roles` | `name` (unique), `description` | 1 role → many `um_user_roles` and many `um_permissions` |
| `um_permissions` | `name`, `um_roles_id` | Belongs to one role (FK, cascade on delete) |
| `um_policies` | `name`, `effect` INT, `conditions` JSON | 1 policy → many `um_user_roles` |
| `um_user_roles` | `user_id`, `role_id`, `um_policies_id` (nullable), `assigned_at` | Join of user and role; the policy attaches here, not to a permission |
| `um_otps` | `email`, `otp`, `purpose`, `expires_at`, `attempts` | No FK; unique (`email`, `purpose`) |
| `um_sessions` | `session_id` (unique), `expires`, `data` | No FK; bearer-token sessions and OAuth state |

Rules that follow from the ERD:
- A permission belongs to **one role** through `um_roles_id`; there is no many-to-many
  permission table. To check a permission, join `um_user_roles` and `um_permissions` on
  the role id.
- ABAC policies are linked through `um_user_roles.um_policies_id`. Do not add a
  `policy_id` to `um_permissions`.
- `um_sessions` is managed by `express-mysql-session` with its column names mapped to
  `session_id`, `expires` and `data`. Do not change those names, and do not let the
  session library create the table (`createDatabaseTable: false`).
- Never expose `um_users.password`, `reset_token` or `reset_token_expiry` in a response.
- `um_user_roles` can hold duplicates when `um_policies_id` is `NULL` (MySQL treats each
  `NULL` as distinct). Check for an existing assignment before inserting.
- `um_sessionscol` in `um_sessions` is unused; leave it alone unless a migration task
  says otherwise.

## Coding conventions
- TypeScript, strict typing; avoid `any` in new code.
- Use parameterized SQL (`?` placeholders) for every user-supplied value. Never build SQL
  by string concatenation.
- Normalize emails with `.trim().toLowerCase()` before lookups and inserts.
- Never return `password`, `reset_token` or `reset_token_expiry`; use `toSafeUser()`.
- Use `crypto` (`randomInt`, `randomBytes`, `timingSafeEqual`) for anything security
  related, never `Math.random()`.
- Return the shape `{ success: boolean, message?: string, ... }` with correct status
  codes: 400 validation, 401 unauthenticated, 403 forbidden, 404 not found.
- Responses to `request-otp` and `forgot-password` must be identical for known and
  unknown emails (no account enumeration).
- Do not apply `sanitizeInput` to password or OTP fields.
- Anything the host app needs must be exported from `src/index.ts` **and** added to the
  declarations in `build.js` (until they are generated from source).
- Keep library code free of side effects on import: no `dotenv.config()`, no listening
  on a port, no global state changes outside `createApp()` / `init()`.

## When making changes
- Keep changes small and tied to one task ID. Do not refactor unrelated code.
- Update `README.md` and `docs/POST_PACKAGING_USER_MANAGEMENT.md` when you add or change
  endpoints, configuration keys or exports.
- Add new configuration keys to `.env.example` and to the config table in `specs/spec.md`.
- Do not edit `dist/`; it is generated.
- If a requirement is ambiguous or conflicts with the spec, ask instead of guessing.