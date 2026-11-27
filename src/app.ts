import express, { Application, Request, Response, NextFunction } from 'express';
import session from 'express-session';
import cors from 'cors';
import dotenv from 'dotenv';
import { DatabaseConfig, DatabaseConnection } from './config/db';

import { SessionStore } from './config/session';
import { initUserModel } from './models/userModel';
import passport, { configureGoogleStrategy } from './config/passport';
import authRoutes from './routes/authRoutes';
import dabApi from 'dynamic-api-builder-js';
import { DabConfig, DabRouterOptions } from 'dynamic-api-builder-js';
import cookieParser from 'cookie-parser';
import { GoogleOAuthConfig, SessionConfig } from './types/user';
import { isAuthenticated } from './middleware/auth';
// const dabAPI = require('dynamic-api-builder-js');
const mysqlapis = require('./api-config.json');


dotenv.config();
export class AppServer {
  public app: Application;
  public port: number | string;
  private isProd: boolean;
  private sessionStore: any;
  private dbConnection?: DatabaseConnection;
  private sessionConfig: SessionConfig;
  private googleOAuthConfig?: GoogleOAuthConfig;

  constructor(
    private databaseConfig?: DatabaseConfig,
    sessionConfig?: SessionConfig,
    googleOAuthConfig?: GoogleOAuthConfig
  ) {
    this.app = express();
    this.port = 3000;
    this.isProd = false;
    this.sessionConfig = sessionConfig || {};
    this.googleOAuthConfig = googleOAuthConfig;
    // DB and session store initialization is done in `init()`
  }

  public async init(): Promise<void> {
    this.dbConnection = new DatabaseConnection(this.databaseConfig || {} as DatabaseConfig);
    await this.dbConnection.initialize();

    this.sessionStore = new SessionStore(this.dbConnection.getPool()).getStore();

    // Initialize user model with the same DB pool
    initUserModel(this.dbConnection.getPool());
    configureGoogleStrategy(this.googleOAuthConfig);

    this.configureMiddleware();
    this.configureRoutes();
    this.configureApis();
  }

  private configureMiddleware() {
    this.app.use(express.json());
    this.app.use(cookieParser());
    this.app.use(express.urlencoded({ extended: true }));

    this.app.use(
      cors({
        origin: true,
        credentials: false,
      })
    );

    const sessionConfig = {
      name: this.sessionConfig.name || 'connect.sid',
      secret: this.sessionConfig.secret || process.env.SESSION_SECRET || 'dev-secret',
      store: this.sessionStore,
      resave: this.sessionConfig.resave !== undefined ? this.sessionConfig.resave : false,
      saveUninitialized: this.sessionConfig.saveUninitialized !== undefined ? this.sessionConfig.saveUninitialized : false,
      cookie: {
        httpOnly: this.sessionConfig.cookie?.httpOnly !== undefined ? this.sessionConfig.cookie.httpOnly : true,
        secure: this.sessionConfig.cookie?.secure !== undefined ? this.sessionConfig.cookie.secure : this.isProd,
        maxAge: this.sessionConfig.cookie?.maxAge || 24 * 60 * 60 * 1000,
        sameSite: this.sessionConfig.cookie?.sameSite || 'lax' as const,
      },
    };

    this.app.use(session(sessionConfig));

    this.app.use(passport.initialize());
    this.app.use(passport.session());
  }

  private configureRoutes() {
    this.app.use('/api/auth', authRoutes);
    this.app.get('/health', (_req: Request, res: Response) => {
      res.json({ success: true, message: 'OK' });
    });
  }

  private configureApis() {
    const mysqlconfig: DabConfig = {
      type: 'mysql',
      database: {
        host: this.databaseConfig?.host,
        user: this.databaseConfig?.user,
        password: this.databaseConfig?.password,
        database: this.databaseConfig?.database,
        port: this.databaseConfig?.port,
      },
      apis: mysqlapis.apis,
    };

    const mysqlApiConfig = dabApi(mysqlconfig).router;
    const permissionApis = mysqlapis.apis as Array<{
      endpoint: string;
      method: string;
      requiredPermission?: string;
    }>;

    // DAB doesn't interpret authorization metadata in JSON, so enforce it in
    // Express before requests reach the generated router.
    this.app.use('/api', (req: Request, res: Response, next: NextFunction) => {
      const matchingApi = permissionApis.find((api) => {
        if (api.method !== req.method || !api.requiredPermission) return false;
        const routePattern = new RegExp(`^${api.endpoint.replace(/:[^/]+/g, '[^/]+')}/?$`);
        return routePattern.test(req.path);
      });
      if (!matchingApi?.requiredPermission) return next();

      isAuthenticated(req, res, () => {
        const userId = (req.user as { id?: number } | undefined)?.id;
        if (!userId) {
          return res.status(401).json({ success: false, message: 'Authentication required' });
        }
        this.dbConnection!.getPool().execute(
          `SELECT 1
           FROM um_user_roles ur
           INNER JOIN um_permissions p ON p.um_roles_id = ur.role_id
           WHERE ur.user_id = ? AND p.name = ?
           LIMIT 1`,
          [userId, matchingApi.requiredPermission]
        ).then(([rows]) => {
          if ((rows as unknown[]).length === 0) {
            return res.status(403).json({ success: false, message: 'Permission denied' });
          }
          next();
        }).catch(next);
      });
    });
    this.app.use('/api', mysqlApiConfig);
    return mysqlApiConfig;
  }

  public listen(callback?: () => void) {
    const p = this.port;
    this.app.listen(p, () => {
      console.log(`Server running on http://localhost:${p}`);
      if (callback) callback();
    });
  }
}


// Preserve existing startup behavior when file is run directly
if (require.main === module) {
  const databaseConfig: DatabaseConfig = {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  };

  if (databaseConfig.port !== undefined &&
    (!Number.isInteger(databaseConfig.port) || databaseConfig.port < 1 || databaseConfig.port > 65535)) {
    throw new Error('DB_PORT must be an integer between 1 and 65535');
  }

  const sessionConfig: SessionConfig = {
    name: 'connect.sid',
    secret: process.env.SESSION_SECRET || 'dev-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: false,
      maxAge: 24 * 60 * 60 * 1000,
      sameSite: 'lax',
    },
  };

  const server = new AppServer(databaseConfig, sessionConfig);
  (async () => {
    try {
      await server.init();
      server.listen();
    } catch (err) {
      console.error('Failed to start server:', err);
      process.exit(1);
    }
  })();
}
