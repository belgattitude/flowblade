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
| duckdb appender memory, count: 100000, chunk size 2048 | 56.99 ms | 45.22 ms | +26.04% | 17.55 ops/s | 22.14 ops/s | +26.15% |
| duckdb appender, count: 100000, chunk size 1024 | 57.4 ms | 49.49 ms | +15.99% | 17.42 ops/s | 20.42 ops/s | +17.19% |
| duckdb appender file no wal, count: 100000, chunk size 1024 | 61.74 ms | 49.5 ms | +24.74% | 16.2 ops/s | 20.21 ops/s | +24.76% |
| duckdb appender file no wal, count: 100000, chunk size 2048 | 65.29 ms | 48.42 ms | +34.82% | 15.34 ops/s | 20.66 ops/s | +34.66% |
| duckdb appender file, count: 100000, chunk size 2048 | 69.17 ms | 51.81 ms | +33.5% | 14.59 ops/s | 19.3 ops/s | +32.32% |

## DuckValueConverter.toTimestampMs, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 3.7 ms | 1.3 ms | +185% | 270.26 ops/s | 771.69 ops/s | +185.53% |
| from number | 4.55 ms | 2.06 ms | +121.03% | 219.79 ops/s | 486.45 ops/s | +121.32% |
| from Date | 4.58 ms | 2.11 ms | +117.26% | 218.57 ops/s | 475.32 ops/s | +117.46% |
| from date string | 6.76 ms | 5.44 ms | +24.23% | 147.93 ops/s | 183.85 ops/s | +24.28% |
| from ISO string | 8.86 ms | 7.43 ms | +19.38% | 113.8 ops/s | 134.7 ops/s | +18.37% |
| from SQL string | 8.95 ms | 7.27 ms | +23.19% | 111.69 ops/s | 137.81 ops/s | +23.39% |

## DuckValueConverter.toTimestamp, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from Date | 5.11 ms | 3.3 ms | +54.62% | 195.92 ops/s | 309.01 ops/s | +57.72% |
| from number | 5.11 ms | 2.93 ms | +74.2% | 195.81 ops/s | 341.32 ops/s | +74.31% |
| from ISO string | 9.02 ms | 8.64 ms | +4.37% | 111.02 ops/s | 115.84 ops/s | +4.35% |

## DuckValueConverter.toDate, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from Date | 3.85 ms | 1.64 ms | +135.35% | 259.5 ops/s | 611.13 ops/s | +135.5% |
| from date string | 6.03 ms | 4.04 ms | +49.02% | 165.93 ops/s | 247.35 ops/s | +49.07% |
| from ISO string | 6.16 ms | 4.05 ms | +52.12% | 162.62 ops/s | 247.09 ops/s | +51.95% |

## DuckValueConverter.toBigInt, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 543.06 us | 231.89 us | +134.19% | 1,847.07 ops/s | 4,318.27 ops/s | +133.79% |
| from number | 1.38 ms | 964.63 us | +42.79% | 727.04 ops/s | 1,039.27 ops/s | +42.95% |
| from string | 3.18 ms | 2.88 ms | +10.18% | 314.89 ops/s | 347.92 ops/s | +10.49% |

## DuckValueConverter misc, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| toStringEnum from string | 563.07 us | 243.61 us | +131.14% | 1,791.07 ops/s | 4,125.41 ops/s | +130.33% |
| toDecimal(18,3) from number | 4.62 ms | 2.22 ms | +108.63% | 216.48 ops/s | 451.79 ops/s | +108.7% |
| toUUID from string | 13.4 ms | 10.76 ms | +24.59% | 74.73 ops/s | 93.1 ops/s | +24.58% |

## loader profile: memory (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| memory: defaults | 430.52 ms | 414.13 ms | +3.96% | 2.33 ops/s | 2.42 ops/s | +3.83% |
| memory: recommended (optimistic write off, no checkpoint) | 439.3 ms | 419.36 ms | +4.76% | 2.29 ops/s | 2.39 ops/s | +4.27% |

## loader profile: local disk (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| disk: optimistic write off | 444.43 ms | 468.07 ms | -5.05% | 2.25 ops/s | 2.14 ops/s | -4.99% |
| disk: periodic checkpoint (everyRows 204_800) | 453.16 ms | 487.77 ms | -7.1% | 2.21 ops/s | 2.05 ops/s | -7.1% |
| disk: defaults (recommended) | 460.03 ms | 480 ms | -4.16% | 2.18 ops/s | 2.08 ops/s | -4.3% |
| disk: small flushes (flushEveryRows 20_480, WAL path) | 509.62 ms | 531.36 ms | -4.09% | 1.96 ops/s | 1.88 ops/s | -4.15% |

## loader strategies: 5 columns, memory (count: 100000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 17.7 ms | 19.01 ms | -6.89% | 56.57 ops/s | 52.76 ops/s | -6.74% |
| ChunkAppenderStrategy | 36.19 ms | 39.69 ms | -8.82% | 27.93 ops/s | 25.22 ops/s | -9.72% |
| RowAppenderStrategy | 174.71 ms | 139.84 ms | +24.94% | 5.96 ops/s | 7.17 ops/s | +20.42% |
| PreparedInsertStrategy | 183.19 ms | 160.85 ms | +13.89% | 5.7 ops/s | 6.25 ops/s | +9.76% |

## loader strategies: full supported schema, memory (count: 20000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 151.28 ms | 86.81 ms | +74.26% | 6.63 ops/s | 11.53 ops/s | +73.9% |
| ChunkAppenderStrategy | 229.87 ms | 157.13 ms | +46.3% | 4.38 ops/s | 6.37 ops/s | +45.23% |
| PreparedInsertStrategy | 819.43 ms | 690.39 ms | +18.69% | 1.24 ops/s | 1.45 ops/s | +17.5% |
| RowAppenderStrategy | 950.84 ms | 607.76 ms | +56.45% | 1.08 ops/s | 1.65 ops/s | +53.22% |

## loader strategies: nested structs, memory (count: 20000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 29.2 ms | 17.89 ms | +63.22% | 34.45 ops/s | 55.98 ops/s | +62.51% |
| ChunkAppenderStrategy | 44.4 ms | 33.61 ms | +32.12% | 22.64 ops/s | 29.87 ops/s | +31.96% |
| PreparedInsertStrategy | 483.11 ms | 453.62 ms | +6.5% | 2.1 ops/s | 2.21 ops/s | +5.4% |
| RowAppenderStrategy | 510.61 ms | 371.61 ms | +37.4% | 2.01 ops/s | 2.72 ops/s | +35.24% |

## Bench rowsToColumnsChunks

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| rowToColumnsChunk with chunkSize 2048 (count: 100000) | 25.17 ms | 11.94 ms | +110.82% | 39.74 ops/s | 83.88 ops/s | +111.07% |
| rowToColumnsChunk with transformer with chunkSize 2048 (count: 100000) | 26.57 ms | 12.96 ms | +105.08% | 37.65 ops/s | 77.22 ops/s | +105.09% |
| mapFakeRowStream with chunkSize 2048 (count: 100000) | 35.05 ms | 16.35 ms | +114.31% | 28.56 ops/s | 61.18 ops/s | +114.21% |

## Bench rowsToColumnsChunks with full supported-columns schema

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| full schema, no transformers, chunkSize 2048 (count: 100000) | 108.46 ms | 61.58 ms | +76.14% | 9.22 ops/s | 16.25 ops/s | +76.27% |
| full schema, rowsToConvertedColumnsChunks compiled, chunkSize 2048 (count: 100000) | 216.08 ms | 135.7 ms | +59.24% | 4.63 ops/s | 7.37 ops/s | +59.31% |
| full schema, rowsToConvertedColumnsChunks, chunkSize 2048 (count: 100000) | 233.78 ms | 129.03 ms | +81.19% | 4.28 ops/s | 7.75 ops/s | +81.18% |
| full schema, with all column converters, chunkSize 2048 (count: 100000) | 258.95 ms | 143.77 ms | +80.11% | 3.86 ops/s | 6.96 ops/s | +80.11% |

## Bench rowsToColumnsChunks with pre-generated rows

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| 26 columns, sync generator, chunkSize 2048 (count: 100000) | 36.79 ms | 28.77 ms | +27.89% | 27.2 ops/s | 34.78 ops/s | +27.89% |
| 26 columns, async generator, chunkSize 2048 (count: 100000) | 38.04 ms | 27.8 ms | +36.84% | 26.32 ops/s | 35.99 ops/s | +36.76% |

## Bench getTableCreateFromZod

Source: `bench/table-create.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| getTableCreateFromZod | 15.8 us | 7.74 us | +103.97% | 64,896.62 ops/s | 139,171.36 ops/s | +114.45% |
