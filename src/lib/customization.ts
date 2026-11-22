import type { Catalog } from '../db/catalog';
import type { CartDraft, Product, Selection } from '../types/shop';
import { priceParts, type Part } from './finance';
import { tangyuanFillingIds } from './tangyuan';

export const MAX_BOWL_TOPPINGS = 4;

export function defaultSelection(product?: Product): Selection {
  if (!product)
    return {
      kind: 'bowl',
      baseId: 'pudding',
      brothId: 'classic',
      temperature: 'Warm',
      sweetness: 50,
      toppings: [],
      note: '',
    };
  return {
    kind: 'product',
    baseId: product.customization.defaultBase,
    brothId: product.customization.defaultBrothId,
    temperature: product.customization.temperature,
    sweetness: product.customization.temperature && product.sugarLevels?.length!==0 ? (product.defaultSugar ?? 50) : undefined,
    ice: product.customization.temperature === 'Cold' ? product.defaultIce ?? undefined : undefined,
    toppings: [],
    note: '',
  };
}

export function createCartItem(
  productId: string,
  selection: Selection,
  catalog: Catalog,
  quantity = 1,
): CartDraft & { financeParts: Part[] } {
  const {
    products: allProducts,
    customization: { bowlBases, broths, toppings, sweetnessOptions },
  } = catalog;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99)
    throw new Error('Choose a quantity between 1 and 99.');
  const product = allProducts.find((item) => item.id === productId);
  if (product?.available === false) throw new Error(`${product.name} is sold out. Remove it from your bag and try again.`);
  const bowl = selection.kind === 'bowl';
  if (bowl ? productId !== 'custom-bowl' || !product : !product || productId === 'custom-bowl')
    throw new Error('This product is no longer on the menu.');
  const base = (bowl ? bowlBases : product!.customization.bases).find(
    (c) => c.id === selection.baseId,
  );
  const broth = bowl
    ? broths.find((c) => c.id === selection.brothId)
    : product!.customization.broths?.find((c) => c.id === selection.brothId);
  if (bowl && (!base || !broth))
    throw new Error('Please select a base and broth.');
  if (
    !bowl &&
    (product!.customization.bases.length
        ? !base
        : selection.baseId !== undefined)
  )
    throw new Error('Please choose an available base.');
  if (!bowl && (product!.customization.broths?.length ? !broth : selection.brothId !== undefined))
    throw new Error('Choose one available broth.');
  const group = bowl ? undefined : product!.customization.includedFillings;
  const requestedFillings = [...(selection.fillings ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  const fixedFillings = group?.mode === 'fixed' ? tangyuanFillingIds.map(id => ({ id, quantity: 1 })) : undefined;
  if (fixedFillings && requestedFillings.length && (
    requestedFillings.length !== fixedFillings.length ||
    requestedFillings.some(({ id, quantity }, index) => id !== fixedFillings[index].id || quantity !== 1)
  )) throw new Error('Tangyuan fillings have changed. Edit this bowl to review the fixed mix before ordering.');
  const fillings = fixedFillings ?? requestedFillings;
  if (
    group
      ? new Set(fillings.map((entry) => entry.id)).size !== fillings.length ||
        fillings.some(({ id, quantity }) => !group.choices.some((choice) => choice.id === id) || !Number.isInteger(quantity) || quantity < 1 || quantity > group.requiredTotal) ||
        fillings.reduce((sum, entry) => sum + entry.quantity, 0) !== group.requiredTotal
      : fillings.length > 0
  ) throw new Error(group ? `Choose exactly ${group.requiredTotal} included fillings per bowl.` : 'This product does not offer included fillings.');
  const availableToppings = bowl ? toppings : product!.customization.toppings;
  const selectedToppings = availableToppings.filter((c) =>
    selection.toppings.includes(c.id),
  );
  if (
    new Set(selection.toppings).size !== selection.toppings.length ||
    selectedToppings.length !== selection.toppings.length ||
    selectedToppings.length > (product?.maxToppings ?? (bowl ? MAX_BOWL_TOPPINGS : availableToppings.length))
  )
    throw new Error('Choose available add-ons, up to one portion per choice.');
  const customizable = bowl || !!product!.customization.temperature;
  if (
    customizable
      ? !(product?.temperatures ?? ['Warm', 'Cold']).includes(selection.temperature as 'Cold' | 'Warm') ||
        ((product?.sugarLevels ?? sweetnessOptions).length ? !(product?.sugarLevels ?? sweetnessOptions).includes(selection.sweetness ?? -1) : selection.sweetness!==undefined)
      : selection.temperature !== undefined || selection.sweetness !== undefined
  )
    throw new Error('Please check temperature and sweetness.');
  if (selection.ice !== undefined && (selection.temperature !== 'Cold' || !product?.iceLevels?.includes(selection.ice))) throw new Error('Please check ice selection.');
  if (selection.note.length > 200)
    throw new Error('Keep your note within 200 characters.');
  const normalized: Selection = {
    ...selection,
    fillings: fillings.length ? fillings : undefined,
    toppings: [...selection.toppings].sort(),
    note: selection.note.trim(),
  };
  const name = bowl ? 'Your Signature Soy Bowl' : product!.name;
  const basePrice = bowl ? base!.price + broth!.price : product!.price + (base?.price ?? 0);
  return {
    productId,
    name,
    image: bowl ? base!.image : product!.image,
    quantity,
    selection: normalized,
    unitPrice: basePrice + selectedToppings.reduce((s, c) => s + c.price, 0),
    financeParts: priceParts({ id: productId, name, price: basePrice }, selectedToppings, [
      ...(base ? [{ kind: 'Base' as const, id: base.id, name: base.name, units: 1 }] : []),
      ...(broth ? [{ kind: 'Broth' as const, id: broth.id, name: broth.name, units: 1 }] : []),
      ...fillings.map(({ id, quantity }) => ({ kind: 'Filling' as const, id, name: group!.choices.find(choice => choice.id === id)!.name, units: quantity })),
    ]),
    summary:
      [
        base?.name,
        broth?.name,
        selection.temperature,
        selection.ice,
        selection.sweetness === undefined
          ? undefined
          : `${selection.sweetness}% sweetness`,
        ...(group ? [`Included: ${fillings.map(({ id, quantity }) => `${quantity} × ${group.choices.find((choice) => choice.id === id)!.name}`).join(', ')}`] : []),
        ...(selectedToppings.length ? [`Add-ons: ${selectedToppings.map((c) => c.portion ? `${c.name} (${c.portion})` : c.name).join(', ')}`] : []),
        normalized.note,
      ]
        .filter(Boolean)
        .join(' · ') || product!.description,
  };
}
