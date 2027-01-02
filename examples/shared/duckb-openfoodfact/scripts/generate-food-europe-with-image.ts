import { execFileSync } from "node:child_process";
import fs from "node:fs";
import * as os from "node:os";
import path from "node:path";

import { DuckDBInstance } from "@duckdb/node-api";
import boxen from "boxen";
import dedent from "dedent";
import prettyBytes from "pretty-bytes";
import pc from "tinyrainbow";

import { scriptsConfig } from "./config/scripts.config.ts";
import { formatTimeMsToSeconds } from "./utils/formatter.ts";

const { local: sourceParquet } = scriptsConfig.openfoodfact.foodData;
const {
  macrosSql: macrosFile,
  sql: sqlFile,
  local: outputParquet,
  markdown: markdownFile,
} = scriptsConfig.openfoodfact.foodEan13;

const COLUMN_DESCRIPTIONS: Record<string, string> = {
  code: "EAN-13 / UPC-A barcode, zero-padded to 13 digits (primary key)",
  code_type: "`EAN-13` or `UPC-A`",
  product_name_default:
    "Main product name (fallback to the first available language)",
  product_name_default_lang:
    "Language code of `product_name_default` (`fr`, `en`, ...)",
  product_name_en: "Product name in English",
  product_name_fr: "Product name in French",
  product_name_nl: "Product name in Dutch",
  brands: "Brands, comma separated",
  in_target_market: "Sold in at least one target market (BE / DE / FR / PT)",
  pack_count: "Number of items in the pack (`6 x 33 cl` → 6)",
  quantity_value: "Quantity per item, in `quantity_unit` (`6 x 33 cl` → 33)",
  quantity_unit: "Unit parsed from the pack text (`cl`, `g`, ...)",
  quantity_total:
    "Total quantity rounded to an integer, in `quantity_total_unit` (multipacks included)",
  quantity_total_unit: "`g` or `ml`",
  nutriscore_grade: "Nutri-Score grade `a` to `e` (null when unknown)",
  categories: "Open Food Facts categories, comma separated",
  categories_tags:
    "Language-neutral Open Food Facts category tags (`en:snacks`, ...), null if none",
  front_image_id: "Id of the front image (see *Images* below), null if none",
  quality_score: "Completeness / reliability score from 0 to 100",
};

const toText = (value: unknown): string => {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }
  return JSON.stringify(value);
};

const mdCell = (value: unknown, maxLength = 40) => {
  const text = toText(value).replaceAll(/\s+/g, " ").replaceAll("|", "\\|");
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
};

const MARKDOWN_SAMPLE_SIZE = 500;

const outputName = path.basename(outputParquet);

// Source of the helper embedded in the markdown (a real, type-checked file)
const offImageUrlSource = fs
  .readFileSync(new URL("utils/off-image-url.ts", import.meta.url), "utf8")
  .trim();

const escapeSqlString = (value: string) => value.replaceAll("'", "''");

// Step 1 sql: only macro definitions (openfoodfact-macros.sql)
const getMacrosSql = () => fs.readFileSync(macrosFile, "utf8");

// Step 2 sql: only the export query (food-ean13.sql), it relies on the macros from step 1
const getExportQuery = () => {
  const query = fs.readFileSync(sqlFile, "utf8");
  if (
    /\bcreate\s+(or\s+replace\s+)?(temp\s+|temporary\s+)?macro\b/i.test(query)
  ) {
    throw new Error(
      `${sqlFile} must not define macros, move them to ${macrosFile}`
    );
  }
  return query
    // callbacks: a `$&` in a path would be a replacement pattern otherwise
    .replaceAll("{{source_parquet}}", () => escapeSqlString(sourceParquet))
    .replaceAll("{{output_parquet}}", () => escapeSqlString(outputParquet));
};

try {
  if (!fs.existsSync(sourceParquet)) {
    throw new Error(
      `Source parquet not found: ${sourceParquet}, run 'pnpm tsx ./scripts/download-openfoodfact-data.ts' first`
    );
  }

  const threads = `${os.availableParallelism() - 1}`;
  const memory = "4GB";
  console.log(
    pc.bold(
      boxen(
        dedent`
        DuckDb Instance (in-memory)
        👉 Macros: ${macrosFile}
        👉 Sql file: ${sqlFile}
        👉 Source: ${sourceParquet}
        👉 Output: ${outputParquet}
        👉 Memory: ${memory}
        👉 Threads: ${threads}
        `
      )
    )
  );

  const instance = await DuckDBInstance.create(":memory:", {
    max_memory: memory,
    threads,
  });
  const conn = await instance.connect();

  const start = performance.now();

  // 1. register the macros
  await conn.run(getMacrosSql());
  console.log(pc.dim(`✔ Macros registered from ${macrosFile}`));

  // 2. run the export query
  await conn.run(getExportQuery());
  console.log(pc.dim(`✔ Query executed from ${sqlFile}`));

  const elapsedMs = performance.now() - start;

  const reader = await conn.runAndReadAll(dedent`
    SELECT count(*)::INTEGER                 AS products,
           count_if(code_type = 'EAN-13')::INTEGER AS ean13,
           count_if(code_type = 'UPC-A')::INTEGER  AS upc_a,
           round(avg(quality_score), 1)::DOUBLE    AS avg_quality_score
    FROM read_parquet('${escapeSqlString(outputParquet)}')
  `);
  const [summary] = reader.getRowObjectsJson();

  const describeReader = await conn.runAndReadAll(
    `DESCRIBE SELECT * FROM read_parquet('${escapeSqlString(outputParquet)}')`
  );
  const columns = describeReader
    .getRowObjectsJson()
    .map(({ column_name, column_type, null: nullable }) => {
      return {
        column_name: toText(column_name),
        column_type: toText(column_type),
        nullable: toText(nullable),
      };
    });

  const sampleReader = await conn.runAndReadAll(
    `SELECT * FROM read_parquet('${escapeSqlString(outputParquet)}') LIMIT 50`
  );
  const sampleRows = sampleReader.getRowObjectsJson();

  // null ratio per column + first products, used for the markdown doc
  const nullStatsReader = await conn.runAndReadAll(
    `SELECT ${columns
      .map(
        ({ column_name }) =>
          `round(100.0 * count("${column_name}") / count(*), 1)::DOUBLE AS "${column_name}"`
      )
      .join(", ")} FROM read_parquet('${escapeSqlString(outputParquet)}')`
  );
  const [fillRates = {}] = nullStatsReader.getRowObjectsJson();
  const sampleMdReader = await conn.runAndReadAll(
    `SELECT * FROM read_parquet('${escapeSqlString(outputParquet)}') LIMIT ${MARKDOWN_SAMPLE_SIZE}`
  );
  const markdownSample = sampleMdReader.getRowObjectsJson();
  conn.closeSync();
  instance.closeSync();

  console.log(
    boxen(
      pc.green(dedent`
        Exported ${outputParquet}
        👉 Products: ${summary?.products} (EAN-13: ${summary?.ean13}, UPC-A: ${summary?.upc_a})
        👉 Avg quality score: ${summary?.avg_quality_score}
        👉 Size: ${prettyBytes(fs.statSync(outputParquet).size)}
        👉 Time: ${formatTimeMsToSeconds(elapsedMs)} seconds
        👉 Doc: ${markdownFile}
      `)
    )
  );

  const usageDoc = [
    "```typescript",
    offImageUrlSource,
    "```",
    "",
    "With `@duckdb/node-api`:",
    "",
    "```typescript",
    "const reader = await conn.runAndReadAll(",
    `  \`SELECT code, front_image_id FROM 'data/${outputName}' LIMIT 3\``,
    ");",
    "for (const row of reader.getRowObjects()) {",
    "  const { code, front_image_id } = row as {",
    "    code: string;",
    "    front_image_id: number | null;",
    "  };",
    "  console.log(code, offImageUrl(code, front_image_id));",
    "}",
    "```",
    "",
    "`front_image_id` is `null` for about 20% of products: `offImageUrl` then returns `null`, fall back to a placeholder.",
    "",
  ];
  const columnNames = columns.map((c) => c.column_name);
  const markdown = [
    `# ${outputName}`,
    "",
    "> Generated by `scripts/generate-food-europe-with-image.ts`, do not edit manually.",
    "",
    "Clean Open Food Facts products with a valid EAN-13 / UPC-A barcode sold in Europe.",
    "Suspicious products (no name, no brand, no category, placeholder values) are filtered out.",
    "",
    "## Overview",
    "",
    `- **Products**: ${toText(summary?.products)} (EAN-13: ${toText(summary?.ean13)}, UPC-A: ${toText(summary?.upc_a)})`,
    `- **Average quality score**: ${toText(summary?.avg_quality_score)}`,
    `- **File**: \`data/${outputName}\` (${prettyBytes(fs.statSync(outputParquet).size)}, zstd, Parquet v2, sorted by \`brands\`, \`code\`)`,
    `- **Source**: \`data/food.parquet\` (Hugging Face openfoodfacts dump)`,
    "",
    "## Columns",
    "",
    "| Column | Type | Filled (%) | Description |",
    "| --- | --- | ---: | --- |",
    ...columns.map(
      ({ column_name, column_type }) =>
        `| \`${column_name}\` | ${column_type} | ${toText(fillRates[column_name])} | ${COLUMN_DESCRIPTIONS[column_name] ?? ""} |`
    ),
    "",
    "## Images",
    "",
    "`front_image_id` is an Open Food Facts raw image id. The image is preferably in the product language, otherwise in any available language. Build the url from `code`:",
    "",
    "```",
    "https://images.openfoodfacts.org/images/products/{code[1:3]}/{code[4:6]}/{code[7:9]}/{code[10:13]}/{image_id}.{size}.jpg",
    "```",
    "",
    "- `size` is `100` or `400` (raw uploads have no `200`). For the full size, omit it: `.../{image_id}.jpg`.",
    "- Example: `code` `0000101019680` and id `1` give `https://images.openfoodfacts.org/images/products/000/010/101/9680/1.400.jpg`.",
    "- In SQL, use the `off_image_url(code, image_id, '400')` macro from `scripts/sql/openfoodfact-macros.sql`.",
    "- These are the original uploads, not the cropped / rotated versions selected on the website.",
    "",
    "### Usage in TypeScript",
    "",
    ...usageDoc,
    `## Example: first ${MARKDOWN_SAMPLE_SIZE} products (ordered by \`brands\`, \`code\`)`,
    "",
    `| ${columnNames.join(" | ")} |`,
    `| ${columnNames.map(() => "---").join(" | ")} |`,
    ...markdownSample.map(
      (row) => `| ${columnNames.map((name) => mdCell(row[name])).join(" | ")} |`
    ),
    "",
  ].join("\n");
  fs.writeFileSync(markdownFile, markdown);
  // format the generated markdown with the repo's oxfmt preset
  execFileSync("pnpm", ["exec", "dx-oxfmt", "--write", markdownFile], {
    cwd: path.dirname(path.dirname(markdownFile)),
    stdio: "ignore",
  });

  console.log(pc.bold("Parquet columns:"));
  console.table(columns);

  console.log(pc.bold("First 50 records:"));
  console.table(sampleRows);
} catch (error) {
  console.log(boxen(pc.red((error as Error).message)));
  // eslint-disable-next-line unicorn/no-process-exit
  process.exit(1);
}
