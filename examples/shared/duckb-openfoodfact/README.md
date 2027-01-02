## @flowblade-examples/duckdb-openfoodfact

Example of an etl based on openfoodfact data.

### Quick start

```bash
pnpm tsx ./scripts/download-openfoodfact-data.ts
pnpm tsx ./scripts/generate-openfoodfact-seeds.ts
```

The download script fetches `data/food.parquet`, `data/beauty.parquet` and `data/gtin-open-data.zip` and `data/isbn-open-data.zip` (open data of Nudger: [GTIN](https://nudger.fr/opendata/gtin), [ISBN](https://nudger.fr/opendata/isbn)) (the `downloads` list of [`scripts/config/scripts.config.ts`](./scripts/config/scripts.config.ts)), and checks their size, and their sha256 when the server gives it (Hugging Face). Pass names to download only some of them. When a file is already there, the script compares it with the remote file (sha256 saved in `data/<name>.parquet.json` after each download, or the size for an older download) and asks whether to replace it. Outside a terminal, it only downloads a new version. `--force` always downloads again:

```bash
pnpm tsx ./scripts/download-openfoodfact-data.ts beauty
pnpm tsx ./scripts/download-openfoodfact-data.ts --force
```

### Nudger csv to parquet

```bash
pnpm tsx ./scripts/convert-nudger-data.ts        # Node.js >= 26.8
bun ./scripts/convert-nudger-data.ts isbn        # Bun
```

Extracts the csv of `data/gtin-open-data.zip` and `data/isbn-open-data.zip`, and converts it to `data/gtin.parquet` and `data/isbn.parquet` (Parquet v2, zstd level 6) with DuckDB. Each csv has an explicit schema in the `conversions` list of [`scripts/config/scripts.config.ts`](./scripts/config/scripts.config.ts): its format (delimiter, quote, escape, line terminator), the type of every column (no detection: a value that doesn't fit fails the conversion, and so does a header that isn't these columns) and the columns of the parquet file (codes as text, dates, prices as `DECIMAL(18,2)`, the isbn `nb_page` parsed as a number, the empty `souscategorie` left out). The extracted csv is removed after the conversion. A parquet file newer than its zip is kept, `--force` converts it again. The gtin csv is ~20 GB: the extraction streams it to disk.

The zip classes are in [`src/lib/zip`](./src/lib/zip), imported as `#zip-extractor` (the `imports` of `package.json`): `BunZipExtractor` (`Bun.Archive`) on Bun, `NodeZipExtractor` (`zlib.ZipFile` of Node.js 26.8, experimental) otherwise. The conversion is `CsvToParquetConverter`, with a `CsvSchema`, in [`src/lib/parquet`](./src/lib/parquet).

### Clean EAN-13 products export

```bash
pnpm generate-food-europe-with-image
```

Reads `data/food.parquet` and writes `data/food-europe-with-image.parquet` (zstd, Parquet v2, sorted by `brands`, `code`) with valid EAN-13 / UPC-A products sold in Europe, an `in_target_market` flag (sold in BE / DE / FR / PT), quantities converted to g / ml (multipacks included) and a 0-100 `quality_score`. Suspicious products (no name, no brand, no category, placeholder values) are filtered out.

The helper macros live in [`scripts/sql/openfoodfact-macros.sql`](./scripts/sql/openfoodfact-macros.sql) and the query in [`scripts/sql/food-ean13.sql`](./scripts/sql/food-ean13.sql). To run them in the DuckDB UI or CLI, run the macros file first, then the query after replacing the `{{source_parquet}}` and `{{output_parquet}}` placeholders.
