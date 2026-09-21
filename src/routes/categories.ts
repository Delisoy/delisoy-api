import { Router } from 'express';
import { categories } from '../data/seed';

const r = Router();
r.get('/', (_req, res) => {
  res.json({ data: categories });
});
export default r;
