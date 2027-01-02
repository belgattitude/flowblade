import { fileURLToPath } from "node:url";

const dataPath = fileURLToPath(
  import.meta.url + ["..", "..", "..", "..", "data"].join("/")
);

// Open Food Facts exports on Hugging Face
const productDatabaseUrl =
  "https://huggingface.co/datasets/openfoodfacts/product-database/resolve/main";

const foodData = {
  duckdb: `${dataPath}/food.db`,
  remote: `${productDatabaseUrl}/food.parquet`,
  local: `${dataPath}/food.parquet`,
} as const;

// GTIN open data of Nudger: https://nudger.fr/opendata/gtin
const gtinData = {
  remote: "https://data.nudger.fr/gtin-open-data.zip",
  local: `${dataPath}/gtin-open-data.zip`,
} as const;

// ISBN open data of Nudger: https://nudger.fr/opendata/isbn
const isbnData = {
  remote: "https://data.nudger.fr/isbn-open-data.zip",
  local: `${dataPath}/isbn-open-data.zip`,
} as const;

const beautyData = {
  remote: `${productDatabaseUrl}/beauty.parquet`,
  local: `${dataPath}/beauty.parquet`,
} as const;

export const scriptsConfig = {
  openfoodfact: {
    downloadPath: dataPath,
    foodData,
    beautyData,
    gtinData,
    isbnData,
    /** the files of download-openfoodfact-data.ts, in this order */
    downloads: [
      { name: "food", remote: foodData.remote, local: foodData.local },
      { name: "beauty", remote: beautyData.remote, local: beautyData.local },
      { name: "gtin", remote: gtinData.remote, local: gtinData.local },
      { name: "isbn", remote: isbnData.remote, local: isbnData.local },
    ],
    foodEan13: {
      macrosSql: fileURLToPath(
        new URL("../sql/openfoodfact-macros.sql", import.meta.url)
      ),
      sql: fileURLToPath(new URL("../sql/food-ean13.sql", import.meta.url)),
      local: `${dataPath}/food-europe-with-image.parquet`,
      markdown: fileURLToPath(new URL("../../FOOD_EAN13.md", import.meta.url)),
    },
  },
} as const;
