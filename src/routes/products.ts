import { Router } from 'express';
import { allProducts, products } from '../data/seed';
import { AppError } from '../lib/errors';

const r = Router();

r.get('/', (req, res) => {
  const q =
    typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const category =
    typeof req.query.category === 'string' ? req.query.category : 'All';
  let data = products;
  if (category && category !== 'All')
    data = data.filter((p) => p.category === category);
  if (q)
    data = data.filter((p) =>
      `${p.name} ${p.description}`.toLowerCase().includes(q),
    );
  res.json({ data, meta: { total: data.length } });
});

r.get('/:id', (req, res, next) => {
  if (req.params.id === 'custom-bowl')
    return next(new AppError('NOT_FOUND', 404, 'Product not found.'));
  const product = allProducts.find((p) => p.id === req.params.id);
  if (!product)
    return next(new AppError('NOT_FOUND', 404, 'Product not found.'));
  if (product.category === 'Toppings') {
    // pairing products are also valid via allProducts but spec says custom-bowl 404, others return. Keep as is.
  }
  res.json({ data: product });
});

export default r;
