import { Router } from 'express';
import { promotions } from '../data/seed';

const r = Router();
r.get('/', (_req, res) => res.json({ data: promotions }));
export default r;
