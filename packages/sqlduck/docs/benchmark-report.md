# SQLDuck benchmarks

Generated with Vitest. Positive differences favor Bun: lower latency and higher throughput.

| Environment | Value                           |
| ----------- | ------------------------------- |
| Node.js     | `v26.15.1`                      |
| Bun         | `1.5.0`                         |
| CPU         | Apple M5 Pro (18 logical cores) |
| RAM         | 24 GiB                          |

## appender benches

Source: `bench/appender.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| duckdb appender memory, count: 100000, chunk size 2048 | 56.35 ms | 43.56 ms | +29.38% | 17.75 ops/s | 22.96 ops/s | +29.36% |
| duckdb appender, count: 100000, chunk size 1024 | 56.62 ms | 44.56 ms | +27.06% | 17.66 ops/s | 22.45 ops/s | +27.09% |
| duckdb appender file no wal, count: 100000, chunk size 2048 | 59.58 ms | 46.76 ms | +27.4% | 16.79 ops/s | 21.38 ops/s | +27.38% |
| duckdb appender file no wal, count: 100000, chunk size 1024 | 59.64 ms | 48.54 ms | +22.86% | 16.77 ops/s | 20.61 ops/s | +22.91% |
| duckdb appender file, count: 100000, chunk size 2048 | 65.86 ms | 51.71 ms | +27.37% | 15.35 ops/s | 19.4 ops/s | +26.39% |

## DuckValueConverter.toTimestampMs, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 3.58 ms | 1.25 ms | +186.96% | 279.39 ops/s | 802.17 ops/s | +187.12% |
| from number | 4.38 ms | 2.08 ms | +110.41% | 228.21 ops/s | 480.48 ops/s | +110.54% |
| from Date | 4.43 ms | 2.06 ms | +115.61% | 225.83 ops/s | 486.97 ops/s | +115.64% |
| from date string | 6.55 ms | 5.38 ms | +21.71% | 152.76 ops/s | 185.95 ops/s | +21.73% |
| from ISO string | 8.11 ms | 7.13 ms | +13.71% | 123.33 ops/s | 140.28 ops/s | +13.75% |
| from SQL string | 8.72 ms | 6.75 ms | +29.13% | 114.75 ops/s | 148.2 ops/s | +29.15% |

## DuckValueConverter.toTimestamp, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from number | 4.77 ms | 2.9 ms | +64.77% | 209.64 ops/s | 345.46 ops/s | +64.79% |
| from Date | 4.86 ms | 2.93 ms | +65.91% | 205.91 ops/s | 341.93 ops/s | +66.06% |
| from ISO string | 8.54 ms | 8.33 ms | +2.63% | 117.06 ops/s | 120.4 ops/s | +2.86% |

## DuckValueConverter.toDate, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from Date | 3.73 ms | 1.63 ms | +128.67% | 268.37 ops/s | 613.86 ops/s | +128.74% |
| from date string | 5.82 ms | 4.06 ms | +43.32% | 171.89 ops/s | 246.42 ops/s | +43.36% |
| from ISO string | 5.84 ms | 4.02 ms | +45.16% | 171.39 ops/s | 248.84 ops/s | +45.19% |

## DuckValueConverter.toBigInt, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 524.19 us | 230.99 us | +126.94% | 1,911.17 ops/s | 4,334.16 ops/s | +126.78% |
| from number | 1.34 ms | 1 ms | +34.1% | 745.27 ops/s | 1,002.91 ops/s | +34.57% |
| from string | 3.16 ms | 3.07 ms | +2.72% | 317.15 ops/s | 326.33 ops/s | +2.89% |

## DuckValueConverter misc, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| toStringEnum from string | 561.49 us | 250.92 us | +123.77% | 1,785.01 ops/s | 3,990.86 ops/s | +123.58% |
| toDecimal(18,3) from number | 4.49 ms | 2.21 ms | +103.53% | 222.55 ops/s | 453.43 ops/s | +103.75% |
| toUUID from string | 12.59 ms | 10.35 ms | +21.68% | 79.43 ops/s | 96.73 ops/s | +21.78% |

## loader profile: memory (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| memory: recommended (optimistic write off, no checkpoint) | 387.18 ms | 401.86 ms | -3.65% | 2.58 ops/s | 2.49 ops/s | -3.57% |
| memory: defaults | 396.77 ms | 393.77 ms | +0.76% | 2.52 ops/s | 2.54 ops/s | +0.77% |

## loader profile: local disk (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| disk: optimistic write off | 429.77 ms | 436.78 ms | -1.6% | 2.33 ops/s | 2.29 ops/s | -1.59% |
| disk: defaults (recommended) | 433.18 ms | 437.98 ms | -1.1% | 2.31 ops/s | 2.28 ops/s | -1.09% |
| disk: periodic checkpoint (everyRows 204_800) | 440.47 ms | 439.78 ms | +0.16% | 2.27 ops/s | 2.27 ops/s | +0.16% |
| disk: small flushes (flushEveryRows 20_480, WAL path) | 472.53 ms | 479.83 ms | -1.52% | 2.12 ops/s | 2.08 ops/s | -1.52% |

## loader strategies: 5 columns, memory (count: 100000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 28.76 ms | 31.88 ms | -9.77% | 34.78 ops/s | 31.4 ops/s | -9.71% |
| ChunkAppenderStrategy | 33.35 ms | 40.17 ms | -16.97% | 30.05 ops/s | 24.94 ops/s | -16.99% |
| PreparedInsertStrategy | 167.41 ms | 144.53 ms | +15.83% | 6.05 ops/s | 6.95 ops/s | +14.82% |
| RowAppenderStrategy | 183.53 ms | 134.37 ms | +36.58% | 5.73 ops/s | 7.47 ops/s | +30.22% |

## loader strategies: full supported schema, memory (count: 20000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 193 ms | 125.57 ms | +53.7% | 5.18 ops/s | 7.96 ops/s | +53.68% |
| ChunkAppenderStrategy | 210.23 ms | 149.28 ms | +40.83% | 4.77 ops/s | 6.71 ops/s | +40.67% |
| PreparedInsertStrategy | 759.02 ms | 646.03 ms | +17.49% | 1.34 ops/s | 1.56 ops/s | +16.33% |
| RowAppenderStrategy | 882.54 ms | 566.9 ms | +55.68% | 1.16 ops/s | 1.77 ops/s | +53.13% |

## Bench rowsToColumnsChunks

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| rowToColumnsChunk with chunkSize 2048 (count: 100000) | 24.51 ms | 11.64 ms | +110.65% | 40.81 ops/s | 86.06 ops/s | +110.86% |
| rowToColumnsChunk with transformer with chunkSize 2048 (count: 100000) | 25.98 ms | 13.05 ms | +99.11% | 38.53 ops/s | 76.71 ops/s | +99.09% |
| mapFakeRowStream with chunkSize 2048 (count: 100000) | 35.25 ms | 15.61 ms | +125.8% | 28.65 ops/s | 64.07 ops/s | +123.61% |

## Bench rowsToColumnsChunks with full supported-columns schema

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| full schema, no transformers, chunkSize 2048 (count: 100000) | 106.41 ms | 70.46 ms | +51.03% | 9.4 ops/s | 14.2 ops/s | +51.08% |
| full schema, rowsToConvertedColumnsChunks compiled, chunkSize 2048 (count: 100000) | 176.2 ms | 111.36 ms | +58.23% | 5.68 ops/s | 8.99 ops/s | +58.34% |
| full schema, rowsToConvertedColumnsChunks, chunkSize 2048 (count: 100000) | 192.76 ms | 107.04 ms | +80.08% | 5.19 ops/s | 9.34 ops/s | +79.95% |
| full schema, with all column converters, chunkSize 2048 (count: 100000) | 210.27 ms | 139.7 ms | +50.51% | 4.76 ops/s | 7.2 ops/s | +51.45% |

## Bench rowsToColumnsChunks with pre-generated rows

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| 26 columns, sync generator, chunkSize 2048 (count: 100000) | 35.26 ms | 16.84 ms | +109.39% | 28.38 ops/s | 59.41 ops/s | +109.36% |
| 26 columns, async generator, chunkSize 2048 (count: 100000) | 36.44 ms | 15.16 ms | +140.4% | 27.46 ops/s | 66 ops/s | +140.4% |

## Bench getTableCreateFromZod

Source: `bench/table-create.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| getTableCreateFromZod | 15.03 us | 7.43 us | +102.43% | 67,242.55 ops/s | 143,768.35 ops/s | +113.81% |
