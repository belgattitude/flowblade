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
  parquet: `${dataPath}/gtin.parquet`,
} as const;

// ISBN open data of Nudger: https://nudger.fr/opendata/isbn
const isbnData = {
  remote: "https://data.nudger.fr/isbn-open-data.zip",
  local: `${dataPath}/isbn-open-data.zip`,
  parquet: `${dataPath}/isbn.parquet`,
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
    /**
     * the zips of convert-nudger-data.ts: their csv is converted to parquet
     * with an explicit schema (`CsvSchema`), checked on the whole files
     * (2026-12-26 exports). The codes are text (leading zeros), the prices
     * DECIMAL(18,2) (some are wrong, up to 17402287000000, or have more than
     * 2 decimals: rounded to cents).
     */
    conversions: [
      {
        name: "gtin",
        zip: gtinData.local,
        parquet: gtinData.parquet,
        schema: {
          format: { delimiter: ",", quote: '"', escape: '"', newLine: "\n" },
          columns: {
            gtin: "VARCHAR", // 13 or 14 digits, 7% with leading zeros
            brand: "VARCHAR",
            model: "VARCHAR",
            name: "VARCHAR",
            last_updated: "DATE",
            gs1_country: "VARCHAR", // ISO 3166 alpha-2
            gtinType: "VARCHAR", // GTIN_13 | GTIN_14
            offers_count: "INTEGER",
            min_price: "DECIMAL(18,2)",
            currency: "VARCHAR", // EUR
            sources: "VARCHAR", // `|` separated sellers
            vertical: "VARCHAR",
          },
          select: [
            "gtin",
            "brand",
            "model",
            "name",
            "last_updated",
            "gs1_country",
            "gtinType",
            "offers_count",
            "min_price",
            "currency",
            "sources",
            "vertical",
          ],
        },
      },
      {
        name: "isbn",
        zip: isbnData.local,
        parquet: isbnData.parquet,
        schema: {
          format: { delimiter: ",", quote: '"', escape: '"', newLine: "\n" },
          columns: {
            isbn: "VARCHAR", // ISBN-13, or ISBN-10 (no X)
            title: "VARCHAR",
            last_updated: "DATE",
            offers_count: "INTEGER",
            min_price: "DECIMAL(18,2)",
            currency: "VARCHAR", // EUR
            editeur: "VARCHAR", // `[Publisher]`, `[]` when unknown
            format: "VARCHAR",
            nb_page: "VARCHAR", // `320`, `32.0`, `183p`, `141 p.`, `ggtgt 2001`...
            souscategorie: "VARCHAR", // always empty
            souscategorie2: "VARCHAR",
            sources: "VARCHAR", // `|` separated sellers
          },
          select: [
            "isbn",
            "title",
            "last_updated",
            "offers_count",
            "min_price",
            "currency",
            {
              // `[Soleil]` -> `Soleil`, `[]` -> NULL (a name can have commas)
              name: "editeur",
              sql: "NULLIF(trim(editeur, '[]'), '')",
            },
            "format",
            {
              // 32 values that aren't a page count and the overflows -> NULL
              name: "nb_page",
              sql: String.raw`TRY_CAST(regexp_extract(nb_page, '^(\d+)(\.0)?\s*(p|pp|pages)?\.?$', 1) AS INTEGER)`,
            },
            // souscategorie is always empty
            "souscategorie2",
            "sources",
          ],
        },
      },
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
