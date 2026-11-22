WITH recipe(id, name) AS (
  VALUES ('black-sesame', 'Black Sesame'), ('red-bean', 'Red Bean'), ('peanut', 'Peanut')
), bowl AS (
  SELECT id, customization->'includedFillings' AS fillings
  FROM products
  WHERE id = 'tang-yuan-soy-bowl'
), missing AS (
  SELECT jsonb_agg(jsonb_build_object('id', recipe.id, 'name', recipe.name, 'price', 0, 'description', '',
    'image', '/images/products/add-on/add-on-tang-yuan-' || recipe.id || '.webp') ORDER BY recipe.id) AS choices
  FROM recipe CROSS JOIN bowl
  WHERE NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(bowl.fillings->'choices', '[]'::jsonb)) AS choice
    WHERE choice->>'id' = recipe.id
  )
)
UPDATE products AS product
SET customization = jsonb_set(product.customization, '{includedFillings}',
  jsonb_build_object('label', COALESCE(bowl.fillings->>'label', 'Choose Tangyuan Fillings'),
    'mode', 'fixed', 'requiredTotal', 3,
    'choices', COALESCE(bowl.fillings->'choices', '[]'::jsonb) || COALESCE(missing.choices, '[]'::jsonb)))
FROM bowl CROSS JOIN missing
WHERE product.id = bowl.id AND bowl.fillings->>'mode' IS NULL;
