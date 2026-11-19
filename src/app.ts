import express from 'express';
import cors from 'cors';
import catalogRouter from './routes/user/catalog';
import cartRouter from './routes/user/cart';
import checkoutRouter from './routes/user/checkout';
import ordersRouter from './routes/user/orders';
import loyaltyRouter from './routes/user/loyalty';
import adminRouter from './routes/admin';
import { catalogImages } from './routes/catalog-images';
import { pool, validateDatabaseConfig } from './db/pool';
import { AppError, errorBody, errorMessage } from './lib/errors';
import authRouter, { authenticate, protectOrigin } from './routes/auth';

const app = express();
app.use(
  cors({
    credentials: true,
    origin: (process.env.CORS_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  }),
);
app.use(express.json({ limit: '1mb' }));
app.use('/api', protectOrigin, authenticate);

const api = express.Router();
api.use('/auth', authRouter);
api.use('/catalog-images', catalogImages);
api.use('/', catalogRouter);
api.use('/cart', cartRouter);
api.use('/checkout', checkoutRouter);
api.use('/orders', ordersRouter);
api.use('/loyalty', loyaltyRouter);
api.use('/admin', adminRouter);
api.get('/health', (_req, res) => res.json({ data: { ok: true } }));
api.get('/ready', async (_req, res) => {
  try {
    validateDatabaseConfig();
    await pool.query('SELECT 1 FROM schema_migrations LIMIT 1');
    const { loadCatalog } = await import('./db/catalog');
    await loadCatalog();
    res.json({ data: { ok: true } });
  } catch {
    res.status(503).json({ data: { ok: false } });
  }
});

app.use('/api', api);

// 404 for unknown api routes
app.use('/api', (_req, _res, next) =>
  next(new AppError('NOT_FOUND', 404, 'Not found.')),
);

// error handler
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    if (err instanceof AppError) {
      return res
        .status(err.http)
        .json(errorBody(err.code, err.message, err.details ?? []));
    }
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String(err.code)
        : '';
    if (['40001', '40P01', '23505'].includes(code))
      return res
        .status(409)
        .json(
          errorBody(
            'CONFLICT',
            'Concurrent change or duplicate record. Retry if appropriate.',
          ),
        );
    if (['23503', '23514', '22003'].includes(code))
      return res
        .status(400)
        .json(errorBody('VALIDATION_ERROR', errorMessage('VALIDATION_ERROR')));
    console.error('Request failed. Internal error details withheld.');
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number(err.status)
        : 500;
    if (status === 413)
      return res.status(413).json(errorBody('VALIDATION_ERROR', 'This file is too large. Choose a smaller image.'));
    if (status === 400)
      return res
        .status(400)
        .json(errorBody('VALIDATION_ERROR', errorMessage('VALIDATION_ERROR')));
    return res
      .status(500)
      .json(errorBody('INTERNAL_ERROR', errorMessage('INTERNAL_ERROR')));
  },
);

// fallback 404
app.use((_req, res) =>
  res.status(404).json(errorBody('NOT_FOUND', 'Not found.')),
);

const PORT = process.env.PORT ? Number(process.env.PORT) : 3001;
if (require.main === module) {
  void (async () => {
    validateDatabaseConfig();
    await pool.query('SELECT 1');
    const { loadCatalog } = await import('./db/catalog');
    await loadCatalog();
    const server = app.listen(PORT, () =>
      console.log(`Delisoy API listening on http://localhost:${PORT}/api`),
    );
    const shutdown = () => {
      const timer = setTimeout(() => process.exit(1), 10000).unref();
      server.close(() => {
        void pool.end().finally(() => clearTimeout(timer));
      });
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  })().catch(async () => {
    console.error(
      'Startup failed. Check DATABASE_URL, database availability, migrations and seed.',
    );
    process.exitCode = 1;
    await pool.end();
  });
}

export default app;
