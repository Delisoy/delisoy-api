WITH updated_toppings AS (
  SELECT p.id, COALESCE((
    SELECT jsonb_agg(choice ORDER BY position)
    FROM jsonb_array_elements(p.customization->'toppings') WITH ORDINALITY AS t(choice, position)
    WHERE choice->>'id' IS DISTINCT FROM 'chrysanthemum-tea-jelly'
  ), '[]'::jsonb) AS toppings
  FROM products p
  WHERE p.active AND p.customization->'toppings' @> '[{"id":"chrysanthemum-tea-jelly"}]'
)
UPDATE products p
SET customization = jsonb_set(p.customization, '{toppings}', u.toppings),
    options = CASE
      WHEN (p.options->>'maxToppings')::integer > jsonb_array_length(u.toppings)
      THEN jsonb_set(p.options, '{maxToppings}', to_jsonb(jsonb_array_length(u.toppings)))
      ELSE p.options
    END
FROM updated_toppings u
WHERE p.id = u.id;
