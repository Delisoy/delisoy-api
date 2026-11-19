CREATE TABLE catalog_images (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 614400)
);

INSERT INTO categories(name, position) VALUES ('Soy Drinks', -2), ('Soy Desserts', -1)
ON CONFLICT DO NOTHING;

UPDATE products SET active = false WHERE id IN (
  'custom-bowl', 'matcha-soy-milk', 'roasted-tea-soy', 'classic-tang-yuan',
  'black-sesame-tang-yuan', 'sesame-mochi', 'kinako-dust'
);

WITH addons AS (
  SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', id, 'name', name, 'description', '', 'price', price, 'portion', portion,
    'image', '/images/products/add-on/add-on-' || asset || '.webp'
  )) ORDER BY position) AS choices
  FROM (VALUES
    (1,'soy-pudding','Soy Pudding',4000,NULL,'soy-pudding'),
    (2,'jasmine-tea-jelly','Jasmine Tea Jelly',3000,NULL,'jasmine-tea-jelly'),
    (3,'chrysanthemum-tea-jelly','Chrysanthemum Tea Jelly',3000,NULL,'chrysanthemum-tea-jelly'),
    (4,'qq-ball','QQ Ball',4000,'3 pcs','qq-ball'),
    (5,'extra-black-sesame','Tangyuan Black Sesame',5000,'1 pc','tang-yuan-black-sesame'),
    (6,'extra-red-bean','Tangyuan Red Bean',5000,'1 pc','tang-yuan-red-bean'),
    (7,'extra-peanut','Tangyuan Peanut',5000,'1 pc','tang-yuan-peanut')
  ) AS t(position,id,name,price,portion,asset)
), broths AS (
  SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'description', '', 'price', 0,
    'image', '/images/products/kuah/kuah-' || id || '.webp') ORDER BY position) AS choices
  FROM (VALUES (1,'soy-milk','Soy Milk'), (2,'jasmine-milk-tea','Jasmine Milk Tea'),
    (3,'chocolate-soy-milk','Chocolate Soy Milk')) AS t(position,id,name)
), fillings AS (
  SELECT jsonb_build_object('label', 'Choose Tangyuan Fillings', 'requiredTotal', 3,
    'choices', jsonb_agg(jsonb_build_object('id', id, 'name', name, 'description', '', 'price', 0,
     'image', '/images/products/add-on/add-on-tang-yuan-' || id || '.webp') ORDER BY position)) AS config
  FROM (VALUES (1,'black-sesame','Black Sesame'), (2,'red-bean','Red Bean'), (3,'peanut','Peanut')) AS t(position,id,name)
), menu AS (
  SELECT * FROM (VALUES
    (1,'classic-soy-milk','Classic Soy Milk','Soy Drinks',15000,'soy-drink/delisoy-original-soy-drink'),
    (2,'jasmine-soy-tea','Jasmine Soy Milk Tea','Soy Drinks',18000,'soy-drink/delisoy-jasmine-soy-milk-tea'),
    (3,'chocolate-soy-milk','Chocolate Soy Milk','Soy Drinks',18000,'soy-drink/delisoy-chocolate-soy-drink'),
    (4,'brown-sugar-pudding','Soy Pudding Bowl','Soy Desserts',18000,'soy-pudding/soy-pudding-bowl'),
    (5,'tang-yuan-soy-bowl','Tangyuan Bowl (3 pcs)','Soy Desserts',25000,'tangyuan/tang-yuan-bowl'),
    (6,'deli-signature-bowl','Deli Signature Bowl','Soy Desserts',28000,'deli-signature-bowl')
  ) AS t(position,id,name,category,price,asset)
)
INSERT INTO products(id, name, short_name, description, category, price, image, customization, options, position)
SELECT id, name, name, CASE WHEN id = 'deli-signature-bowl' THEN 'Silky pudding. Chewy bites.' ELSE '' END, category, price,
  '/images/products/' || asset || '.webp',
  jsonb_strip_nulls(jsonb_build_object('bases','[]'::jsonb,
    'toppings', CASE WHEN category = 'Soy Drinks' THEN jsonb_build_array(addons.choices->0) ELSE addons.choices END,
    'broths', CASE WHEN category = 'Soy Desserts' THEN broths.choices END,
    'includedFillings', CASE WHEN id = 'tang-yuan-soy-bowl' THEN fillings.config END)),
  jsonb_build_object('imageAlt',name,'sugarLevels','[]'::jsonb,'defaultSugar',NULL,
    'temperatures','[]'::jsonb,'iceLevels','[]'::jsonb,'defaultIce',NULL,
    'maxToppings', CASE WHEN category = 'Soy Drinks' THEN 1 ELSE 7 END),
  position
FROM menu CROSS JOIN addons CROSS JOIN broths CROSS JOIN fillings
ON CONFLICT (id) DO UPDATE SET name=excluded.name, short_name=excluded.short_name,
  description=excluded.description, category=excluded.category, price=excluded.price, image=excluded.image,
  customization=excluded.customization, options=excluded.options, position=excluded.position, badge=NULL, tag=NULL;
