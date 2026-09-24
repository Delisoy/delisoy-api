import { Router } from 'express';
import {
  bowlBases,
  broths,
  toppings,
  productToppings,
  sweetnessOptions,
} from '../data/seed';
import { MAX_BOWL_TOPPINGS } from '../lib/customization';

const r = Router();
r.get('/options', (_req, res) => {
  res.json({
    data: {
      bowlBases,
      broths,
      toppings,
      productToppings,
      sweetnessOptions,
      maxBowlToppings: MAX_BOWL_TOPPINGS,
    },
  });
});
export default r;
