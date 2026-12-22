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
        fontSize={mono ? 12 : 13}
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
      viewBox="0 0 800 420"
      label="CrossQuery runs the Kysely queries of Postgres (user) and SQL Server (customer) and streams the rows into temporary DuckDB tables. The Databricks order statistics are loaded into a DuckDB table beforehand. One DuckDB query joins them, the result is returned and the temporary tables are dropped."
      caption="One call to cross.query(): the sources are streamed in, DuckDB does the join. The Databricks table is loaded beforehand, and kept."
    >
      <Group x={230} y={14} w={400} h={372} label="DUCKDB (memory or file)" />

      <Node x={10} y={40} w={170} h={64} title="Postgres" sub={["user", "SELECT id, name ..."]} />
      <Node x={255} y={40} w={150} h={64} title="temp table" sub="user" mono accent />
      <Arrow d="M180 72 H253" accent label="streamed" lx={216} ly={64} />
      <Arrow d="M405 72 C 430 72, 430 172, 448 172" accent />

      <Node x={10} y={140} w={170} h={64} title="SQL Server" sub={["customer", "SELECT id, user_id ..."]} />
      <Node x={255} y={140} w={150} h={64} title="temp table" sub="customer" mono accent />
      <Arrow d="M180 172 H253" accent label="streamed" lx={216} ly={164} />
      <Arrow d="M405 172 H448" accent />

      <Node x={10} y={240} w={170} h={64} title="Databricks" sub={["orders_stats", "SELECT customer_id, total ..."]} />
      <Node x={255} y={240} w={150} h={64} title="orders_stats" sub="loaded beforehand, kept" mono />
      <Arrow d="M180 272 H253" label="loader" lx={216} ly={264} />
      <Arrow d="M405 272 C 430 272, 430 194, 448 194" />

      <Node x={450} y={130} w={165} h={104} title="one SQL query" sub={["FROM user u", "JOIN customer c ...", "JOIN orders_stats s ..."]} mono accent />
      <Node x={255} y={328} w={360} h={44} title="DROP the temp tables" sub="always, whatever the outcome" dashed />
      <Arrow d="M532 234 V326" />

      <Node x={672} y={140} w={118} h={84} title="QResult" sub={["data, error, meta", "one span per step"]} />
      <Arrow d="M615 182 H670" accent />

      <Step x={22} y={398} n={1} />
      <text x={38} y={402} fontSize={11} fill={C.muted}>sources load in parallel (concurrency)</text>
      <Step x={400} y={398} n={2} />
      <text x={416} y={402} fontSize={11} fill={C.muted}>spans: attach, materialization, sql, cleanup</text>
    </Frame>
  );
}

/** Cache behaviour across calls. */
export function CacheTimeline() {
  const rows = [
    { y: 50, call: "call 1", origin: "cache-miss", note: "queries the source, keeps the table", hit: false },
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
    ["ChunkAppenderStrategy", "default", "Writes column chunks with the DuckDB appender. Fast and stable."],
    ["NativeChunkAppenderStrategy", "fastest, experimental", "Same appender, but writes the chunks straight into native DuckDB vectors."],
    ["RowAppenderStrategy", "diagnostics", "Appends row by row, so a failure names the row and the column."],
    ["PreparedInsertStrategy", "conflicts", "INSERT ... SELECT with primary-key conflict handling."],
  ];
  return (
    <div className="not-prose my-6 grid gap-3 sm:grid-cols-2">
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

/** Chip: a small rounded label. */
function Chip({
  x,
  y,
  w,
  text,
  accent,
  mono = true,
}: {
  x: number;
  y: number;
  w: number;
  text: string;
  accent?: boolean;
  mono?: boolean;
}) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={24}
        rx={12}
        fill={C.card}
        stroke={accent ? C.accent : C.border}
        strokeWidth={accent ? 1.4 : 1}
      />
      <text
        x={x + w / 2}
        y={y + 16}
        textAnchor="middle"
        fontSize={11}
        fill={C.fg}
        fontFamily={mono ? "var(--font-mono), monospace" : undefined}
      >
        {text}
      </text>
    </g>
  );
}

/** Layers: application, core contract, adapters, drivers. */
export function CoreArchitecture() {
  const adapters = [
    ["source-kysely", "Kysely"],
    ["source-knex", "Knex"],
    ["source-duckdb", "@duckdb/node-api"],
    ["source-databricks-sql", "@databricks/sql"],
  ];
  return (
    <Frame
      viewBox="0 0 800 380"
      label="The application talks to the core contract, implemented by the adapters Kysely, Knex, DuckDB and Databricks SQL, each wrapping its driver. SQLDuck builds on the DuckDB adapter."
      caption="Core defines the behaviour once. Adapters translate it to a driver."
    >
      <Node x={20} y={14} w={600} h={44} title="Your application" sub="ds.query() · ds.transaction() · ds.stream()" />

      <Group x={20} y={80} w={600} h={96} label="@FLOWBLADE/CORE" />
      <Chip x={40} y={118} w={150} text="DatasourceInterface" accent />
      <Chip x={198} y={118} w={70} text="QResult" accent />
      <Chip x={276} y={118} w={70} text="QErrors" accent />
      <Chip x={354} y={118} w={60} text="QMeta" accent />
      <Chip x={422} y={118} w={110} text="QColumnModel" accent />
      <Chip x={40} y={146} w={250} text="TransactionalDatasourceInterface" accent />
      <Chip x={298} y={146} w={140} text="runTransaction()" accent />

      {adapters.map(([name], i) => (
        <Node key={name} x={20 + i * 153} y={204} w={141} h={50} title={name.replace("source-", "")} sub="adapter" mono />
      ))}
      {adapters.map(([, driver], i) => (
        <Node key={driver} x={20 + i * 153} y={284} w={141} h={50} title={driver} sub="driver" dashed />
      ))}
      {adapters.map((_, i) => (
        <g key={i}>
          <Arrow d={`M${90 + i * 153} 176 V202`} accent />
          <Arrow d={`M${90 + i * 153} 254 V282`} />
        </g>
      ))}
      <Arrow d="M320 58 V78" accent />
      <text x={20} y={364} fontSize={11} fill={C.muted}>
        Your database, your pool, your connection string: Flowblade wraps what you already configured.
      </text>

      <Node x={650} y={204} w={130} h={130} title="sqlduck" sub={["load, export,", "CrossQuery"]} accent mono />
      <Arrow d="M650 262 C 640 262, 640 262, 614 262" accent />
    </Frame>
  );
}

/** Without / with Flowblade. */
export function BeforeAfter() {
  const drivers = ["Kysely", "Knex", "DuckDB", "Databricks"];
  return (
    <Frame
      viewBox="0 0 800 300"
      label="Without Flowblade the application handles each driver's own result, error, cancellation and transaction behaviour. With Flowblade it handles one result shape."
      caption="The glue that every service rewrites, written once."
    >
      <text x={190} y={24} textAnchor="middle" fontSize={11} fill={C.muted} letterSpacing={1}>WITHOUT</text>
      <text x={610} y={24} textAnchor="middle" fontSize={11} fill={C.accent} letterSpacing={1}>WITH FLOWBLADE</text>
      <Node x={20} y={110} w={110} h={64} title="Your code" sub="4 code paths" />
      {drivers.map((d, i) => (
        <g key={d}>
          <Node x={220} y={40 + i * 62} w={140} h={50} title={d} sub="own result · errors · tx" dashed />
          <Arrow d={`M130 142 C 170 142, 180 ${65 + i * 62}, 218 ${65 + i * 62}`} />
        </g>
      ))}
      <path d="M400 30 V280" stroke={C.border} strokeDasharray="3 4" />
      <Node x={440} y={110} w={110} h={64} title="Your code" sub="1 code path" />
      <Node x={600} y={96} w={180} h={92} title="{ data, error, meta }" sub={["same codes, same meta,", "same transactions"]} accent mono />
      <Arrow d="M550 142 H598" accent />
      <text x={690} y={222} textAnchor="middle" fontSize={11} fill={C.muted}>Kysely · Knex · DuckDB · Databricks</text>
    </Frame>
  );
}

/** QResult anatomy. */
export function QResultAnatomy() {
  return (
    <Frame
      viewBox="0 0 780 260"
      label="A QResult holds either data or an error, and always meta. Checking error narrows the type of data."
      caption="Checking error narrows data, even after destructuring."
    >
      <Node x={20} y={96} w={140} h={64} title="await ds.query()" sub="never throws" mono />
      <Node x={230} y={22} w={290} h={96} title="success" sub={["data: TData[]", "error: undefined", "meta: QMeta"]} accent mono />
      <Node x={230} y={142} w={290} h={96} title="failure" sub={["data: undefined", "error: { code, message, cause }", "meta: QMeta"]} mono />
      <Arrow d="M160 120 C 195 120, 195 70, 228 70" accent />
      <Arrow d="M160 136 C 195 136, 195 190, 228 190" />
      <Node x={570} y={22} w={190} h={96} title="data.map()" sub={["toJsonifiable()", "meta.getTotalTimeMs()"]} mono />
      <Node x={570} y={142} w={190} h={96} title="error.code" sub={["error.cause", "(left out by toJsonifiable)"]} mono />
      <Arrow d="M520 70 H568" accent />
      <Arrow d="M520 190 H568" />
    </Frame>
  );
}

/** Error codes and thrown classes. */
export function ErrorCodes() {
  const query: [string, string][] = [
    ["QUERY_FAILED", "QErrors.QueryFailed"],
    ["ABORTED", "QErrors.Aborted"],
    ["TOO_MANY_RESULTS", "QErrors.TooManyResults"],
    ["MAP_FAILED", "(result.map only)"],
  ];
  const tx: [string, string][] = [
    ["ROLLED_BACK", "callback threw, tx.rollback()"],
    ["DOMAIN_ROLLBACK", "QErrors.DomainRollback"],
    ["TRANSACTION_FAILED", "QErrors.TransactionFailed"],
    ["TRANSACTION_CONFLICT", "QErrors.TransactionConflict"],
  ];
  return (
    <Frame
      viewBox="0 0 800 250"
      label="Error codes of queries and of transactions, with the exception class that the OrThrow variants throw."
      caption="query() returns the code in error.code, queryOrThrow() throws the matching class."
    >
      <text x={20} y={22} fontSize={11} fill={C.muted} letterSpacing={1}>QUERIES</text>
      <text x={420} y={22} fontSize={11} fill={C.muted} letterSpacing={1}>TRANSACTIONS</text>
      {query.map(([code, cls], i) => (
        <g key={code}>
          <Chip x={20} y={36 + i * 46} w={190} text={code} accent />
          <Arrow d={`M212 ${48 + i * 46} H246`} />
          <text x={254} y={52 + i * 46} fontSize={12} fill={C.muted} fontFamily="var(--font-mono), monospace">{cls}</text>
        </g>
      ))}
      {tx.map(([code, cls], i) => (
        <g key={code}>
          <Chip x={420} y={36 + i * 46} w={190} text={code} accent />
          <Arrow d={`M612 ${48 + i * 46} H636`} />
          <text x={644} y={52 + i * 46} fontSize={11} fill={C.muted}>{cls}</text>
        </g>
      ))}
      <text x={20} y={232} fontSize={11} fill={C.muted}>
        queryOneOrThrow() also throws QErrors.NoResult when there is no row.
      </text>
    </Frame>
  );
}

/** The method family: throws or not, one or many. */
export function MethodGrid() {
  return (
    <Frame
      viewBox="0 0 780 250"
      label="query and queryOne return a QResult and never throw. queryOrThrow and queryOneOrThrow return data and throw. stream yields rows and throws during iteration."
      caption="Pick the style per call site: the two columns do the same work."
    >
      <text x={290} y={24} textAnchor="middle" fontSize={11} fill={C.accent} letterSpacing={1}>RETURNS A RESULT</text>
      <text x={590} y={24} textAnchor="middle" fontSize={11} fill={C.muted} letterSpacing={1}>THROWS</text>
      <text x={20} y={76} fontSize={12} fill={C.muted}>many rows</text>
      <text x={20} y={146} fontSize={12} fill={C.muted}>one row</text>
      <Node x={120} y={42} w={340} h={50} title="query()" sub="{ data: rows[], error, meta }" accent mono />
      <Node x={470} y={42} w={290} h={50} title="queryOrThrow()" sub="{ data: rows[], meta } or throws" mono />
      <Node x={120} y={112} w={340} h={50} title="queryOne()" sub="row | null, TOO_MANY_RESULTS" accent mono />
      <Node x={470} y={112} w={290} h={50} title="queryOneOrThrow()" sub="exactly one row, or NoResult" mono />
      <Node x={120} y={182} w={640} h={50} title="stream()" sub="async iterator of rows, failures thrown during iteration" dashed mono />
    </Frame>
  );
}

/** Shape of QMeta. */
export function MetaShape() {
  return (
    <Frame
      viewBox="0 0 780 270"
      label="QMeta holds a name, a list of spans (SQL, transaction, savepoint) and optionally the column model of the result."
      caption="Every result carries its own diagnostics."
    >
      <Group x={20} y={14} w={740} h={240} label="QMETA" />
      <Node x={40} y={44} w={200} h={50} title="name" sub="the query name option" mono />
      <Node x={40} y={110} w={200} h={50} title="columnModel?" sub="when the adapter can tell" mono />
      <Node x={40} y={176} w={200} h={50} title="getTotalTimeMs()" sub="sum of the spans" mono />
      <Node x={290} y={44} w={450} h={50} title="spans[]" sub="in execution order" accent mono />
      <Node x={290} y={120} w={140} h={100} title="sql" sub={["sql", "params", "timeMs", "affectedRows"]} mono />
      <Node x={440} y={120} w={140} h={100} title="transaction" sub={["status", "isolation level", "access mode", "retries"]} mono />
      <Node x={590} y={120} w={150} h={100} title="savepoint" sub={["status", "timeMs"]} mono />
      <Arrow d="M360 94 V118" accent />
      <Arrow d="M510 94 V118" accent />
      <Arrow d="M665 94 V118" accent />
    </Frame>
  );
}

/** What happens to a transaction. */
export function TransactionLifecycle() {
  const ys = [20, 105, 190, 275, 375];
  const mid = 215;
  const triggers: [string, string][] = [
    ["the callback returns", "in-flight queries awaited"],
    ["throws or rollback()", "expected or not"],
    ["a query fails", "onFailedQuery: rollback"],
    ["a conflict", "serialization, deadlock"],
    ["the signal aborts", "before the commit"],
  ];
  const outcomes: [string, string][] = [
    ["COMMIT", "data"],
    ["ROLLBACK", "ROLLED_BACK · DOMAIN_ROLLBACK"],
    ["ROLLBACK", "TRANSACTION_FAILED"],
    ["ROLLBACK", "TRANSACTION_CONFLICT"],
    ["ROLLBACK", "ABORTED"],
  ];
  return (
    <Frame
      viewBox="0 0 800 440"
      label="A transaction begins, runs the callback, and commits on return. A throw, a rollback, a failed query or an abort rolls back. A recognized conflict rolls back, waits with backoff and runs the callback again when retry is configured."
      caption="Every path ends in a commit or a rollback, never in a dangling transaction."
    >
      <Node x={10} y={mid - 27} w={110} h={54} title="BEGIN" sub="isolation · mode" mono />
      <Node x={170} y={mid - 27} w={150} h={54} title="callback(tx)" sub="queries on tx only" accent mono />
      <Arrow d={`M120 ${mid} H168`} accent />
      {ys.map((y, i) => (
        <g key={y}>
          <Node x={380} y={y} w={170} h={50} title={triggers[i][0]} sub={triggers[i][1]} />
          <Node x={605} y={y} w={190} h={50} title={outcomes[i][0]} sub={outcomes[i][1]} accent={i === 0} mono />
          <Arrow d={`M320 ${mid} C 350 ${mid}, 350 ${y + 25}, 378 ${y + 25}`} accent={i === 0} />
          <Arrow d={`M550 ${y + 25} H603`} accent={i === 0} />
        </g>
      ))}
      <path
        d={`M700 325 V345 H95 V${mid + 29}`}
        fill="none"
        stroke={C.accent}
        strokeDasharray="5 4"
        strokeWidth={1.4}
        markerEnd="url(#fb-arrow-accent)"
      />
      <text x={400} y={339} textAnchor="middle" fontSize={10.5} fill={C.accent} fontStyle="italic">
        retry: {"{ maxRetries }"} · exponential backoff, the callback runs again
      </text>
    </Frame>
  );
}

/** Savepoint timeline. */
export function SavepointTimeline() {
  const steps = [
    ["BEGIN", false],
    ["insert A", false],
    ["SAVEPOINT", true],
    ["insert B (fails)", true],
    ["ROLLBACK TO", true],
    ["insert C", false],
    ["COMMIT", false],
  ] as const;
  return (
    <Frame
      viewBox="0 0 800 190"
      label="Inside a transaction, a savepoint isolates a statement that fails. Rolling back to the savepoint discards its work while the transaction continues, so A and C are committed."
      caption="A failed statement rolls back to its savepoint only: A and C are committed."
    >
      <path d="M40 100 H760" stroke={C.border} strokeWidth={2} />
      <rect x={250} y={58} width={330} height={84} rx={6} fill="none" stroke={C.accent} strokeOpacity={0.6} strokeDasharray="5 4" />
      <text x={262} y={74} fontSize={10.5} fontWeight={600} letterSpacing={1} fill={C.accent}>tx.savepoint()</text>
      {steps.map(([label, inSp], i) => {
        const x = 70 + i * 110;
        const failed = label.includes("fails");
        return (
          <g key={label}>
            <circle cx={x} cy={100} r={7} fill={failed ? C.card : C.accent} stroke={failed ? C.muted : C.accent} strokeWidth={1.5} />
            <text x={x} y={inSp ? 128 : 76} textAnchor="middle" fontSize={11} fill={C.fg} fontFamily="var(--font-mono), monospace">{label}</text>
          </g>
        );
      })}
      <text x={400} y={176} textAnchor="middle" fontSize={11} fill={C.muted}>
        kept: A, C · discarded: B
      </text>
    </Frame>
  );
}

/** What you write vs what core gives you. */
export function ImplementSplit() {
  const rows: [string, string][] = [
    ["Compile the query, call the driver", "createQResultSuccess() · createQResultError()"],
    ["Time it and describe it", "createSqlSpan() · QMeta · span logger"],
    ["Map driver errors and aborts", "createQueryFailure() · combineSignals()"],
    ["Begin, commit, roll back", "runTransaction(): retries, abort, tracking"],
    ["Create and release savepoints", "runSavepoint() · createSavepointName()"],
  ];
  return (
    <Frame
      viewBox="0 0 800 290"
      label="An adapter writes the driver specific parts, and core provides the result, span, error, transaction and savepoint helpers."
      caption="An adapter is mostly the left column."
    >
      <text x={20} y={22} fontSize={11} fill={C.muted} letterSpacing={1}>YOU WRITE (DRIVER SPECIFIC)</text>
      <text x={430} y={22} fontSize={11} fill={C.accent} letterSpacing={1}>CORE PROVIDES</text>
      {rows.map(([a, b], i) => (
        <g key={a}>
          <Node x={20} y={36 + i * 50} w={340} h={40} title={a} />
          <Node x={430} y={36 + i * 50} w={350} h={40} title={b} accent mono />
          <Arrow d={`M360 ${56 + i * 50} H428`} accent />
        </g>
      ))}
    </Frame>
  );
}

export type BenchGroup = {
  label: string;
  /** Mean latency in ms, by runtime, lower is better. */
  values: Record<string, number>;
  highlight?: boolean;
};

const fmtMs = (ms: number) =>
  ms >= 100 ? `${Math.round(ms)} ms` : `${ms.toFixed(1)} ms`;

/** Grouped horizontal bars: mean latency per strategy, one bar per runtime. */
export function BenchChart({
  title,
  groups,
  series = ["Node.js", "Bun"],
  note,
}: {
  title: string;
  groups: BenchGroup[];
  series?: string[];
  note?: string;
}) {
  const left = 190;
  const right = 130;
  const width = 780;
  const barArea = width - left - right;
  const rowH = 14 + series.length * 18;
  const top = 44;
  const height = top + groups.length * rowH + 8;
  const max = Math.max(...groups.flatMap((g) => Object.values(g.values)));
  const best = Math.min(
    ...groups.map((g) => g.values[series[0]] ?? Number.POSITIVE_INFINITY)
  );
  const fills = [C.accent, "color-mix(in oklab, var(--color-fd-muted-foreground) 55%, transparent)"];
  return (
    <>
    <Frame
      viewBox={`0 0 ${width} ${height}`}
      label={`${title}. Mean latency in milliseconds, lower is better.`}
      caption={note}
    >
      <text x={left} y={20} fontSize={12} fontWeight={600} fill={C.fg}>
        {title}
      </text>
      {series.map((s, i) => (
        <g key={s} transform={`translate(${width - right - 150 + i * 80} 12)`}>
          <rect width={10} height={10} rx={2} fill={fills[i]} />
          <text x={15} y={9} fontSize={11} fill={C.muted}>
            {s}
          </text>
        </g>
      ))}
      <text x={20} y={34} fontSize={10.5} fill={C.muted}>
        mean latency, lower is better · right: Node.js vs the fastest
      </text>
      {groups.map((g, gi) => {
        const y = top + gi * rowH;
        const first = g.values[series[0]] ?? 0;
        return (
          <g key={g.label}>
            <text
              x={left - 12}
              y={y + rowH / 2 + 3}
              textAnchor="end"
              fontSize={12}
              fontWeight={g.highlight ? 700 : 500}
              fill={C.fg}
              fontFamily="var(--font-mono), monospace"
            >
              {g.label}
            </text>
            {series.map((s, si) => {
              const v = g.values[s] ?? 0;
              const w = Math.max(2, (v / max) * barArea);
              const by = y + 4 + si * 18;
              return (
                <g key={s}>
                  <rect x={left} y={by} width={w} height={14} rx={2} fill={fills[si]} />
                  <text x={left + w + 6} y={by + 11} fontSize={11} fill={C.fg}>
                    {fmtMs(v)}
                  </text>
                </g>
              );
            })}
            <text
              x={width - 12}
              y={y + rowH / 2 + 3}
              textAnchor="end"
              fontSize={12}
              fontWeight={600}
              fill={first === best ? C.accent : C.muted}
            >
              {first === best ? "fastest" : `${(first / best).toFixed(1)}x slower`}
            </text>
          </g>
        );
      })}
      <path d={`M${left} ${top - 4} V${height - 6}`} stroke={C.border} />
    </Frame>
    <table className="sr-only">
      <caption>{title}, mean latency in milliseconds (lower is better)</caption>
      <thead>
        <tr>
          <th scope="col">Strategy</th>
          {series.map((s) => (
            <th key={s} scope="col">{s}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => (
          <tr key={g.label}>
            <th scope="row">{g.label}</th>
            {series.map((s) => (
              <td key={s}>{fmtMs(g.values[s] ?? 0)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    </>
  );
}

/** Zod schema to CREATE TABLE, line by line. */
export function ZodToTable() {
  const rows: { zod: string; type: string; rest: string }[] = [
    { zod: "id: z.int32().meta({ primaryKey: true })", type: "INTEGER", rest: " PRIMARY KEY" },
    { zod: "email: z.email()", type: "VARCHAR", rest: " NOT NULL" },
    { zod: "name: z.string().nullable()", type: "VARCHAR", rest: "" },
    { zod: "price: z.number().multipleOf(0.01)", type: "DECIMAL(18,2)", rest: " NOT NULL" },
    { zod: 'status: z.enum(["draft", "published"])', type: "ENUM('draft', 'published')", rest: " NOT NULL" },
    { zod: "tags: z.array(z.string())", type: "VARCHAR[]", rest: " NOT NULL" },
    { zod: "created_at: z.iso.datetime()", type: "TIMESTAMP_MS", rest: " NOT NULL" },
  ];
  const lh = 30;
  const top = 36;
  const bodyTop = top + lh;
  const height = top + (rows.length + 2) * lh + 22;
  const mono = "var(--font-mono), monospace";
  const pre = { whiteSpace: "pre" } as const;
  const line = (i: number) => top + i * lh + 20;
  return (
    <Frame
      viewBox={`0 0 860 ${height}`}
      label="A Zod object schema on the left is converted, column by column, into a CREATE TABLE statement on the right. Each Zod type is inferred as a DuckDB type, and nullability becomes a NOT NULL constraint."
      caption="getTableCreateFromZod output for the schema on the left (the loader runs it for you)"
    >
      <Group x={14} y={14} w={410} h={height - 28} label="ZOD SCHEMA" />
      <Group x={466} y={14} w={380} h={height - 28} label="DUCKDB TABLE" />
      <g fontFamily={mono} fontSize={12} fill={C.fg} style={pre}>
        <text x={30} y={line(0)} fill={C.muted}>{"z.object({"}</text>
        {rows.map((r, i) => (
          <text key={r.zod} x={30} y={line(i + 1)}>
            {"  " + r.zod + ","}
          </text>
        ))}
        <text x={30} y={line(rows.length + 1)} fill={C.muted}>{"})"}</text>

        <text x={482} y={line(0)} fill={C.muted}>{"CREATE TABLE product ("}</text>
        {rows.map((r, i) => (
          <text key={r.zod} x={482} y={line(i + 1)}>
            {"  " + r.zod.split(":")[0] + " "}
            <tspan fill={C.accent} fontWeight={700}>{r.type}</tspan>
            <tspan fill={C.muted}>{r.rest}</tspan>
            {i < rows.length - 1 ? "," : ""}
          </text>
        ))}
        <text x={482} y={line(rows.length + 1)} fill={C.muted}>{")"}</text>
      </g>
      {rows.map((r, i) => (
        <path
          key={r.zod}
          d={`M432 ${line(i + 1) - 4} H458`}
          stroke={C.accent}
          strokeWidth={1.4}
          markerEnd="url(#fb-arrow-accent)"
        />
      ))}
      <text x={445} y={bodyTop - 4} textAnchor="middle" fontSize={10} fill={C.muted}>
        infer
      </text>
    </Frame>
  );
}

type CodeSegment = readonly [text: string, tone?: "accent" | "muted"];

function CodeLine({ x, y, segments }: { x: number; y: number; segments: readonly CodeSegment[] }) {
  return (
    <text x={x} y={y} fontSize={11.5} fill={C.fg} fontFamily="var(--font-mono), monospace">
      {segments.map(([text, tone]) => (
        <tspan key={text} fill={tone === undefined ? C.fg : C[tone]}>
          {text}
        </tspan>
      ))}
    </text>
  );
}

/** sql-tag: one template, compiled for each database, and what it brings. */
export function SqlTagOverview() {
  const code: readonly { indent: number; segments: readonly CodeSegment[] }[] = [
    { indent: 0, segments: [["sql"], ["<User>", "accent"], ["`"]] },
    { indent: 1, segments: [["SELECT id, name"]] },
    { indent: 1, segments: [["FROM "], ['${sql.identifier("users")}', "accent"]] },
    { indent: 1, segments: [["${sql.where([", "accent"]] },
    { indent: 2, segments: [["sql`country = "], ["${country}", "accent"], ["`,"]] },
    { indent: 2, segments: [["age !== undefined && sql`age >= ${age}`,", "muted"]] },
    { indent: 1, segments: [["])}", "accent"]] },
    { indent: 0, segments: [["`"]] },
  ];
  const outputs = [
    { dialect: "postgres", table: '"users"', placeholder: "$1" },
    { dialect: "mysql", table: "`users`", placeholder: "?" },
    { dialect: "sqlserver", table: "[users]", placeholder: "@p1" },
  ];
  const advantages = [
    ["Injection safe", "values stay out", "of the SQL"],
    ["Composable", "absent filters", "disappear"],
    ["8 databases", "same query,", "same helpers"],
    ["Typed rows", "the row type follows", "the query"],
    ["~2.3 kB", "no dependency,", "no build step"],
  ] as const;
  return (
    <Frame
      viewBox="0 0 800 368"
      label="One sql template, with a quoted table name, a country filter and an absent age filter, is compiled for Postgres, MySQL and SQL Server. Each one gets its own quotes and placeholders, the absent filter disappears, and the value BE is sent separately. Advantages: injection safe, composable, 8 databases, typed rows, about 2.3 kB without dependency."
      caption="Here country is “BE” and age is undefined: its filter is not in the SQL."
    >
      <text x={20} y={24} fontSize={11} fill={C.muted} letterSpacing={1}>YOU WRITE</text>
      <rect x={20} y={36} width={344} height={208} rx={4} fill={C.card} stroke={C.border} />
      {code.map(({ indent, segments }, i) => (
        <CodeLine key={i} x={36 + indent * 14} y={62 + i * 23} segments={segments} />
      ))}

      <Arrow d="M364 140 H420" accent label="compile()" lx={392} ly={130} />

      <text x={424} y={24} fontSize={11} fill={C.accent} letterSpacing={1}>THE DATABASE RECEIVES</text>
      {outputs.map(({ dialect, table, placeholder }, i) => (
        <g key={dialect}>
          <rect x={424} y={36 + i * 54} width={356} height={46} rx={4} fill={C.card} stroke={C.border} />
          <text x={436} y={53 + i * 54} fontSize={10.5} fill={C.muted}>{dialect}</text>
          <text x={436} y={71 + i * 54} fontSize={10.5} fill={C.fg} fontFamily="var(--font-mono), monospace">
            {"SELECT id, name FROM "}
            <tspan fill={C.accent}>{table}</tspan>
            {" WHERE (country = "}
            <tspan fill={C.accent}>{placeholder}</tspan>
            {")"}
          </text>
        </g>
      ))}
      <rect x={424} y={198} width={356} height={46} rx={4} fill={C.card} stroke={C.accent} strokeWidth={1.6} />
      <text x={436} y={215} fontSize={10.5} fill={C.muted}>values, sent separately</text>
      <text x={436} y={233} fontSize={10.5} fill={C.fg} fontFamily="var(--font-mono), monospace">{'["BE"]'}</text>

      {advantages.map(([title, ...sub], i) => (
        <Node key={title} x={20 + i * 154} y={272} w={144} h={76} title={title} sub={sub} accent />
      ))}
    </Frame>
  );
}
