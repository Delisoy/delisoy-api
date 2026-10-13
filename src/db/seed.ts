import * as seed from '../data/seed';
import { pool, transaction, validateDatabaseConfig } from './pool';

export async function seedDatabase() {
  validateDatabaseConfig();
  await transaction(async (client) => {
    for (const [position, name] of seed.categories.entries())
      await client.query(
        'INSERT INTO categories(name, position) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [name, position],
      );
    for (const [position, p] of seed.allProducts.entries())
      await client.query(
        `INSERT INTO products(id,name,short_name,description,category,price,image,badge,tag,customization,position)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
        [
          p.id,
          p.name,
          p.shortName,
          p.description,
          p.category,
          p.price,
          p.image,
          p.badge,
          p.tag,
          JSON.stringify(p.customization),
          position,
        ],
      );
    const settings = {
      customization: {
        bowlBases: seed.bowlBases,
        broths: seed.broths,
        toppings: seed.toppings,
        productToppings: seed.productToppings,
        sweetnessOptions: seed.sweetnessOptions,
      },
      cafe: seed.cafe,
      promotions: seed.promotions,
      rewards: seed.rewards,
      loyaltyRules: {
        target: seed.club.target,
        stampTarget: seed.club.stampTarget,
        tier: seed.club.tier,
      },
    };
    for (const [key, value] of Object.entries(settings))
      await client.query(
        'INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [key, JSON.stringify(value)],
      );
    for (const v of seed.checkoutVouchers)
      await client.query(
        `INSERT INTO vouchers(code,title,description,discount,minimum)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [v.code, v.title, v.description, v.discount, v.minimum],
      );
    await client.query(`INSERT INTO products(id,name,short_name,description,category,price,image,customization,options)
      VALUES ('custom-bowl','Build Your Bowl','Build Your Bowl','A bowl made your way','Soy Pudding',0,'/images/products/soy-pudding.png',$1,$2) ON CONFLICT DO NOTHING`,[JSON.stringify({temperature:'Warm',defaultBase:'pudding',bases:seed.bowlBases,toppings:seed.toppings}),JSON.stringify({sugarLevels:[0,25,50,75,100],defaultSugar:50,temperatures:['Cold','Warm'],iceLevels:[],defaultIce:null,maxToppings:4})]);
  });
  console.log(
    'Seed complete. Existing rows unchanged; no demo customers/orders created.',
  );
}

if (require.main === module) {
  void seedDatabase()
    .catch(() => {
      console.error(
        'Seed failed; transaction rolled back. Run migrations and check privileges.',
      );
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
