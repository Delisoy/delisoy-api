import { Router } from 'express';
import { createOrderSchema } from '../schemas/createOrder';
import { createCartItem } from '../lib/customization';
import { cartTotals, calculateSoyBeans } from '../lib/pricing';
import { orders, nextQueue, nextOrderId, loyalty } from '../data/store';
import { AppError } from '../lib/errors';
import { z } from 'zod';

const r = Router();

r.get('/', (req, res, next) => {
  const status = req.query.status as string | undefined;
  if (
    status &&
    !['Confirmed', 'Preparing', 'Ready', 'Completed'].includes(status)
  ) {
    return next(
      new AppError('VALIDATION_ERROR', 400, 'Invalid status filter.'),
    );
  }
  let data = [...orders].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );
  if (status) data = data.filter((o) => o.status === status);
  res.json({ data, meta: { total: data.length } });
});

r.get('/:id', (req, res, next) => {
  const order = orders.find((o) => o.id === req.params.id);
  if (!order) return next(new AppError('NOT_FOUND', 404, 'Order not found.'));
  res.json({ data: order });
});

r.post('/', (req, res, next) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success)
    return next(
      new AppError(
        'VALIDATION_ERROR',
        400,
        'Please check your order.',
        parsed.error.issues,
      ),
    );
  const { items, contact, voucher, note } = parsed.data;

  if (!items.length)
    return next(new AppError('EMPTY_BAG', 422, 'Your bag is empty.'));
  if (
    typeof voucher === 'string' &&
    !['WELCOME10', 'SOYDAY5'].includes(voucher)
  ) {
    return next(new AppError('VOUCHER_INVALID', 422, 'Voucher not found.'));
  }

  try {
    const enriched = items.map((it, idx) => {
      const draft = createCartItem(it.productId, it.selection, it.quantity);
      return {
        id: `item-${Date.now()}-${idx}`,
        productId: it.productId,
        name: draft.name,
        image: draft.image,
        summary: draft.summary,
        unitPrice: draft.unitPrice,
        quantity: it.quantity,
        selection: draft.selection,
      };
    });
    const voucherCode =
      voucher === false ? false : (voucher as 'WELCOME10' | 'SOYDAY5' | false);
    const costs = cartTotals(enriched as never, voucherCode, contact.orderType);
    const total = costs.total;
    const rewardBeans = calculateSoyBeans(total);
    const trimmedNote = (note ?? '').trim().slice(0, 200);

    const order = {
      id: nextOrderId(),
      queue: nextQueue(),
      date: new Date().toISOString(),
      status: 'Confirmed' as const,
      type: contact.orderType,
      items: enriched,
      total,
      contact: `${contact.name.trim()} · ${contact.phone.trim()}`,
      address:
        contact.orderType === 'Delivery' ? contact.address.trim() : undefined,
      note: trimmedNote || undefined,
      costs,
      rewardBeans,
      rewardsGranted: false,
    };
    orders.unshift(order);
    res.status(201).json({ data: order });
  } catch (e: unknown) {
    return next(
      new AppError(
        'VALIDATION_ERROR',
        400,
        'Please check your order item choices.',
      ),
    );
  }
});

const patchSchema = z.union([
  z.object({ action: z.literal('advance') }),
  z.object({
    status: z.enum(['Confirmed', 'Preparing', 'Ready', 'Completed']),
  }),
]);

r.patch('/:id/status', (req, res, next) => {
  const order = orders.find((o) => o.id === req.params.id);
  if (!order) return next(new AppError('NOT_FOUND', 404, 'Order not found.'));

  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success)
    return next(
      new AppError(
        'VALIDATION_ERROR',
        400,
        'Invalid status action.',
        parsed.error.issues,
      ),
    );

  const orderFlow: Record<string, string> = {
    Confirmed: 'Preparing',
    Preparing: 'Ready',
    Ready: 'Completed',
  };
  let target: string | undefined;
  if ('action' in parsed.data) {
    target = orderFlow[order.status];
    if (!target)
      return next(new AppError('CONFLICT', 409, 'Order already completed.'));
  } else {
    target = parsed.data.status;
    // validate transition
    const allowed = orderFlow[order.status];
    if (target !== allowed) {
      // allow staying same? no, conflict if not next
      if (order.status === target)
        return next(
          new AppError('CONFLICT', 409, 'Order already in this status.'),
        );
      // also block skipping steps
      return next(
        new AppError(
          'CONFLICT',
          409,
          `Cannot transition from ${order.status} to ${target}.`,
        ),
      );
    }
  }

  order.status = target as never;
  if (order.status === 'Completed' && !order.rewardsGranted) {
    order.rewardsGranted = true;
    loyalty.beans += order.rewardBeans;
    loyalty.stamps += 1;
  }
  res.json({ data: order });
});

export default r;
