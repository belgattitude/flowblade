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
| duckdb appender, count: 100000, chunk size 1024 | 55.42 ms | 45.81 ms | +20.98% | 18.05 ops/s | 21.85 ops/s | +21.09% |
| duckdb appender memory, count: 100000, chunk size 2048 | 55.85 ms | 44.68 ms | +24.98% | 17.91 ops/s | 22.4 ops/s | +25.04% |
| duckdb appender file no wal, count: 100000, chunk size 1024 | 58.47 ms | 48.96 ms | +19.42% | 17.1 ops/s | 20.43 ops/s | +19.44% |
| duckdb appender file no wal, count: 100000, chunk size 2048 | 58.63 ms | 47.91 ms | +22.38% | 17.06 ops/s | 20.9 ops/s | +22.48% |
| duckdb appender file, count: 100000, chunk size 2048 | 61.64 ms | 49.58 ms | +24.31% | 16.23 ops/s | 20.17 ops/s | +24.28% |

## DuckValueConverter.toTimestampMs, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 3.41 ms | 1.25 ms | +172.06% | 293.29 ops/s | 798.52 ops/s | +172.26% |
| from number | 4.22 ms | 2.03 ms | +107.67% | 236.81 ops/s | 492.19 ops/s | +107.85% |
| from Date | 4.23 ms | 2.03 ms | +107.98% | 236.7 ops/s | 492.27 ops/s | +107.97% |
| from date string | 6.3 ms | 5.12 ms | +23.06% | 158.9 ops/s | 195.45 ops/s | +23% |
| from ISO string | 7.77 ms | 6.95 ms | +11.75% | 128.73 ops/s | 143.82 ops/s | +11.73% |
| from SQL string | 8.32 ms | 6.75 ms | +23.26% | 120.24 ops/s | 148.25 ops/s | +23.29% |

## DuckValueConverter.toTimestamp, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from number | 4.81 ms | 3.25 ms | +48.09% | 207.98 ops/s | 317.06 ops/s | +52.45% |
| from Date | 4.96 ms | 2.94 ms | +68.6% | 201.79 ops/s | 340.36 ops/s | +68.67% |
| from ISO string | 8.62 ms | 8.41 ms | +2.56% | 116.01 ops/s | 119.19 ops/s | +2.73% |

## DuckValueConverter.toDate, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from Date | 3.98 ms | 1.66 ms | +140.68% | 251.65 ops/s | 604.8 ops/s | +140.33% |
| from ISO string | 6.03 ms | 3.98 ms | +51.47% | 165.76 ops/s | 251.35 ops/s | +51.64% |
| from date string | 6.05 ms | 3.97 ms | +52.46% | 165.53 ops/s | 252.29 ops/s | +52.41% |

## DuckValueConverter.toBigInt, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| from bigint | 525.35 us | 239.65 us | +119.21% | 1,907.58 ops/s | 4,188.76 ops/s | +119.58% |
| from number | 1.34 ms | 974.76 us | +37.59% | 746.32 ops/s | 1,030.08 ops/s | +38.02% |
| from string | 3.11 ms | 2.8 ms | +11.13% | 321.97 ops/s | 358.19 ops/s | +11.25% |

## DuckValueConverter misc, count: 100000

Source: `bench/duck-value-converter.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| toStringEnum from string | 551.36 us | 229.96 us | +139.76% | 1,817.3 ops/s | 4,356.36 ops/s | +139.72% |
| toDecimal(18,3) from number | 4.73 ms | 2.17 ms | +118.01% | 211.68 ops/s | 461.61 ops/s | +118.07% |
| toUUID from string | 12.83 ms | 10.23 ms | +25.44% | 77.98 ops/s | 97.85 ops/s | +25.49% |

## loader profile: memory (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| memory: recommended (optimistic write off, no checkpoint) | 386 ms | 391.21 ms | -1.33% | 2.59 ops/s | 2.56 ops/s | -1.31% |
| memory: defaults | 386.7 ms | 384.7 ms | +0.52% | 2.59 ops/s | 2.6 ops/s | +0.51% |

## loader profile: local disk (count: 1000000)

Source: `bench/loader-profiles.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| disk: optimistic write off | 432.52 ms | 440.24 ms | -1.75% | 2.31 ops/s | 2.27 ops/s | -1.74% |
| disk: periodic checkpoint (everyRows 204_800) | 433.09 ms | 452.51 ms | -4.29% | 2.31 ops/s | 2.21 ops/s | -4.25% |
| disk: defaults (recommended) | 433.46 ms | 440.62 ms | -1.63% | 2.31 ops/s | 2.27 ops/s | -1.62% |
| disk: small flushes (flushEveryRows 20_480, WAL path) | 474.33 ms | 490.2 ms | -3.24% | 2.11 ops/s | 2.04 ops/s | -3.18% |

## loader strategies: 5 columns, memory (count: 100000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 22.25 ms | 22.71 ms | -2.03% | 45.04 ops/s | 44.07 ops/s | -2.15% |
| ChunkAppenderStrategy | 33.61 ms | 37.37 ms | -10.06% | 29.81 ops/s | 26.8 ops/s | -10.12% |
| RowAppenderStrategy | 170.08 ms | 134.67 ms | +26.29% | 6.03 ops/s | 7.45 ops/s | +23.48% |
| PreparedInsertStrategy | 175.63 ms | 153 ms | +14.79% | 5.86 ops/s | 6.61 ops/s | +12.84% |

## loader strategies: full supported schema, memory (count: 20000)

Source: `bench/loader-strategies.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| NativeChunkAppenderStrategy | 189.63 ms | 120.33 ms | +57.59% | 5.28 ops/s | 8.32 ops/s | +57.65% |
| ChunkAppenderStrategy | 201.27 ms | 152.12 ms | +32.3% | 4.99 ops/s | 6.6 ops/s | +32.15% |
| PreparedInsertStrategy | 753.8 ms | 647.55 ms | +16.41% | 1.35 ops/s | 1.55 ops/s | +14.7% |
| RowAppenderStrategy | 928.82 ms | 566.49 ms | +63.96% | 1.11 ops/s | 1.77 ops/s | +59.75% |

## Bench rowsToColumnsChunks

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| rowToColumnsChunk with chunkSize 2048 (count: 100000) | 24.88 ms | 11.54 ms | +115.54% | 40.29 ops/s | 86.71 ops/s | +115.19% |
| rowToColumnsChunk with transformer with chunkSize 2048 (count: 100000) | 25.42 ms | 12.9 ms | +97.07% | 39.36 ops/s | 77.58 ops/s | +97.12% |
| mapFakeRowStream with chunkSize 2048 (count: 100000) | 33.24 ms | 15.5 ms | +114.38% | 30.1 ops/s | 64.51 ops/s | +114.36% |

## Bench rowsToColumnsChunks with full supported-columns schema

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| full schema, no transformers, chunkSize 2048 (count: 100000) | 105.53 ms | 69.45 ms | +51.96% | 9.49 ops/s | 14.4 ops/s | +51.82% |
| full schema, rowsToConvertedColumnsChunks compiled, chunkSize 2048 (count: 100000) | 168.31 ms | 113.29 ms | +48.56% | 5.94 ops/s | 8.84 ops/s | +48.74% |
| full schema, rowsToConvertedColumnsChunks, chunkSize 2048 (count: 100000) | 181.31 ms | 107.78 ms | +68.22% | 5.52 ops/s | 9.28 ops/s | +68.3% |
| full schema, with all column converters, chunkSize 2048 (count: 100000) | 205.49 ms | 133.77 ms | +53.62% | 4.87 ops/s | 7.48 ops/s | +53.61% |

## Bench rowsToColumnsChunks with pre-generated rows

Source: `bench/stream.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| 26 columns, sync generator, chunkSize 2048 (count: 100000) | 36.52 ms | 17.49 ms | +108.8% | 27.39 ops/s | 57.21 ops/s | +108.88% |
| 26 columns, async generator, chunkSize 2048 (count: 100000) | 36.56 ms | 15.67 ms | +133.24% | 27.36 ops/s | 63.84 ops/s | +133.32% |

## Bench getTableCreateFromZod

Source: `bench/table-create.bench.ts`

| Benchmark | Node mean latency | Bun mean latency | Bun latency difference | Node throughput | Bun throughput | Bun throughput difference |
| --- | --: | --: | --: | --: | --: | --: |
| getTableCreateFromZod | 14.76 us | 7.6 us | +94.11% | 68,511.08 ops/s | 141,585.53 ops/s | +106.66% |
