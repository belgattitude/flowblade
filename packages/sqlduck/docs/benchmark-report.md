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
| duckdb appender memory, count: 100000, chunk size 2048 | 57.94 ms | 45.78 ms | +26.56% | 17.27 ops/s | 21.85 ops/s | +26.49% |
| duckdb appender, count: 100000, chunk size 1024 | 58.94 ms | 46.33 ms | +27.21% | 16.97 ops/s | 21.6 ops/s | +27.29% |
| duckdb appender file no wal, count: 100000, chunk size 1024 | 62.25 ms | 49.18 ms | +26.58% | 16.07 ops/s | 20.34 ops/s | +26.61% |
| duckdb appender file no wal, count: 100000, chunk size 2048 | 62.77 ms | 48.37 ms | +29.77% | 15.94 ops/s | 20.69 ops/s | +29.82% |
| duckdb appender file, count: 100000, chunk size 2048 | 65.89 ms | 52.49 ms | +25.54% | 15.18 ops/s | 19.06 ops/s | +25.56% |

## DuckValueConverter.toTimestampMs, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 3.93 ms | 1.28 ms | +206.37% | 255.55 ops/s | 781.79 ops/s | +205.92% |
| from number | 4.75 ms | 2.04 ms | +132.54% | 210.52 ops/s | 489.76 ops/s | +132.64% |
| from Date | 4.77 ms | 2.09 ms | +128.1% | 209.55 ops/s | 478.29 ops/s | +128.24% |
| from date string | 6.79 ms | 5.3 ms | +28% | 147.4 ops/s | 188.69 ops/s | +28.01% |
| from ISO string | 8.44 ms | 7.32 ms | +15.42% | 118.46 ops/s | 136.77 ops/s | +15.45% |
| from SQL string | 9 ms | 6.96 ms | +29.28% | 111.13 ops/s | 143.67 ops/s | +29.29% |

## DuckValueConverter.toTimestamp, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from number | 5.12 ms | 2.91 ms | +75.87% | 195.46 ops/s | 343.99 ops/s | +75.99% |
| from Date | 5.14 ms | 3.04 ms | +68.9% | 194.84 ops/s | 330.21 ops/s | +69.47% |
| from ISO string | 8.95 ms | 8.4 ms | +6.62% | 111.76 ops/s | 119.14 ops/s | +6.61% |

## DuckValueConverter.toDate, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from Date | 4.11 ms | 1.68 ms | +144.12% | 243.69 ops/s | 595.76 ops/s | +144.48% |
| from ISO string | 6.16 ms | 4.14 ms | +48.82% | 162.37 ops/s | 241.75 ops/s | +48.89% |
| from date string | 6.22 ms | 4.13 ms | +50.58% | 161.19 ops/s | 242.46 ops/s | +50.42% |

## DuckValueConverter.toBigInt, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 535.24 us | 234.28 us | +128.47% | 1,871.43 ops/s | 4,281.14 ops/s | +128.76% |
| from number | 1.35 ms | 969.96 us | +39.03% | 741.98 ops/s | 1,034.32 ops/s | +39.4% |
| from string | 3.14 ms | 3.05 ms | +2.79% | 318.65 ops/s | 327.82 ops/s | +2.88% |

## DuckValueConverter misc, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| toStringEnum from string | 574.88 us | 233.5 us | +146.2% | 1,742.64 ops/s | 4,290.15 ops/s | +146.19% |
| toDecimal(18,3) from number | 4.75 ms | 2.23 ms | +113.33% | 210.71 ops/s | 450.01 ops/s | +113.57% |
| toUUID from string | 12.84 ms | 11 ms | +16.67% | 77.9 ops/s | 91.04 ops/s | +16.86% |

## loader profile: memory (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| memory: recommended (optimistic write off, no checkpoint) | 396.47 ms | 410.95 ms | -3.53% | 2.52 ops/s | 2.43 ops/s | -3.49% |
| memory: defaults | 399.92 ms | 406.03 ms | -1.51% | 2.5 ops/s | 2.46 ops/s | -1.5% |

## loader profile: local disk (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| disk: periodic checkpoint (everyRows 204_800) | 454.41 ms | 462.51 ms | -1.75% | 2.2 ops/s | 2.16 ops/s | -1.74% |
| disk: defaults (recommended) | 456.3 ms | 468.66 ms | -2.64% | 2.19 ops/s | 2.13 ops/s | -2.61% |
| disk: optimistic write off | 459.21 ms | 458.63 ms | +0.13% | 2.18 ops/s | 2.18 ops/s | +0.17% |
| disk: small flushes (flushEveryRows 20_480, WAL path) | 504.33 ms | 509.94 ms | -1.1% | 1.98 ops/s | 1.96 ops/s | -1.18% |

## loader strategies: 5 columns, memory (count: 100000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 18.4 ms | 19.35 ms | -4.93% | 54.4 ops/s | 51.71 ops/s | -4.94% |
| ChunkAppenderStrategy | 35.92 ms | 40.69 ms | -11.72% | 28.03 ops/s | 24.59 ops/s | -12.28% |
| RowAppenderStrategy | 189.76 ms | 143.6 ms | +32.14% | 5.52 ops/s | 7.03 ops/s | +27.48% |
| PreparedInsertStrategy | 206.2 ms | 189.98 ms | +8.54% | 5.11 ops/s | 5.36 ops/s | +4.89% |

## loader strategies: full supported schema, memory (count: 20000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 153.42 ms | 80.6 ms | +90.35% | 6.54 ops/s | 12.43 ops/s | +90.01% |
| ChunkAppenderStrategy | 236.86 ms | 158.16 ms | +49.76% | 4.25 ops/s | 6.33 ops/s | +49.05% |
| PreparedInsertStrategy | 806.58 ms | 732.79 ms | +10.07% | 1.26 ops/s | 1.37 ops/s | +8.74% |
| RowAppenderStrategy | 922.83 ms | 619.27 ms | +49.02% | 1.11 ops/s | 1.63 ops/s | +47.07% |

## loader strategies: nested structs, memory (count: 20000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 28.72 ms | 18.9 ms | +51.98% | 34.83 ops/s | 52.97 ops/s | +52.07% |
| ChunkAppenderStrategy | 44.54 ms | 34.26 ms | +30% | 22.55 ops/s | 29.3 ops/s | +29.95% |
| PreparedInsertStrategy | 473.9 ms | 444.12 ms | +6.71% | 2.14 ops/s | 2.26 ops/s | +5.67% |
| RowAppenderStrategy | 505.31 ms | 379.18 ms | +33.26% | 2.03 ops/s | 2.65 ops/s | +30.78% |

## Bench rowsToColumnsChunks

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| rowToColumnsChunk with chunkSize 2048 (count: 100000) | 24.66 ms | 11.96 ms | +106.16% | 40.61 ops/s | 83.72 ops/s | +106.16% |
| rowToColumnsChunk with transformer with chunkSize 2048 (count: 100000) | 26.22 ms | 13.18 ms | +98.87% | 38.17 ops/s | 75.91 ops/s | +98.91% |
| mapFakeRowStream with chunkSize 2048 (count: 100000) | 35.04 ms | 16.06 ms | +118.27% | 28.56 ops/s | 62.32 ops/s | +118.2% |

## Bench rowsToColumnsChunks with full supported-columns schema

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| full schema, no transformers, chunkSize 2048 (count: 100000) | 108.94 ms | 73.57 ms | +48.08% | 9.19 ops/s | 13.61 ops/s | +48.11% |
| full schema, rowsToConvertedColumnsChunks compiled, chunkSize 2048 (count: 100000) | 209.21 ms | 139.43 ms | +50.05% | 4.78 ops/s | 7.18 ops/s | +50.14% |
| full schema, rowsToConvertedColumnsChunks, chunkSize 2048 (count: 100000) | 225.28 ms | 132.26 ms | +70.33% | 4.44 ops/s | 7.56 ops/s | +70.32% |
| full schema, with all column converters, chunkSize 2048 (count: 100000) | 260.03 ms | 162.53 ms | +59.99% | 3.85 ops/s | 6.15 ops/s | +60% |

## Bench rowsToColumnsChunks with pre-generated rows

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| 26 columns, async generator, chunkSize 2048 (count: 100000) | 36.97 ms | 15.72 ms | +135.18% | 27.07 ops/s | 63.67 ops/s | +135.2% |
| 26 columns, sync generator, chunkSize 2048 (count: 100000) | 37.04 ms | 16.98 ms | +118.19% | 27 ops/s | 58.93 ops/s | +118.22% |

## Bench getTableCreateFromZod

Source: `bench/table-create.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| getTableCreateFromZod | 15.8 us | 7.56 us | +109.13% | 64,610.55 ops/s | 143,038.77 ops/s | +121.39% |
