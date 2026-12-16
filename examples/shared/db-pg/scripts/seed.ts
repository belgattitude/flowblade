import { createDb } from "../src/db.ts";
import { seed } from "../src/seed.ts";

const db = createDb();

try {
  const { brands, categories, products } = await seed(db);
  console.log(
    `Seeded ${brands} brands, ${categories} categories and ${products} products`
  );
} catch (error) {
  console.error("Seed failed:", error);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
