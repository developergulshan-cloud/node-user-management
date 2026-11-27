# Implementing user management after packaging

This guide explains what the current package already provides, what an
integrating application must add for administrator-driven user management, and
how to rebuild and publish the package after those changes.

## What the package provides today

The `npm run build:pack` script creates `dist/index.js`, `dist/index.d.ts`, and
`dist/package.json`. The JavaScript bundle includes the runtime dependencies.
The package currently provides:

- Authentication routes for password login, Google login/signup, OTP login,
  password reset, profile, and logout.
- Bearer-token authentication through the exported `isAuthenticated`
  middleware. Tokens expire after 24 hours and are backed by rows in
  `um_sessions` so logout can revoke them.
- MySQL tables for users, sessions, OTPs, roles, policies, permissions, and
  user-role assignments. The tables are created when the packaged app starts.
- Dynamic API routes for creating and reading roles and permissions and
  assigning or unassigning roles.

It does **not** currently expose administrator endpoints to list users, create
local-password users, edit user details, deactivate/reactivate accounts, or
delete users. The role and permission routes do not add these user CRUD
operations automatically.

## Choose where to implement administration

For an application that will consume this package, add the user administration
routes in the package source and then rebuild/release the package. Register the
routes in `src/app.ts` after middleware is configured and before
`configureApis()` mounts the generated `/api` router. This keeps route order
predictable and lets the same packaged server own authentication and database
access.

In `src/routes`, create an admin user router. Add an authentication check and a
specific permission check to every route. `isAuthenticated` verifies the
bearer token and sets `req.user`; it does not decide whether the caller is an
administrator. Check a permission such as `users:read` or `users:update` by
joining `um_user_roles`, `um_roles`, and `um_permissions` for the authenticated
user. Return `401` when there is no valid token and `403` when the permission
is missing.

Suggested route contract (all routes require the named permission):

| Method | Path | Permission | Behavior |
|---|---|---|---|
| `GET` | `/api/admin/users` | `users:read` | Return paginated users; allow a bounded page size and optional email/name search. |
| `GET` | `/api/admin/users/:id` | `users:read` | Return one safe user record or `404`. |
| `POST` | `/api/admin/users` | `users:create` | Validate email/password, normalize email, bcrypt-hash the password, create an active user. |
| `PATCH` | `/api/admin/users/:id` | `users:update` | Allow only explicitly supported fields such as `name` and `is_active`. |
| `DELETE` | `/api/admin/users/:id` | `users:delete` | Prefer soft-deactivation unless retention rules explicitly permit deletion. |

Never return the `password`, `reset_token`, or reset-token expiry columns. Use
parameterized SQL for every user-provided value. Validate positive numeric IDs,
email format, field lengths, and pagination bounds. Protect against an admin
deactivating or removing their own last administrator account.

## Revoke existing tokens when access changes

Deactivation must take effect for already-issued bearer tokens. In a database
transaction, update `um_users.is_active` and remove that user's auth-token
session rows. The token session data is JSON with `authToken: true` and
`userId`, so delete matching rows from `um_sessions` when the account is
deactivated or its roles are changed in a way that should take effect
immediately. `isAuthenticated` rejects inactive accounts, and checks the
session row on every request, so deleting those rows revokes their tokens.

When changing roles, keep `um_user_roles` writes transactional and enforce the
unique role assignment constraint. Grant admin permissions through controlled
seed or migration data, not through an unauthenticated endpoint. Add initial
roles and permissions such as `users:read`, `users:create`, `users:update`, and
`users:delete` in a repeatable migration or seed script. Do not assume a role
named `admin` has special meaning unless its permission rows are present.

## Register the router in the source app

In `src/app.ts`, import the router and mount it before the generated API router
is configured. For example, inside `configureRoutes()`:

```ts
this.app.use('/api/admin/users', adminUserRoutes);
```

The router should apply authentication and authorization on each route, for
example by chaining `isAuthenticated` and an application-owned
`requirePermission('users:read')` middleware. The existing generated API
authorization only checks `requiredPermission` values declared in
`src/api-config.json`; it does not automatically protect newly added Express
routes. Keep the permission check explicit for this router.

The existing tables are created with `CREATE TABLE IF NOT EXISTS`, which does
not alter tables in an existing deployment. If the implementation needs new
columns or indexes, create and apply a versioned migration before deploying the
new bundle.

## Build and install the package

From the repository root, with Node.js 20 or later:

```powershell
npm install
npm run build:pack
npm pack .\dist
```

`npm pack` creates a versioned `.tgz` tarball in the current directory. Install
that tarball in the consuming project, or publish the package to your private
registry and install it by name:

```powershell
npm install .\um-auth-api-1.0.0.tgz
```

Increment the version in `package.json` before making a release so the tarball
and registry package have a new version. The packed manifest declares Node.js
20+ and includes the runtime dependencies.

## Configure and start the packaged server

The bundle still needs its runtime configuration. Set database credentials
and strong unique `AUTH_TOKEN_SECRET` and `SESSION_SECRET` values through the
hosting platform's secret/environment configuration; do not put them in the
bundle or commit them. For local operation, create an environment file in the
process working directory. The package does not include `.env`.

When using the package as a library, initialize it with the database and
session configuration:

```ts
import { createApp } from 'um-auth-api';

const app = await createApp({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
}, {
  secret: process.env.SESSION_SECRET,
  cookie: { secure: true, httpOnly: true, sameSite: 'lax' },
});

app.listen(Number(process.env.PORT || 3000));
```

Use HTTPS in production and configure proxy/cookie behavior to match the
hosting setup. The convenience `createApp()` initializes tables and returns an
Express application; it does not start listening by itself. The published
package also does not provide a separate CLI server command.

### Pass Google OAuth config from the parent app

`createApp()` accepts a third argument typed as `GoogleOAuthConfig`. Read the
credentials from the parent application's existing config or secret manager
and pass them directly; the package does not need Google credentials in its
own `.env`:

```ts
import { createApp, GoogleOAuthConfig } from 'um-auth-api';

const googleOAuth: GoogleOAuthConfig = {
  clientId: parentConfig.google.clientId,
  clientSecret: parentConfig.google.clientSecret,
  callbackUrl: parentConfig.google.callbackUrl,
};

const app = await createApp(databaseConfig, sessionConfig, googleOAuth);
```

The `callbackUrl` must exactly match an authorized redirect URI configured in
the Google OAuth client. `clientId` and `clientSecret` are required together.
For compatibility, standalone deployments can still provide
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` as
environment variables; explicit values passed to `createApp()` take
precedence.

## Release checklist

- Confirm the new routes are included in `src/index.ts` exports only if package
  consumers need to mount or call them directly.
- Ensure the router is mounted before the generated `/api` router.
- Add migrations or seed steps for new schema, roles, and permissions.
- Verify each operation with a normal account, an authorized admin, and an
  admin missing the required permission.
- Check responses never contain hashes, reset tokens, or internal session
  data.
- Build the package, install the tarball into a clean consumer project, and
  confirm startup, login, and user administration work with environment
  configuration supplied by that consumer.
