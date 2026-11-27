# Tasks: User Management Package

Derived from `specs/plan.md`. Tick a box only when its "Check" passes.
Tasks marked **[DAB]** must use `dynamic-api-builder-js`; if that is not possible, **stop
and ask** before implementing by hand.

## Phase 0: Security cleanup
- [ ] **T-0.1** Remove the commented-out DB user/password from `src/constant.ts` (or delete the file).
  - Check: `grep -ri "password" src/constant.ts` shows no real value.
- [ ] **T-0.2** Rotate the exposed database password and update every app that uses it.
  - Check: the old password no longer connects.
- [ ] **T-0.3** Add `debug.log`, `hs_err_pid*.log`, `replay_pid*.log`, `.env` to `.gitignore`; delete the stray log files.
  - Check: `git status` is clean of those files.
- [ ] **T-0.4** Copy `user-management-erd.pdf` into `docs/` (the spec and Copilot instructions refer to it).

## Phase 1: Config validation
- [ ] **T-1.1** Define a `UserManagementConfig` type covering DB, secrets, session, SMTP, Google, CORS.
- [ ] **T-1.2** Write `validateConfig()` that returns every missing/invalid key.
  - Check: unit-style script passing `{}` prints all required keys in one error.
- [ ] **T-1.3** Call it first in `createApp()` and in standalone startup, before any DB connection.
  - Check: with an empty config, no DB connection is attempted.
- [ ] **T-1.4** Remove the `dev-secret` fallbacks (`app.ts`, `authToken.ts`) and the default DB credentials in `db.ts`.
  - Check: search the source for `dev-secret` returns nothing.
- [ ] **T-1.5** Move `dotenv.config()` out of `app.ts` into the standalone runner.
  - Check: importing the library does not change `process.env`.
- [ ] **T-1.6** Let SMTP settings come from init config, falling back to env.
- [ ] **T-1.7** Update `.env.example` with every required key (including `AUTH_TOKEN_SECRET` and SMTP).

## Phase 2: Standalone mode
- [ ] **T-2.1** Create `src/server.ts`: load `.env`, validate, read `PORT`, `init()`, `listen()`.
- [ ] **T-2.2** Make `build.js` bundle the server entry and add a `bin` to the packed manifest.
- [ ] **T-2.3** Point `npm start` at the server entry.
  - Check: `npm run build && npm start` answers `GET /health`.
- [ ] **T-2.4** Check that `createApp()` (library use) still does not call `listen()`.

## Phase 3: Hardening of existing auth
- [ ] **T-3.1** Replace `Math.random()` with `crypto.randomInt` in `generateOtpCode`.
- [ ] **T-3.2** Make `request-otp` and `forgot-password` return the same success response for known and unknown emails.
  - Check: both cases return identical status and body.
- [ ] **T-3.3** Add the `is_active` check to `forgot-password` / reset.
- [ ] **T-3.4** Apply `createRateLimiter` to login, `request-otp`, `login-with-otp`, `forgot-password`, `reset-password-with-otp`.
  - Check: the N+1th request in the window returns 429.
- [ ] **T-3.5** Apply `securityHeaders` in `app.ts`.
- [ ] **T-3.6** Exclude `password` and `otp` fields from `sanitizeInput`.
  - Check: a password containing `<>"'/` logs in with exactly what was typed.
- [ ] **T-3.7** Make CORS `origin` configurable; default to no wildcard.
- [ ] **T-3.8** Remove the unused `csurf` dependency and its exports (or document it as optional).
- [ ] **T-3.9** Remove or implement `isNotAuthenticated` (it currently does nothing).

## Phase 4: Authorization foundation
- [ ] **T-4.1** Extract the permission query from `app.ts` into `requirePermission(name)`; export it from `src/index.ts` and the `.d.ts`.
  - Check: a sample host route returns 401 without a token, 403 without the permission, 200 with it.
- [ ] **T-4.2** Add a seed step that inserts base permissions, an `admin` role and links them. Idempotent (safe to run on every start).
  - Check: running it twice creates no duplicates.
- [ ] **T-4.3** Create the first admin from init config (email + initial password).
  - Check: a fresh database can log in as that admin.
- [ ] **T-4.4** **[DAB]** Add update and delete endpoints for roles, permissions and policies, plus `GET /policies`, each with `requiredPermission`.
- [ ] **T-4.5** Add a unique constraint on `(um_roles_id, name)` in `um_permissions` (as a migration once Phase 7 exists).
- [ ] **T-4.6** Stop duplicate role assignments when `um_policies_id` is `NULL` (migration with a generated column, or a check in the assign endpoint).
  - Check: assigning the same user and role twice with no policy fails the second time.

## Phase 5: Users API
- [ ] **T-5.1** Check whether DAB can do: (a) insert a user with a bcrypt-hashed password, (b) paginated list with search, (c) update plus token revocation in one transaction. Write down the result.
  - If any answer is "no": **stop and ask** me what to do.
- [ ] **T-5.2** **[DAB]** `POST /api/auth/register`: validate email and password strength, normalize email, hash the password, create an active user.
- [ ] **T-5.3** **[DAB]** `GET /api/admin/users` (paginated, bounded page size, search by email or name; `users:read`).
- [ ] **T-5.4** **[DAB]** `GET /api/admin/users/:id` (`users:read`; `404` if missing).
- [ ] **T-5.5** **[DAB]** `PATCH /api/admin/users/:id` for `name` and `is_active` only (`users:update`).
- [ ] **T-5.6** On deactivation, delete that user's token sessions from `um_sessions` in the same transaction.
  - Check: a token issued before deactivation returns 401 afterwards.
- [ ] **T-5.7** Block an admin from deactivating the last active admin.
- [ ] **T-5.8** Confirm no response ever contains `password`, `reset_token` or `reset_token_expiry`.

## Phase 6: ABAC
- [ ] **T-6.1** Get your answer on `um_policies.effect` values and the `conditions` JSON shape (open question 5).
- [ ] **T-6.2** Evaluate policies attached via `um_user_roles.um_policies_id` in `requirePermission`; deny wins.
- [ ] **T-6.3** Add fixtures and a script covering allow, deny and conflicting policies.
  - Check: the role grants the permission, a matching deny policy blocks it.

## Phase 7: Migrations
- [ ] **T-7.1** Add a `um_migrations` table and a runner that applies numbered `.sql` files in order at startup.
- [ ] **T-7.2** Move the current `CREATE TABLE` statements into migration `001`.
- [ ] **T-7.3** Test the upgrade on a copy of a database created by the old code.
  - Check: no data lost; the runner records `001` as applied.
- [ ] **T-7.4** Remove the unused `um_sessionscol` column in a new migration (or keep it and note why).

## Phase 8: Packaging, docs, release
- [ ] **T-8.1** Generate `dist/index.d.ts` with `tsc --emitDeclarationOnly` instead of the string in `build.js`.
- [ ] **T-8.2** Rename the `src/sevices/` directory to `src/services/` and fix the imports.
- [ ] **T-8.3** Update `README.md`: config table, new endpoints, standalone mode.
- [ ] **T-8.4** Update `docs/POST_PACKAGING_USER_MANAGEMENT.md` now that admin routes exist.
- [ ] **T-8.5** Write `AGENTS.md`: the DAB-first rule, the "stop and ask" rule, build and check commands.
- [ ] **T-8.6** Bump the version, run `npm run build:pack` and `npm pack ./dist`.
- [ ] **T-8.7** Install the tarball in a clean sample project and run every acceptance criterion in `specs/spec.md`.

## DAB decisions needed from you
- [ ] **T-DAB-1** Approve (or reject) the hand-written `/api/auth/*` routes and the permission middleware as permanent exceptions to the DAB rule.
- [ ] **T-DAB-2** Record the outcome of T-5.1 here and what you chose for anything DAB could not do.