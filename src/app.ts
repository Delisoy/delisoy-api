import express from 'express';
import cors from 'cors';
import categoriesRouter from './routes/categories';
import productsRouter from './routes/products';
import customizationRouter from './routes/customization';
import cartRouter from './routes/cart';
import ordersRouter from './routes/orders';
import cafeRouter from './routes/cafe';
import promotionsRouter from './routes/promotions';
import loyaltyRouter from './routes/loyalty';
import rewardsRouter from './routes/rewards';
import vouchersRouter from './routes/vouchers';
import { AppError, errorBody, errorMessage } from './lib/errors';

const app = express();
app.use(cors());
app.use(express.json());

const api = express.Router();
api.use('/categories', categoriesRouter);
api.use('/products', productsRouter);
api.use('/customization', customizationRouter);
api.use('/cart', cartRouter);
api.use('/orders', ordersRouter);
api.use('/cafe', cafeRouter);
api.use('/promotions', promotionsRouter);
api.use('/loyalty', loyaltyRouter);
api.use('/rewards', rewardsRouter);
api.use('/vouchers', vouchersRouter);
api.get('/health', (_req, res) => res.json({ data: { ok: true } }));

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
    console.error(err);
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number(err.status)
        : 500;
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
  app.listen(PORT, () =>
    console.log(`Delisoy API listening on http://localhost:${PORT}/api`),
  );
}

export default app;
