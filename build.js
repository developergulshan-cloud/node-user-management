const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');

const root = __dirname;
const outputDir = path.join(root, 'dist');
const packageJson = require(path.join(root, 'package.json'));
const pack = process.argv.includes('--pack');

async function main() {
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });

  await build({
    entryPoints: [path.join(root, 'src/index.ts')],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile: path.join(outputDir, 'index.js'),
    // Bundle installed runtime dependencies into the one-file package.
    packages: 'bundle',
    external: [],
    sourcemap: false,
    legalComments: 'none',
  });

  // Keep the public declaration surface in one file, matching the JS bundle.
  // Runtime implementation details remain private to index.js.
  const declarations = `import type { RequestHandler, Router } from 'express';
\nexport interface UmUser { id: number; email: string; password: string; name: string | null; attrs: Record<string, unknown> | null; is_active: number | null; reset_token: string | null; reset_token_expiry: Date | null; created_at: Date | null; updated_at: Date | null; }
export interface SafeUser { id: number; email: string; name: string | null; }
export interface SessionConfig { name?: string; secret?: string; resave?: boolean; saveUninitialized?: boolean; cookie?: { httpOnly?: boolean; secure?: boolean; maxAge?: number; sameSite?: 'strict' | 'lax' | 'none'; }; }
export interface GoogleOAuthConfig { clientId: string; clientSecret: string; callbackUrl?: string; }
export interface DatabaseConfig { host?: string; port?: number; user?: string; password?: string; database?: string; waitForConnections?: boolean; connectionLimit?: number; queueLimit?: number; }
export declare class DatabaseConnection { constructor(config: DatabaseConfig); initialize(): Promise<void>; getPool(): unknown; query<T = unknown>(sql: string, params?: unknown[]): Promise<T>; close(): Promise<void>; }
export declare class SessionStore { store: unknown; constructor(dbPool: unknown); getStore(): unknown; }
export declare class AppServer { app: import('express').Application; port: string | number; constructor(databaseConfig?: DatabaseConfig, sessionConfig?: SessionConfig, googleOAuthConfig?: GoogleOAuthConfig); init(): Promise<void>; listen(callback?: () => void): void; }
export declare function createApp(databaseConfig: DatabaseConfig, sessionConfig?: SessionConfig, googleOAuthConfig?: GoogleOAuthConfig): Promise<import('express').Application>;
export declare const authRoutes: Router;
export declare const authMiddleware: Record<string, unknown>;
export declare function ensureAuthenticated(req: unknown, res: unknown, next: (error?: unknown) => void): void;
export declare function isAuthenticated(req: unknown, res: unknown, next: (error?: unknown) => void): Promise<void>;
export declare function isNotAuthenticated(req: unknown, res: unknown, next: (error?: unknown) => void): void;
export declare function isActive(req: unknown, res: unknown, next: (error?: unknown) => void): void;
export declare const csrfProtection: RequestHandler;
export declare function addCsrfToken(req: unknown, res: unknown, next: (error?: unknown) => void): void;
export declare function csrfErrorHandler(error: Error, req: unknown, res: unknown, next: (error?: unknown) => void): void;
export declare function createRateLimiter(maxRequests?: number, windowMs?: number): RequestHandler;
export declare function sanitizeInput(req: unknown, res: unknown, next: (error?: unknown) => void): void;
export declare function securityHeaders(req: unknown, res: unknown, next: (error?: unknown) => void): void;
export declare function validateEmail(email: string): boolean;
export declare function validatePassword(password: string): boolean;
export declare function toSafeUser(user: UmUser): SafeUser;
export default AppServer;
`;
  fs.writeFileSync(path.join(outputDir, 'index.d.ts'), declarations, 'utf8');

  if (pack) {
    const packedManifest = {
      name: packageJson.name,
      version: packageJson.version,
      description: packageJson.description,
      license: packageJson.license,
      main: 'index.js',
      types: 'index.d.ts',
      exports: { '.': { types: './index.d.ts', require: './index.js', default: './index.js' } },
      engines: packageJson.engines || { node: '>=20' },
      dependencies: packageJson.dependencies,
    };
    fs.writeFileSync(path.join(outputDir, 'package.json'), `${JSON.stringify(packedManifest, null, 2)}\n`, 'utf8');
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
