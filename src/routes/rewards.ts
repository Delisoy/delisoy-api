import { Router } from 'express';
import { rewards } from '../data/seed';

const r = Router();
r.get('/', (_req, res) => res.json({ data: rewards }));
export default r;
