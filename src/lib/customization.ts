import type { Catalog } from '../db/catalog';
import type { CartDraft, Product, Selection } from '../types/shop';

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
    temperature: product.customization.temperature,
    sweetness: product.customization.temperature && product.sugarLevels?.length!==0 ? (product.defaultSugar ?? 50) : undefined,
    ice: product.defaultIce ?? undefined,
    toppings: [],
    note: '',
  };
}

export function createCartItem(
  productId: string,
  selection: Selection,
  catalog: Catalog,
  quantity = 1,
): CartDraft {
  const {
    products: allProducts,
    customization: { bowlBases, broths, toppings, sweetnessOptions },
  } = catalog;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99)
    throw new Error('Choose a quantity between 1 and 99.');
  const product = allProducts.find((item) => item.id === productId);
  if (product?.available === false) throw new Error('This product is sold out.');
  const bowl = selection.kind === 'bowl';
  if (bowl ? productId !== 'custom-bowl' || !product : !product || productId === 'custom-bowl')
    throw new Error('This product is no longer on the menu.');
  const base = (bowl ? bowlBases : product!.customization.bases).find(
    (c) => c.id === selection.baseId,
  );
  const broth = bowl
    ? broths.find((c) => c.id === selection.brothId)
    : undefined;
  if (bowl && (!base || !broth))
    throw new Error('Please select a base and broth.');
  if (
    !bowl &&
    (selection.brothId !== undefined ||
      (product!.customization.bases.length
        ? !base
        : selection.baseId !== undefined))
  )
    throw new Error('Please choose an available base.');
  const availableToppings = bowl ? toppings : product!.customization.toppings;
  const selectedToppings = availableToppings.filter((c) =>
    selection.toppings.includes(c.id),
  );
  if (
    new Set(selection.toppings).size !== selection.toppings.length ||
    selectedToppings.length !== selection.toppings.length ||
    selectedToppings.length > (product?.maxToppings ?? (bowl ? MAX_BOWL_TOPPINGS : availableToppings.length))
  )
    throw new Error('Please check your topping choices.');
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
    toppings: [...selection.toppings].sort(),
    note: selection.note.trim(),
  };
  return {
    productId,
    name: bowl ? 'Your Signature Soy Bowl' : product!.name,
    image: bowl ? base!.image : product!.image,
    quantity,
    selection: normalized,
    unitPrice:
      (bowl
        ? base!.price + broth!.price
        : product!.price + (base?.price ?? 0)) +
      selectedToppings.reduce((s, c) => s + c.price, 0),
    summary:
      [
        base?.name,
        broth?.name,
        selection.temperature,
        selection.ice,
        selection.sweetness === undefined
          ? undefined
          : `${selection.sweetness}% sweetness`,
        ...selectedToppings.map((c) => c.name),
        normalized.note,
      ]
        .filter(Boolean)
        .join(' · ') || product!.description,
  };
}
