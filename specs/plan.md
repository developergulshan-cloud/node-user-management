# Plan: User Management Package

Derived from `specs/spec.md`. Task details and checkboxes are in `specs/tasks.md`.

## Guiding rules
1. Every new API is built with `dynamic-api-builder-js` (DAB). If DAB cannot express it,
   **stop and ask** before writing it by hand (spec constraint 2).
2. Fix security problems before adding features.
3. Each phase ends in something that builds (`npm run build:pack`) and can be checked
   on its own.

## Assumptions (change these if your answers to the spec's open questions differ)
| Open question | Assumed answer in this plan |
|---|---|
| Package vs microservice | Package is the core; microservice is a thin runner around it (both in first release) |
| Hand-written `/api/auth/*` routes | Kept as an approved exception (T-DAB-1 asks you to confirm) |
| Table prefix | Stays `um_` for now (configurable prefix deferred) |
| Migrations | Small versioned SQL migration runner, no new framework |
| ABAC `effect` | `1` = allow, `0` = deny; deny wins |
| First admin | Created by a seed step driven by init config |
| Admin user APIs | Included in this package |

## Phases

### Phase 0: Security cleanup (do first)
Remove the commented-out DB password from `src/constant.ts` and rotate it. Delete stray
log files. Add `.gitignore` entries so they are not committed again.
**Done when:** no secrets in the working tree; password rotated.

### Phase 1: Config validation (spec edge case)
Add one `validateConfig()` that runs at the start of `createApp()` / standalone startup,
before any DB connection or table creation.
- Collect **all** missing/invalid keys and throw a single error naming them.
- Remove the `dev-secret` and default-DB-credential fallbacks.
- Move `dotenv.config()` out of the library import path into the standalone runner.
- Accept SMTP settings through init config as well as env.

**Done when:** starting with an empty config fails with one error listing every missing key.

### Phase 2: Standalone microservice mode
Add a `src/server.ts` entry that loads `.env`, validates config, reads `PORT`, calls
`init()` then `listen()`. Point `npm start` at the built server and expose it as a `bin`
in the packed manifest.
**Done when:** `npm run build && npm start` serves `/health` on the configured port, and
the library import (`createApp`) still does not start a server.

### Phase 3: Hardening of existing auth
Small, independent fixes to code that already exists:
- `crypto.randomInt` for OTPs.
- Generic responses on `request-otp` / `forgot-password` (no account enumeration) and an
  `is_active` check on reset.
- Apply `createRateLimiter` to login, OTP and reset routes; apply `securityHeaders`.
- Stop `sanitizeInput` from altering password and OTP fields.
- Make CORS origin configurable (default: no wildcard).
- Decide on `csurf` (remove, since it is deprecated and unused by the bearer flow).

**Done when:** each fix has a manual check (see tasks) and the README's endpoint table is
still accurate.

### Phase 4: Authorization foundation
- Extract the permission query from `app.ts` into an exported
  `requirePermission(name)` guard that host apps can use (returns 401/403).
- Add a seed step: base permissions (`roles:*`, `permissions:*`, `policies:*`,
  `user-roles:*`, `users:*`), an `admin` role, and a first admin user from init config.
  This fixes the bootstrap deadlock (every API needs a permission, so no one can create
  the first admin).
- Complete role/permission/policy CRUD in `api-config.json` (update, delete, and
  `GET /policies`) with `requiredPermission` on each.
- Add a unique constraint on permission name per role.

**Done when:** a fresh database can be bootstrapped end to end and a host route can be
protected with one line.

### Phase 5: Users API
- Local register endpoint (validates, normalizes email, bcrypt-hashes).
- Admin user endpoints (list with pagination/search, get, update `name`/`is_active`,
  deactivate) with `users:*` permissions; deactivation also deletes that user's token
  sessions in one transaction.

DAB feasibility for these must be checked first. Password hashing and the transactional
revocation are the likely blockers. If DAB cannot do them, stop and ask (rule 1).
**Done when:** an admin can list, update and deactivate users, and a deactivated user's
existing token stops working.

### Phase 6: ABAC
- Define the `um_policies.conditions` JSON shape and `effect` values (needs your answer
  to open question 5 first).
- Evaluate policies attached through `um_user_roles.um_policies_id` inside the permission
  check; deny wins.
- Add tests/fixtures for allow, deny and conflicting policies.

**Done when:** a permission granted by role can be denied by a matching policy.

### Phase 7: Migrations
Add a `um_migrations` table and a runner that applies numbered `.sql` files at startup in
order. Move the current `CREATE TABLE` statements into migration `001`, and later schema
changes (Phase 4 unique constraint) into new files.
**Done when:** an existing database created by the old code upgrades without data loss.

### Phase 8: Packaging, docs and release check
- Generate `dist/index.d.ts` with `tsc --emitDeclarationOnly` instead of the string in
  `build.js`.
- Update the README (config table, new endpoints, standalone mode) and
  `docs/POST_PACKAGING_USER_MANAGEMENT.md` (admin routes now exist).
- Fill in `AGENTS.md` with the DAB-first rule and the project conventions.
- Pack the tarball, install it in a clean sample project, and run the acceptance checklist
  from the spec.

**Done when:** every box in the spec's acceptance criteria is checked.

## Dependencies
```
Phase 0 → Phase 1 → Phase 2
                 ↘
Phase 3 (independent, after 1)
Phase 1 → Phase 4 → Phase 5
                 ↘ Phase 6 (needs answer to open question 5)
Phase 4/5/6 → Phase 7 (migrations for schema changes)
All → Phase 8
```

## Risks
| Risk | Mitigation |
|---|---|
| DAB cannot express register, hashing, or transactional revocation | Check early (start of Phase 5); stop and ask rather than hand-write |
| Removing config fallbacks breaks existing local setups | Ship `.env.example` with every required key and a clear startup error |
| Schema changes against existing databases | Phase 7 migrations before any new column ships; test on a copy |
| `createApp()` registers the Google strategy and DAB router globally | Test calling it twice; document one app per process if it cannot be fixed |
| Rotated DB password breaks other apps using it | Rotate during Phase 0 and update dependents in the same step |