DELETE FROM products
WHERE NOT active AND id IN (
  'custom-bowl',
  'matcha-soy-milk',
  'roasted-tea-soy',
  'classic-tang-yuan',
  'black-sesame-tang-yuan',
  'sesame-mochi',
  'kinako-dust'
);
