import { Router } from 'express';
import { loyalty } from '../data/store';

const r = Router();
r.get('/summary', (_req, res) => {
  res.json({ data: loyalty });
});
export default r;
