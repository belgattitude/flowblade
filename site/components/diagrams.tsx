import type { ReactNode } from "react";

/* Small inline-SVG diagram kit: themed through the Fumadocs CSS variables,
   so every diagram follows the light and dark themes. */

const C = {
  fg: "var(--color-fd-foreground)",
  muted: "var(--color-fd-muted-foreground)",
  card: "var(--color-fd-card)",
  border: "var(--color-fd-border)",
  accent: "var(--fb-accent)",
};

function Frame({
  viewBox,
  label,
  caption,
  children,
}: {
  viewBox: string;
  label: string;
  caption?: string;
  children: ReactNode;
}) {
  return (
    <figure className="not-prose my-6">
      <div className="fb-plate overflow-x-auto p-3">
        <span className="fb-tick-bl" />
        <span className="fb-tick-br" />
        <svg
          viewBox={viewBox}
          role="img"
          aria-label={label}
          className="mx-auto h-auto w-full min-w-[640px] max-w-[820px]"
          fontFamily="var(--font-sans), sans-serif"
        >
          <defs>
            <marker
              id="fb-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10 z" fill={C.muted} />
            </marker>
            <marker
              id="fb-arrow-accent"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10 z" fill={C.accent} />
            </marker>
          </defs>
          {children}
        </svg>
      </div>
      {caption ? (
        <figcaption className="mt-2 text-center text-xs text-fd-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

type NodeProps = {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  sub?: string | string[];
  accent?: boolean;
  mono?: boolean;
  dashed?: boolean;
};

function Node({ x, y, w, h, title, sub, accent, mono, dashed }: NodeProps) {
  const subs = sub === undefined ? [] : Array.isArray(sub) ? sub : [sub];
  const blockH = 16 + subs.length * 14;
  const top = y + (h - blockH) / 2 + 12;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={4}
        fill={C.card}
        stroke={accent ? C.accent : C.border}
        strokeWidth={accent ? 1.6 : 1}
        strokeDasharray={dashed ? "4 3" : undefined}
      />
      <text
        x={x + w / 2}
        y={top}
        textAnchor="middle"
        fontSize={13}
        fontWeight={600}
        fill={C.fg}
        fontFamily={mono ? "var(--font-mono), monospace" : undefined}
      >
        {title}
      </text>
      {subs.map((s, i) => (
        <text
          key={s}
          x={x + w / 2}
          y={top + 17 + i * 14}
          textAnchor="middle"
          fontSize={11}
          fill={C.muted}
        >
          {s}
        </text>
      ))}
    </g>
  );
}

function Group({
  x,
  y,
  w,
  h,
  label,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={6}
        fill="none"
        stroke={C.accent}
        strokeOpacity={0.55}
        strokeDasharray="5 4"
      />
      <text
        x={x + 12}
        y={y + 18}
        fontSize={11}
        fontWeight={600}
        letterSpacing={1}
        fill={C.accent}
      >
        {label}
      </text>
    </g>
  );
}

function Arrow({
  d,
  accent,
  label,
  lx,
  ly,
}: {
  d: string;
  accent?: boolean;
  label?: string;
  lx?: number;
  ly?: number;
}) {
  return (
    <g>
      <path
        d={d}
        fill="none"
        stroke={accent ? C.accent : C.muted}
        strokeWidth={1.4}
        markerEnd={`url(#${accent ? "fb-arrow-accent" : "fb-arrow"})`}
      />
      {label ? (
        <text
          x={lx}
          y={ly}
          textAnchor="middle"
          fontSize={10.5}
          fill={C.muted}
          fontStyle="italic"
        >
          {label}
        </text>
      ) : null}
    </g>
  );
}

function Step({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={10} fill={C.accent} />
      <text
        x={x}
        y={y + 4}
        textAnchor="middle"
        fontSize={11}
        fontWeight={700}
        fill="var(--color-fd-primary-foreground)"
      >
        {n}
      </text>
    </g>
  );
}

/** SQLDuck overview: what goes in, what comes out, and the tool for each. */
export function SqlduckOverview() {
  return (
    <Frame
      viewBox="0 0 780 330"
      label="SQLDuck moves data into DuckDB with the loader and CrossQuery, and out of DuckDB with the exporter."
      caption="SQLDuck moves data into DuckDB, runs SQL on it, and moves it out."
    >
      <text x={110} y={22} textAnchor="middle" fontSize={11} fill={C.muted} letterSpacing={1}>
        DATA IN
      </text>
      <text x={670} y={22} textAnchor="middle" fontSize={11} fill={C.muted} letterSpacing={1}>
        DATA OUT
      </text>

      <Node x={20} y={40} w={180} h={54} title="Your rows" sub="arrays, generators, streams" />
      <Node x={20} y={118} w={180} h={54} title="Postgres, SQL Server..." sub="through Flowblade datasources" />
      <Node x={20} y={196} w={180} h={54} title="Query results" sub="Kysely source, any datasource" />

      <Group x={250} y={36} w={280} h={262} label="DUCKDB" />
      <Node x={270} y={60} w={240} h={48} title="DuckTableLoader" sub="Zod schema, appender" mono accent />
      <Node x={270} y={124} w={240} h={48} title="CrossQuery" sub="temp tables, one SQL query" mono accent />
      <Node x={270} y={188} w={240} h={48} title="QueryExporter" sub="COPY, rows stay in DuckDB" mono accent />
      <Node x={270} y={246} w={240} h={40} title="DuckSecretsManager" sub="azure, s3, gcs, r2, http" mono dashed />

      <Node x={580} y={40} w={180} h={54} title="File" sub="CSV, Parquet, XLSX" />
      <Node x={580} y={118} w={180} h={54} title="Object storage" sub="Azure, S3, GCS, R2" />
      <Node x={580} y={196} w={180} h={54} title="HTTP response" sub="streamed download" />

      <Arrow d="M200 67 H268" accent />
      <Arrow d="M200 145 H268" accent />
      <Arrow d="M200 223 C 235 223, 235 160, 268 156" />
      <Arrow d="M512 212 C 545 212, 545 67, 578 67" accent />
      <Arrow d="M512 212 C 545 212, 545 145, 578 145" accent />
      <Arrow d="M512 212 C 545 212, 545 223, 578 223" accent />
      <Arrow d="M512 266 C 560 266, 560 175, 578 160" />
    </Frame>
  );
}

/** The loader: rows -> schema -> strategy -> table. */
export function LoaderPipeline() {
  return (
    <Frame
      viewBox="0 0 780 200"
      label="DuckTableLoader reads rows, converts them with a Zod schema, writes them with a load strategy into a DuckDB table and returns the totals."
      caption="One load: the schema defines the table and converts the values, the strategy writes them."
    >
      <Node x={10} y={50} w={140} h={64} title="rows" sub={["array, generator,", "async iterable, stream"]} />
      <Node x={200} y={50} w={150} h={64} title="Zod schema" sub={["creates the columns,", "converts the values"]} accent />
      <Node x={400} y={50} w={160} h={64} title="LoadStrategy" sub={["ChunkAppender (default)", "chunks of up to 2048 rows"]} accent />
      <Node x={610} y={50} w={160} h={64} title="DuckDB table" sub="appended, then flushed" />
      <Arrow d="M150 82 H198" accent />
      <Arrow d="M350 82 H398" accent />
      <Arrow d="M560 82 H608" accent />
      <Arrow d="M690 114 V158 H280" label="{ totalRows, timeMs }" lx={500} ly={150} />
      <text x={230} y={178} fontSize={12} fill={C.muted} textAnchor="middle">
        result
      </text>
    </Frame>
  );
}

/** Export: query -> COPY -> destination. */
export function ExportFlow() {
  return (
    <Frame
      viewBox="0 0 780 250"
      label="QueryExporter runs a COPY of a parameterized query in DuckDB, optionally mapped and with selected columns, to a file, object storage or an HTTP response."
      caption="The data never goes through JavaScript: DuckDB writes the file itself."
    >
      <Node x={10} y={30} w={170} h={56} title="sql`SELECT ...`" sub="parameters are bound" mono />
      <Node x={10} y={150} w={170} h={56} title="Kysely source" sub="loaded in a temp table first" />
      <Group x={225} y={20} w={250} h={196} label="DUCKDB" />
      <Node x={245} y={44} w={210} h={44} title="mapQuery" sub="filter, order, compute" mono />
      <Node x={245} y={98} w={210} h={44} title="selectColumns" sub="pick, reorder, rename" mono />
      <Node x={245} y={152} w={210} h={44} title="COPY ... TO" sub="csv, parquet, excel" accent mono />
      <Node x={540} y={20} w={230} h={56} title="toFile()" sub="path, row count, size" mono />
      <Node x={540} y={96} w={230} h={56} title="toObjectStorage()" sub="az://, s3://, gs://" mono />
      <Node x={540} y={172} w={230} h={56} title="toResponse()" sub="stream, temp file cleaned up" mono />
      <Arrow d="M180 58 H243" accent />
      <Arrow d="M180 178 C 215 178, 215 80, 243 70" />
      <Arrow d="M350 88 V96" />
      <Arrow d="M350 142 V150" />
      <Arrow d="M457 174 C 500 174, 500 48, 538 48" accent />
      <Arrow d="M457 174 C 500 174, 500 124, 538 124" accent />
      <Arrow d="M457 174 C 500 174, 500 200, 538 200" accent />
    </Frame>
  );
}

/** CrossQuery: the lifecycle of one call. */
export function CrossQueryFlow() {
  return (
    <Frame
      viewBox="0 0 800 330"
      label="CrossQuery runs each source query on its own database, streams the rows into temporary DuckDB tables, runs one DuckDB query on them, returns the result and drops the tables."
      caption="One call to cross.query(): each database does its own work, DuckDB does the join."
    >
      <Node x={10} y={50} w={160} h={64} title="Postgres" sub={["users", "SELECT id, name ..."]} />
      <Node x={10} y={150} w={160} h={64} title="SQL Server" sub={["orders", "SELECT user_id, total ..."]} />

      <Group x={230} y={20} w={400} h={290} label="DUCKDB (memory or file)" />
      <Node x={255} y={50} w={150} h={64} title="temp table" sub="users" mono accent />
      <Node x={255} y={150} w={150} h={64} title="temp table" sub="orders" mono accent />
      <Node x={450} y={90} w={160} h={84} title="one SQL query" sub={["SELECT ... FROM users u", "JOIN orders o ..."]} mono accent />
      <Node x={255} y={240} w={355} h={44} title="DROP the tables" sub="always, whatever the outcome" dashed />

      <Node x={670} y={100} w={120} h={64} title="QResult" sub={["data, error, meta", "one span per step"]} />

      <Arrow d="M170 82 H253" accent label="streamed" lx={212} ly={72} />
      <Arrow d="M170 182 H253" accent label="streamed" lx={212} ly={172} />
      <Arrow d="M405 82 C 430 82, 430 118, 448 118" accent />
      <Arrow d="M405 182 C 430 182, 430 146, 448 146" accent />
      <Arrow d="M610 132 H668" accent />
      <Arrow d="M530 176 V238" />

      <Step x={22} y={32} n={1} />
      <text x={38} y={36} fontSize={11} fill={C.muted}>sources load in parallel (concurrency)</text>
      <Step x={440} y={300} n={2} />
      <text x={456} y={304} fontSize={11} fill={C.muted}>span names: attach, materialization, sql, cleanup</text>
    </Frame>
  );
}

/** Cache behaviour across calls. */
export function CacheTimeline() {
  const rows = [
    { y: 50, call: "call 1", origin: "loaded", note: "queries the source, keeps the table", hit: false },
    { y: 100, call: "call 2", origin: "cache-hit", note: "no query on the database", hit: true },
    { y: 150, call: "call 3", origin: "cache-hit", note: "still within the ttl", hit: true },
    { y: 200, call: "call 4", origin: "cache-miss", note: "ttl over or invalidated: loaded again", hit: false },
  ];
  return (
    <Frame
      viewBox="0 0 780 270"
      label="With a cache option, the first call loads the source table, the next calls reuse it until the ttl is over or it is invalidated, then it is loaded again."
      caption="A source with a cache option keeps its table between calls. The origin is reported in the meta."
    >
      <text x={20} y={26} fontSize={11} fill={C.muted} letterSpacing={1}>CALL</text>
      <text x={110} y={26} fontSize={11} fill={C.muted} letterSpacing={1}>SOURCE TABLE ORIGIN</text>
      {rows.map((r) => (
        <g key={r.call}>
          <text x={20} y={r.y + 22} fontSize={13} fontWeight={600} fill={C.fg}>{r.call}</text>
          <rect
            x={110}
            y={r.y}
            width={190}
            height={32}
            rx={4}
            fill={C.card}
            stroke={r.hit ? C.accent : C.border}
            strokeWidth={r.hit ? 1.6 : 1}
          />
          <text x={205} y={r.y + 21} textAnchor="middle" fontSize={12} fill={C.fg} fontFamily="var(--font-mono), monospace">
            {r.origin}
          </text>
          <text x={320} y={r.y + 21} fontSize={12} fill={C.muted}>{r.note}</text>
        </g>
      ))}
      <path d="M110 244 H760" stroke={C.border} />
      <text x={110} y={262} fontSize={11} fill={C.muted}>
        invalidate({"{ tags }"}) or {"{ namespace }"} · prune() · ttl
      </text>
      <text x={760} y={262} fontSize={11} fill={C.muted} textAnchor="end">
        concurrent calls share one load: cache-shared
      </text>
    </Frame>
  );
}

/** The three load strategies, side by side. */
export function StrategyCards() {
  const items = [
    ["ChunkAppenderStrategy", "default", "Writes column chunks with the DuckDB appender. Generally the fastest bulk load."],
    ["RowAppenderStrategy", "diagnostics", "Appends row by row, so a failure names the row and the column."],
    ["PreparedInsertStrategy", "conflicts", "INSERT ... SELECT with primary-key conflict handling."],
  ];
  return (
    <div className="not-prose my-6 grid gap-3 sm:grid-cols-3">
      {items.map(([name, tag, body]) => (
        <div key={name} className="fb-plate p-4">
          <span className="fb-tick-bl" />
          <span className="fb-tick-br" />
          <p className="mb-1 inline-block rounded-full border border-fd-border px-2 py-0.5 text-[11px] uppercase tracking-wider text-fd-primary">
            {tag}
          </p>
          <p className="mb-1.5 break-words font-mono text-[13px] font-semibold text-fd-foreground">
            {name}
          </p>
          <p className="text-sm leading-relaxed text-fd-muted-foreground">{body}</p>
        </div>
      ))}
    </div>
  );
}

/** The four managers around a DuckDB connection. */
export function ManagersMap() {
  return (
    <Frame
      viewBox="0 0 780 250"
      label="Four managers, for databases, extensions, settings and secrets, are created from the same DuckDB connection."
      caption="Each manager is created from a connection and administers one aspect of it."
    >
      <Node x={290} y={95} w={200} h={60} title="DuckDBConnection" sub="from your DuckDBInstance" accent mono />
      <Node x={20} y={20} w={230} h={64} title="DuckDatabaseManager" sub={["attach, detach, use,", "checkpoint, vacuum"]} mono />
      <Node x={530} y={20} w={230} h={64} title="DuckExtensionsManager" sub={["install, load, search"]} mono />
      <Node x={20} y={166} w={230} h={64} title="DuckSettingsManager" sub={["getCurrentSettings,", "withSessionSettings"]} mono />
      <Node x={530} y={166} w={230} h={64} title="DuckSecretsManager" sub={["create, drop, list,", "withSecret"]} mono />
      <Arrow d="M250 70 C 275 70, 275 112, 288 118" accent />
      <Arrow d="M530 70 C 505 70, 505 112, 492 118" accent />
      <Arrow d="M250 180 C 275 180, 275 138, 288 132" accent />
      <Arrow d="M530 180 C 505 180, 505 138, 492 132" accent />
    </Frame>
  );
}
