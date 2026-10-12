import { Router } from 'express';
import { requireUser } from '../../middleware/auth';
import { pool } from '../../db/pool';
import { loadCatalog } from '../../db/catalog';

const r = Router();
r.use(requireUser);
r.get('/summary', async (_req, res) => {
  const { rows } = await pool.query(
    'SELECT beans, stamps FROM loyalty WHERE customer_id = $1',
    [res.locals.identity!.subject],
  );
  res.json({
    data: {
      ...(await loadCatalog()).loyaltyRules,
      ...(rows[0] ?? { beans: 0, stamps: 0 }),
    },
  });
});
export default r;
