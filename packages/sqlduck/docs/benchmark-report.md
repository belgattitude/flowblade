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
| duckdb appender memory, count: 100000, chunk size 2048 | 58.12 ms | 43.72 ms | +32.92% | 17.21 ops/s | 22.87 ops/s | +32.88% |
| duckdb appender, count: 100000, chunk size 1024 | 61.31 ms | 45.76 ms | +33.98% | 16.42 ops/s | 21.87 ops/s | +33.22% |
| duckdb appender file no wal, count: 100000, chunk size 1024 | 62.43 ms | 48.68 ms | +28.24% | 16.03 ops/s | 20.58 ops/s | +28.44% |
| duckdb appender file no wal, count: 100000, chunk size 2048 | 63.54 ms | 46.88 ms | +35.53% | 15.76 ops/s | 21.33 ops/s | +35.33% |
| duckdb appender file, count: 100000, chunk size 2048 | 66.36 ms | 49.91 ms | +32.97% | 15.15 ops/s | 20.04 ops/s | +32.32% |

## DuckValueConverter.toTimestampMs, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 3.9 ms | 1.31 ms | +198.08% | 257.03 ops/s | 766.12 ops/s | +198.06% |
| from number | 4.65 ms | 2.1 ms | +121.14% | 215.09 ops/s | 475.96 ops/s | +121.28% |
| from Date | 4.69 ms | 2.15 ms | +117.8% | 213.26 ops/s | 464.95 ops/s | +118.02% |
| from date string | 6.8 ms | 5.51 ms | +23.4% | 147.06 ops/s | 181.47 ops/s | +23.4% |
| from ISO string | 8.88 ms | 7.62 ms | +16.5% | 113.47 ops/s | 131.2 ops/s | +15.63% |
| from SQL string | 9.25 ms | 7.26 ms | +27.37% | 108.4 ops/s | 137.88 ops/s | +27.19% |

## DuckValueConverter.toTimestamp, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from Date | 4.81 ms | 3.07 ms | +56.7% | 208.2 ops/s | 326.14 ops/s | +56.65% |
| from number | 4.9 ms | 3 ms | +63.28% | 204.21 ops/s | 333.58 ops/s | +63.35% |
| from ISO string | 9.09 ms | 8.58 ms | +5.91% | 110.13 ops/s | 116.58 ops/s | +5.86% |

## DuckValueConverter.toDate, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from Date | 3.86 ms | 1.7 ms | +126.73% | 259.32 ops/s | 590.17 ops/s | +127.58% |
| from date string | 6.08 ms | 4.2 ms | +44.64% | 164.63 ops/s | 238.14 ops/s | +44.66% |
| from ISO string | 6.16 ms | 4.15 ms | +48.48% | 162.38 ops/s | 241.1 ops/s | +48.48% |

## DuckValueConverter.toBigInt, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 558.87 us | 234.73 us | +138.09% | 1,792.91 ops/s | 4,262.27 ops/s | +137.73% |
| from number | 1.37 ms | 950.45 us | +44.43% | 729.29 ops/s | 1,054.45 ops/s | +44.59% |
| from string | 3.19 ms | 2.82 ms | +13.28% | 313.38 ops/s | 356.47 ops/s | +13.75% |

## DuckValueConverter misc, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| toStringEnum from string | 572.14 us | 248.68 us | +130.07% | 1,753.28 ops/s | 4,030.75 ops/s | +129.9% |
| toDecimal(18,3) from number | 4.76 ms | 2.22 ms | +114.77% | 210.04 ops/s | 451.39 ops/s | +114.91% |
| toUUID from string | 13.49 ms | 10.83 ms | +24.59% | 74.43 ops/s | 92.43 ops/s | +24.19% |

## loader profile: memory (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| memory: defaults | 432.75 ms | 398.33 ms | +8.64% | 2.31 ops/s | 2.51 ops/s | +8.56% |
| memory: recommended (optimistic write off, no checkpoint) | 443.87 ms | 405.93 ms | +9.35% | 2.26 ops/s | 2.46 ops/s | +9.09% |

## loader profile: local disk (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| disk: optimistic write off | 448.82 ms | 455.97 ms | -1.57% | 2.23 ops/s | 2.19 ops/s | -1.56% |
| disk: periodic checkpoint (everyRows 204_800) | 462.32 ms | 461.06 ms | +0.27% | 2.16 ops/s | 2.17 ops/s | +0.24% |
| disk: defaults (recommended) | 484.35 ms | 463.72 ms | +4.45% | 2.07 ops/s | 2.16 ops/s | +4.4% |
| disk: small flushes (flushEveryRows 20_480, WAL path) | 529.5 ms | 507.61 ms | +4.31% | 1.89 ops/s | 1.97 ops/s | +4.26% |

## loader strategies: 5 columns, memory (count: 100000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 17.8 ms | 19.42 ms | -8.35% | 56.46 ops/s | 51.55 ops/s | -8.7% |
| ChunkAppenderStrategy | 35.4 ms | 40.22 ms | -11.98% | 28.46 ops/s | 24.88 ops/s | -12.59% |
| PreparedInsertStrategy | 178.6 ms | 175.28 ms | +1.9% | 5.66 ops/s | 5.82 ops/s | +2.8% |
| RowAppenderStrategy | 181.91 ms | 143.68 ms | +26.61% | 5.75 ops/s | 6.99 ops/s | +21.49% |

## loader strategies: full supported schema, memory (count: 20000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 145.36 ms | 76.86 ms | +89.12% | 6.89 ops/s | 13.02 ops/s | +89.03% |
| ChunkAppenderStrategy | 215.83 ms | 154.69 ms | +39.53% | 4.65 ops/s | 6.47 ops/s | +38.91% |
| PreparedInsertStrategy | 832.94 ms | 687.1 ms | +21.23% | 1.22 ops/s | 1.46 ops/s | +20.01% |
| RowAppenderStrategy | 923.96 ms | 589.35 ms | +56.78% | 1.11 ops/s | 1.71 ops/s | +53.2% |

## Bench rowsToColumnsChunks

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| rowToColumnsChunk with chunkSize 2048 (count: 100000) | 26.04 ms | 11.76 ms | +121.34% | 38.49 ops/s | 85.08 ops/s | +121.02% |
| rowToColumnsChunk with transformer with chunkSize 2048 (count: 100000) | 27.08 ms | 12.97 ms | +108.84% | 36.96 ops/s | 77.14 ops/s | +108.71% |
| mapFakeRowStream with chunkSize 2048 (count: 100000) | 37.06 ms | 16.47 ms | +124.98% | 27.1 ops/s | 61 ops/s | +125.13% |

## Bench rowsToColumnsChunks with full supported-columns schema

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| full schema, no transformers, chunkSize 2048 (count: 100000) | 108.02 ms | 72.68 ms | +48.62% | 9.26 ops/s | 13.77 ops/s | +48.68% |
| full schema, rowsToConvertedColumnsChunks compiled, chunkSize 2048 (count: 100000) | 195.58 ms | 121.96 ms | +60.37% | 5.11 ops/s | 8.2 ops/s | +60.41% |
| full schema, rowsToConvertedColumnsChunks, chunkSize 2048 (count: 100000) | 217.45 ms | 116.69 ms | +86.35% | 4.6 ops/s | 8.57 ops/s | +86.34% |
| full schema, with all column converters, chunkSize 2048 (count: 100000) | 237.96 ms | 143.12 ms | +66.27% | 4.2 ops/s | 6.99 ops/s | +66.23% |

## Bench rowsToColumnsChunks with pre-generated rows

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| 26 columns, sync generator, chunkSize 2048 (count: 100000) | 37.96 ms | 17.22 ms | +120.43% | 26.34 ops/s | 58.09 ops/s | +120.51% |
| 26 columns, async generator, chunkSize 2048 (count: 100000) | 38.81 ms | 15.41 ms | +151.93% | 25.77 ops/s | 64.94 ops/s | +152% |

## Bench getTableCreateFromZod

Source: `bench/table-create.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| getTableCreateFromZod | 15.59 us | 7.29 us | +113.77% | 65,127.99 ops/s | 145,470.83 ops/s | +123.36% |
