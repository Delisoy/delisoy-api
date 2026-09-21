import { Router } from 'express';
import { cafe } from '../data/seed';

const r = Router();
r.get('/', (_req, res) => res.json({ data: cafe }));
export default r;
