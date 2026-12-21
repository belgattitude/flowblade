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
| duckdb appender, count: 100000, chunk size 1024 | 57.11 ms | 46.18 ms | +23.66% | 17.51 ops/s | 21.66 ops/s | +23.7% |
| duckdb appender memory, count: 100000, chunk size 2048 | 57.2 ms | 44.76 ms | +27.81% | 17.48 ops/s | 22.35 ops/s | +27.82% |
| duckdb appender file no wal, count: 100000, chunk size 2048 | 60.38 ms | 48.01 ms | +25.78% | 16.56 ops/s | 20.83 ops/s | +25.78% |
| duckdb appender file no wal, count: 100000, chunk size 1024 | 61.83 ms | 48.79 ms | +26.72% | 16.23 ops/s | 20.5 ops/s | +26.34% |
| duckdb appender file, count: 100000, chunk size 2048 | 63.15 ms | 51.12 ms | +23.53% | 15.84 ops/s | 19.57 ops/s | +23.56% |

## DuckValueConverter.toTimestampMs, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 3.63 ms | 1.32 ms | +174.27% | 275.48 ops/s | 760.73 ops/s | +176.15% |
| from number | 4.43 ms | 2.03 ms | +118.65% | 225.84 ops/s | 494.29 ops/s | +118.87% |
| from Date | 4.48 ms | 2.05 ms | +118.76% | 223.53 ops/s | 489.31 ops/s | +118.9% |
| from date string | 6.64 ms | 5.2 ms | +27.52% | 150.76 ops/s | 192.25 ops/s | +27.52% |
| from ISO string | 8.32 ms | 7.21 ms | +15.44% | 120.23 ops/s | 138.76 ops/s | +15.42% |
| from SQL string | 8.7 ms | 6.91 ms | +25.83% | 114.97 ops/s | 144.69 ops/s | +25.85% |

## DuckValueConverter.toTimestamp, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from number | 4.74 ms | 2.88 ms | +64.46% | 211.25 ops/s | 347.63 ops/s | +64.56% |
| from Date | 4.78 ms | 3.15 ms | +51.78% | 209.46 ops/s | 319.45 ops/s | +52.51% |
| from ISO string | 8.7 ms | 8.44 ms | +3.07% | 115.03 ops/s | 118.5 ops/s | +3.02% |

## DuckValueConverter.toDate, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from Date | 3.88 ms | 1.62 ms | +139.22% | 257.68 ops/s | 616.59 ops/s | +139.28% |
| from date string | 5.91 ms | 4.04 ms | +46.26% | 169.15 ops/s | 247.44 ops/s | +46.29% |
| from ISO string | 6.08 ms | 4.06 ms | +49.85% | 164.83 ops/s | 246.54 ops/s | +49.58% |

## DuckValueConverter.toBigInt, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 536.88 us | 233.76 us | +129.68% | 1,866.12 ops/s | 4,286.34 ops/s | +129.69% |
| from number | 1.34 ms | 953.49 us | +40.94% | 744.74 ops/s | 1,051.67 ops/s | +41.21% |
| from string | 3.13 ms | 2.78 ms | +12.35% | 319.86 ops/s | 360.73 ops/s | +12.78% |

## DuckValueConverter misc, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| toStringEnum from string | 567.43 us | 237.2 us | +139.22% | 1,765.85 ops/s | 4,228.27 ops/s | +139.45% |
| toDecimal(18,3) from number | 4.57 ms | 2.18 ms | +109.75% | 219.04 ops/s | 459.84 ops/s | +109.94% |
| toUUID from string | 13.09 ms | 10.58 ms | +23.69% | 76.42 ops/s | 94.66 ops/s | +23.87% |

## loader profile: memory (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| memory: recommended (optimistic write off, no checkpoint) | 393.67 ms | 399.55 ms | -1.47% | 2.54 ops/s | 2.5 ops/s | -1.47% |
| memory: defaults | 400.15 ms | 404.4 ms | -1.05% | 2.5 ops/s | 2.47 ops/s | -1.05% |

## loader profile: local disk (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| disk: optimistic write off | 442.52 ms | 454.75 ms | -2.69% | 2.26 ops/s | 2.2 ops/s | -2.69% |
| disk: defaults (recommended) | 443.93 ms | 456.12 ms | -2.67% | 2.25 ops/s | 2.19 ops/s | -2.67% |
| disk: periodic checkpoint (everyRows 204_800) | 448.02 ms | 468.27 ms | -4.32% | 2.23 ops/s | 2.14 ops/s | -4.33% |
| disk: small flushes (flushEveryRows 20_480, WAL path) | 485.89 ms | 529.35 ms | -8.21% | 2.06 ops/s | 1.9 ops/s | -7.86% |

## loader strategies: 5 columns, memory (count: 100000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 17.67 ms | 18.72 ms | -5.62% | 57.13 ops/s | 53.46 ops/s | -6.42% |
| ChunkAppenderStrategy | 34.7 ms | 39.33 ms | -11.78% | 29 ops/s | 25.46 ops/s | -12.23% |
| RowAppenderStrategy | 180.99 ms | 138.46 ms | +30.72% | 5.8 ops/s | 7.24 ops/s | +24.79% |
| PreparedInsertStrategy | 186.15 ms | 151.15 ms | +23.16% | 5.73 ops/s | 6.65 ops/s | +15.9% |

## loader strategies: full supported schema, memory (count: 20000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 146.65 ms | 86.4 ms | +69.72% | 6.83 ops/s | 11.6 ops/s | +69.77% |
| ChunkAppenderStrategy | 213.77 ms | 156.75 ms | +36.37% | 4.69 ops/s | 6.38 ops/s | +36.12% |
| PreparedInsertStrategy | 772.77 ms | 685.77 ms | +12.69% | 1.32 ops/s | 1.46 ops/s | +10.75% |
| RowAppenderStrategy | 898.83 ms | 591.86 ms | +51.87% | 1.14 ops/s | 1.7 ops/s | +49.13% |

## Bench rowsToColumnsChunks

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| rowToColumnsChunk with chunkSize 2048 (count: 100000) | 24.61 ms | 11.69 ms | +110.43% | 40.66 ops/s | 85.61 ops/s | +110.57% |
| rowToColumnsChunk with transformer with chunkSize 2048 (count: 100000) | 26.09 ms | 13.06 ms | +99.75% | 38.35 ops/s | 76.71 ops/s | +100.03% |
| mapFakeRowStream with chunkSize 2048 (count: 100000) | 34.28 ms | 15.98 ms | +114.5% | 29.17 ops/s | 62.59 ops/s | +114.54% |

## Bench rowsToColumnsChunks with full supported-columns schema

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| full schema, no transformers, chunkSize 2048 (count: 100000) | 107.62 ms | 74.05 ms | +45.33% | 9.29 ops/s | 13.51 ops/s | +45.35% |
| full schema, rowsToConvertedColumnsChunks compiled, chunkSize 2048 (count: 100000) | 190.67 ms | 127.15 ms | +49.96% | 5.24 ops/s | 7.88 ops/s | +50.17% |
| full schema, rowsToConvertedColumnsChunks, chunkSize 2048 (count: 100000) | 206.43 ms | 118.21 ms | +74.63% | 4.84 ops/s | 8.46 ops/s | +74.67% |
| full schema, with all column converters, chunkSize 2048 (count: 100000) | 229.61 ms | 145.56 ms | +57.74% | 4.36 ops/s | 6.87 ops/s | +57.74% |

## Bench rowsToColumnsChunks with pre-generated rows

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| 26 columns, sync generator, chunkSize 2048 (count: 100000) | 36.2 ms | 17.36 ms | +108.54% | 27.63 ops/s | 57.66 ops/s | +108.69% |
| 26 columns, async generator, chunkSize 2048 (count: 100000) | 36.22 ms | 15.69 ms | +130.77% | 27.62 ops/s | 63.8 ops/s | +131% |

## Bench getTableCreateFromZod

Source: `bench/table-create.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| getTableCreateFromZod | 15.27 us | 7.69 us | +98.54% | 66,357.95 ops/s | 139,587.58 ops/s | +110.36% |
