/* Geometry of the illustration, in units of the viewBox. */
const loaderX = 300;
const loaderWidth = 170;
const tableX = 574;
const slotY = [226, 256, 286];
const rowHeight = 25;

const chunks = [
  [
    { id: 1, name: "Ada" },
    { id: 2, name: "Grace" },
    { id: 3, name: "Alan" },
  ],
  [
    { id: 4, name: "Barbara" },
    { id: 5, name: "Edsger" },
    { id: 6, name: "Margaret" },
  ],
];

/* Moments of the animation, in % of a cycle (see `.fb-load` in global.css). */
const chunkStart = [20, 50];
const rowEvery = 5;
const travel = 4;

const sources = [
  {
    title: "Flowblade query",
    code: "ds.stream(query)",
    y: 168,
    className: "fb-load-source-query",
  },
  {
    title: "Async iterator",
    code: "async function*",
    y: 252,
    className: "fb-load-source-iterator",
  },
];

const steps = [
  {
    title: "Create the table",
    body: "The columns and their types come from the Zod schema.",
    className: "fb-load-step-create",
  },
  {
    title: "Stream the rows",
    body: "They are read one chunk at a time, and converted.",
    className: "fb-load-step-stream",
  },
  {
    title: "Append by chunk",
    body: "Up to 2048 rows are written at once, until the source ends.",
    className: "fb-load-step-append",
  },
];

/** Delay of an animation starting at `percent` of the cycle. */
const startAt = (percent: number) => ({
  animationDelay: `calc(var(--fb-load-cycle) * ${percent / 100})`,
});

/**
 * How `DuckTableLoader.load()` works: the schema creates the table, the rows of
 * a query or of an async iterator are streamed, then appended chunk by chunk.
 * Animated in CSS only. Without animation (reduced motion), it shows the end of
 * the load.
 */
export function LoadFlow() {
  return (
    <figure className="fb-load not-prose my-6">
      <div className="fb-plate">
        <span className="fb-tick-bl" />
        <span className="fb-tick-br" />
        <div className="fb-plate-bar flex min-h-10 items-center justify-between gap-3 px-4 py-1.5">
          <code className="font-mono text-xs text-fd-muted-foreground">
            loader.load(&#123; table, schema, rows &#125;)
          </code>
          <label className="fb-load-toggle">
            <input type="checkbox" className="sr-only" />
            <span className="fb-load-toggle-pause">Pause</span>
            <span className="fb-load-toggle-play">Play</span>
            <span className="sr-only"> the animation</span>
          </label>
        </div>
        <div className="overflow-x-auto p-3">
          <svg
            viewBox="0 0 780 372"
            fill="none"
            role="img"
            aria-label="A Zod schema creates the columns of a DuckDB table. The rows of a Flowblade query or of an async iterator are streamed into DuckTableLoader, which converts them and appends them to the table chunk by chunk."
            className="mx-auto h-auto w-full min-w-[640px] max-w-[820px]"
          >
            {/* schema */}
            <rect className="fb-load-card" x={loaderX - 20} y="14" width="210" height="104" rx="6" />
            <text className="fb-load-title" x={loaderX - 4} y="37">Zod schema</text>
            <text className="fb-load-code" x={loaderX - 4} y="60">z.object(&#123;</text>
            <text className="fb-load-code" x={loaderX + 12} y="79">id: <tspan className="fb-load-type">z.int32()</tspan>,</text>
            <text className="fb-load-code" x={loaderX + 12} y="98">name: <tspan className="fb-load-type">z.string()</tspan> &#125;)</text>

            {/* schema -> table, schema -> loader */}
            <path className="fb-load-line" d="M490 66H669V122" />
            <path className="fb-load-pulse" d="M490 66H669V122" pathLength={100} />
            <path className="fb-load-head" d="M664 118L669 125L674 118" />
            <text className="fb-load-note" x="502" y="56">creates the columns</text>
            <path className="fb-load-line" d="M385 118V160" />
            <path className="fb-load-head" d="M380 156L385 163L390 156" />
            <text className="fb-load-note" x="396" y="144">converts the values</text>

            {/* sources, one or the other */}
            {sources.map(({ title, code, y, className }) => (
              <g key={title} className={className}>
                <path className="fb-load-line" d={`M190 ${y + 32}H${loaderX - 2}`} />
                <path
                  className="fb-load-head"
                  d={`M${loaderX - 9} ${y + 27}L${loaderX - 2} ${y + 32}L${loaderX - 9} ${y + 37}`}
                />
                <g className="fb-load-travelers">
                  {chunks.map((_, chunk) =>
                    slotY.map((_slot, i) => (
                      <g
                        key={`${chunk}-${i}`}
                        className="fb-load-traveler"
                        style={startAt(chunkStart[chunk]! + i * rowEvery)}
                      >
                        <rect x="152" y={y + 24} width="36" height="16" rx="3" />
                        <path d={`M163 ${y + 24}v16`} />
                      </g>
                    ))
                  )}
                </g>
                <rect className="fb-load-card fb-load-source" x="14" y={y} width="176" height="64" rx="6" />
                <text className="fb-load-title" x="30" y={y + 27}>{title}</text>
                <text className="fb-load-code" x="30" y={y + 47}>{code}</text>
              </g>
            ))}
            <text className="fb-load-note" x="102" y="246" textAnchor="middle">or</text>

            {/* table */}
            <rect className="fb-load-card" x={tableX} y="128" width="192" height="230" rx="6" />
            <text className="fb-load-title" x={tableX + 14} y="151">DuckDB table</text>
            <text className="fb-load-code" x={tableX + 178} y="151" textAnchor="end">user</text>
            <g className="fb-load-columns">
              <path className="fb-load-rule" d={`M${tableX} 163h192M${tableX} 199h192M${tableX + 78} 163v195`} />
              <text className="fb-load-column" x={tableX + 14} y="179">id</text>
              <text className="fb-load-sql" x={tableX + 14} y="192">INTEGER</text>
              <text className="fb-load-column" x={tableX + 92} y="179">name</text>
              <text className="fb-load-sql" x={tableX + 92} y="192">VARCHAR</text>
            </g>
            {chunks.map((rows, chunk) => (
              <g key={rows[0]!.id} className={`fb-load-stored-${chunk + 1}`}>
                {rows.map(({ id, name }, i) => {
                  const y = 217 + (chunk * 3 + i) * rowHeight;
                  return (
                    <g key={id}>
                      <text className="fb-load-code" x={tableX + 14} y={y}>{id}</text>
                      <text className="fb-load-code" x={tableX + 92} y={y}>{name}</text>
                    </g>
                  );
                })}
              </g>
            ))}

            {/* loader and its chunk */}
            <path className="fb-load-line" d={`M${loaderX + loaderWidth} 268H${tableX - 2}`} />
            <path
              className="fb-load-head"
              d={`M${tableX - 9} 263L${tableX - 2} 268L${tableX - 9} 273`}
            />
            <rect className="fb-load-card fb-load-loader" x={loaderX} y="164" width={loaderWidth} height="156" rx="6" />
            <text className="fb-load-title" x={loaderX + 14} y="187">DuckTableLoader</text>
            <text className="fb-load-note" x={loaderX + 14} y="207">chunk of rows</text>
            {slotY.map((y) => (
              <rect key={y} className="fb-load-slot" x={loaderX + 14} y={y - 10} width={loaderWidth - 28} height="24" rx="3" />
            ))}
            {chunks.map((rows, chunk) => (
              <g
                key={rows[0]!.id}
                className="fb-load-chunk"
                style={startAt(chunkStart[chunk]!)}
              >
                {rows.map(({ id, name }, i) => (
                  <g
                    key={id}
                    className="fb-load-row"
                    style={startAt(chunkStart[chunk]! + i * rowEvery + travel)}
                  >
                    <rect x={loaderX + 14} y={slotY[i]! - 10} width={loaderWidth - 28} height="24" rx="3" />
                    <text className="fb-load-code" x={loaderX + 26} y={slotY[i]! + 6}>{id}</text>
                    <text className="fb-load-code" x={loaderX + 54} y={slotY[i]! + 6}>{name}</text>
                  </g>
                ))}
              </g>
            ))}

            {/* result */}
            <g className="fb-load-result">
              <text className="fb-load-code" x={loaderX + loaderWidth / 2} y="346" textAnchor="middle">
                &#123; <tspan className="fb-load-type">totalRows</tspan>: 6, <tspan className="fb-load-type">timeMs</tspan>: 2 &#125;
              </text>
            </g>
          </svg>
        </div>
        <ol className="grid border-t border-fd-border sm:grid-cols-3">
          {steps.map(({ title, body, className }, i) => (
            <li key={title} className={`fb-load-step ${className}`}>
              <p className="text-sm font-medium text-fd-foreground">
                <span className="mr-2 font-mono text-fd-primary">{i + 1}</span>
                {title}
              </p>
              <p className="mt-1 text-[13px] leading-relaxed text-fd-muted-foreground">{body}</p>
            </li>
          ))}
        </ol>
      </div>
    </figure>
  );
}
