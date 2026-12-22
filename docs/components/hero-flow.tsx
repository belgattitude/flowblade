const sources = [
  { name: "Kysely", x: 60 },
  { name: "Knex", x: 180 },
  { name: "DuckDB", x: 300 },
  { name: "Databricks", x: 420 },
];

const streamPath = (x: number) => `M${x} 50C${x} 130 240 100 240 186`;

/**
 * Hero illustration: the queries of every driver flow into Flowblade, the same
 * result shape comes out. Animated in CSS only (see `.fb-flow` in global.css),
 * static when the user prefers reduced motion.
 */
export function HeroFlow() {
  return (
    <div className="fb-flow mx-auto w-full max-w-lg">
      <svg
        viewBox="0 0 480 296"
        fill="none"
        className="block w-full"
        role="img"
        aria-label="Kysely, Knex, DuckDB and Databricks SQL queries flowing into Flowblade, which returns the same result for all of them"
      >
        {sources.map(({ name, x }, i) => (
          <g key={name}>
            <path className="fb-flow-line" d={streamPath(x)} />
            <path
              className="fb-flow-pulse"
              d={streamPath(x)}
              pathLength={100}
              style={{ animationDelay: `${i * -0.95}s` }}
            />
            <rect className="fb-flow-chip" x={x - 52} y="14" width="104" height="36" rx="18" />
            <text className="fb-flow-label" x={x} y="37" textAnchor="middle">
              {name}
            </text>
          </g>
        ))}
        <path className="fb-flow-line" d="M240 226V296" />
        <path className="fb-flow-pulse fb-flow-out" d="M240 226V296" pathLength={100} />
        <circle className="fb-flow-ring" cx="240" cy="206" r="36" />
        <circle className="fb-flow-ring fb-flow-ring-late" cx="240" cy="206" r="36" />
        {/* the mark, turned so that its sources face the drivers */}
        <g transform="translate(240 206) rotate(90) scale(2.35) translate(-16 -16)">
          <circle cx="16" cy="16" r="15.5" className="fb-flow-disc" />
          <g className="fb-flow-mark">
            <path
              d="M9.2 8.5C16 8.5 14.5 16 22.5 16M6.6 16H22.5M9.2 23.5C16 23.5 14.5 16 22.5 16"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            <circle cx="9.2" cy="8.5" r="1.9" />
            <circle cx="6.6" cy="16" r="1.9" />
            <circle cx="9.2" cy="23.5" r="1.9" />
            <circle cx="22.5" cy="16" r="3.8" />
          </g>
        </g>
      </svg>
      <div className="fb-plate fb-flow-result text-left" aria-hidden="true">
        <span className="fb-tick-bl" />
        <span className="fb-tick-br" />
        <div className="fb-plate-bar px-4 py-2 font-mono text-xs text-fd-muted-foreground">
          <span className="text-fd-foreground">result</span>
        </div>
        <div className="fb-code grid px-4 py-3">
          <div className="fb-flow-ok">
            <p><span className="k">data</span>: [&#123; id: 1, name: <span className="s">&quot;Ada&quot;</span> &#125;]</p>
            <p><span className="k">error</span>: <span className="c">undefined</span></p>
            <p><span className="k">meta</span>: <span className="c">sql, params, 12ms</span></p>
          </div>
          <div className="fb-flow-ko">
            <p><span className="k">data</span>: <span className="c">undefined</span></p>
            <p><span className="k">error</span>: &#123; code: <span className="e">&quot;QUERY_FAILED&quot;</span> &#125;</p>
            <p><span className="k">meta</span>: <span className="c">sql, params, 8ms</span></p>
          </div>
        </div>
      </div>
    </div>
  );
}
