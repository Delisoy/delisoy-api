import { z } from 'zod';
import { selectionSchema } from '../schemas/selection';
import type { Part } from './finance';

export const correctionInput = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  itemId: z.uuid(),
  addonIds: z.array(z.string().min(1).max(100)).min(1).max(100).refine(ids => new Set(ids).size === ids.length),
  reason: z.string().trim().min(3).max(200),
  qrisReceived: z.number().int().min(0).max(2147483647).nullable(),
});

type Line = { id: string; product_id: string; name: string; summary: string; quantity: number; unit_price: number; selection: unknown; finance_components: Part[] | null; finance_costs: Part[] | null };

export function editableLine(line: Line) {
  const parsed = selectionSchema.safeParse(line.selection);
  const parts = line.finance_components;
  if (!parsed.success || !parts) return;
  const { toppings, note } = parsed.data;
  const addons = parts.filter(part => part.kind === 'Add-on');
  if (!addons.length || addons.length !== toppings.length || new Set(toppings).size !== toppings.length ||
      new Set(addons.map(part => part.id)).size !== addons.length ||
      addons.some(part => !toppings.includes(part.id) || part.units !== 1) ||
      parts.some(part => !Number.isSafeInteger(part.unitPrice) || part.unitPrice < 0 || part.kind === 'Unallocated') ||
      parts.filter(part => part.kind === 'Product' && part.id === line.product_id && part.units === 1).length !== 1 ||
      parts.reduce((sum, part) => sum + part.unitPrice * part.units, 0) !== line.unit_price) return;
  const costs = line.finance_costs;
  if (costs && (costs.length !== parts.length || parts.some(part =>
    costs.filter(cost => cost?.key === part.key && cost.id === part.id && cost.kind === part.kind && cost.unitPrice === part.unitPrice && cost.units === part.units).length !== 1))) return;

  const suffix = note ? ` · ${note}` : '';
  if (suffix && !line.summary.endsWith(suffix)) return;
  const summary = suffix ? line.summary.slice(0, -suffix.length) : line.summary;
  const marker = 'Add-ons: ';
  const boundary = summary.lastIndexOf(` · ${marker}`);
  if (boundary < 0 && !summary.startsWith(marker)) return;
  const baseSummary = boundary < 0 ? '' : summary.slice(0, boundary);
  const addonLabels = summary.slice((boundary < 0 ? 0 : boundary + 3) + marker.length).split(', ');

  return { line, selection: parsed.data, parts, addons, baseSummary, addonLabels };
}

export function removeAddons(editable: NonNullable<ReturnType<typeof editableLine>>, ids: string[]) {
  const { line, selection, parts, addons, baseSummary, addonLabels } = editable;
  const removed = addons.filter(part => ids.includes(part.id));
  if (!removed.length || removed.length !== ids.length) return;
  const keep = addons.filter(part => !ids.includes(part.id));
  const keptLabels = keep.map(part => {
    const index = addons.indexOf(part);
    const label = addonLabels[index];
    return label && (label === part.name || label.startsWith(`${part.name} (`) && label.endsWith(')')) ? label : part.name;
  });
  const subtotalReduction = removed.reduce((sum, part) => sum + part.unitPrice * line.quantity, 0);
  const retained = (part: Part) => part.kind !== 'Add-on' || !ids.includes(part.id);
  return {
    removed: removed.map(({ id, name, unitPrice }) => ({ id, name, unitPrice, quantity: line.quantity })),
    subtotalReduction,
    summary: [baseSummary, keep.length ? `Add-ons: ${keptLabels.join(', ')}` : '', selection.note].filter(Boolean).join(' · ') || line.name,
    unitPrice: line.unit_price - subtotalReduction / line.quantity,
    selection: { ...selection, toppings: selection.toppings.filter(id => !ids.includes(id)) },
    parts: parts.filter(retained),
    costs: line.finance_costs?.filter(retained) ?? null,
  };
}
