import {
  at,
  joinAt,
  joinedAt,
  results,
  returnAt,
  sources,
  streamAt,
  type Source,
} from "./story";

const K = ({ children }: { children: string }) => <span className="k">{children}</span>;

function SourcePanel({ source, index }: { source: Source; index: number }) {
  const { database, sql, columns, rows, ref, hue } = source;
  return (
    <section className={`fb-cq-panel ${hue}`} aria-label={`${database}, ${ref}`}>
      <div className="fb-cq-source">
        <p className="fb-cq-panel-title">
          <span className="fb-cq-dot" />
          {database}
        </p>
        <pre className="fb-code fb-cq-sql fb-cq-in" style={at(0.4 + index * 0.35)}>
          {sql.join("\n")}
        </pre>
      </div>
      <div className="fb-cq-drop" style={at(returnAt + 1 + index * 0.25)}>
        <table className="fb-code fb-cq-in" style={at(streamAt + 0.1 + index * 0.12)}>
          <caption>
            <span className="fb-cq-strong">{ref}</span> temp table
          </caption>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.cells.join()} className="fb-cq-in fb-cq-row" style={at(row.at - 0.3)}>
                {row.cells.map((cell, i) => (
                  <td key={columns[i]} className="fb-cq-match" style={at(joinedAt(row.user))}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The queries, the rows and the join of the overview. */
export function Technical() {
  return (
    <div className="fb-cq-technical">
      <div className="fb-cq-sources">
        {sources.map((source, i) => (
          <SourcePanel key={source.ref} source={source} index={i} />
        ))}
      </div>
      <div className="fb-cq-duckdb">
        <section className="fb-cq-panel fb-cq-accent" aria-label="DuckDB query">
          <p className="fb-cq-panel-title">
            <span className="fb-cq-dot" />
            DuckDB
          </p>
          <pre className="fb-code fb-cq-sql fb-cq-in" style={at(joinAt + 0.1)}>
            <K>SELECT</K> u.name, <K>sum</K>(s.total)::<K>INTEGER</K> <K>AS</K> total{"\n"}
            <K>FROM</K> <span className="fb-cq-postgres fb-cq-ref">{"${ref.users}"}</span> u{"\n"}
            <K>JOIN</K> <span className="fb-cq-mssql fb-cq-ref">{"${ref.customers}"}</span> c <K>ON</K> c.user_id = u.id{"\n"}
            <K>JOIN</K> <span className="fb-cq-databricks fb-cq-ref">{"${ref.stats}"}</span> s <K>ON</K> s.customer_id = c.id{"\n"}
            <K>GROUP BY</K> u.name <K>ORDER BY</K> total <K>DESC</K>
          </pre>
        </section>
        <section className="fb-cq-panel fb-cq-accent" aria-label="Result">
          <p className="fb-cq-panel-title">
            <span className="fb-cq-dot" />
            Your app
          </p>
          <div className="fb-code fb-cq-sql">
            <p>
              <K>data</K>: [
            </p>
            {results.map(({ user, total, at: joined }) => (
              <p key={user} className="fb-cq-in pl-4" style={at(Math.max(joined + 0.9, returnAt + 0.2))}>
                &#123; name: <span className="s">&quot;{user}&quot;</span>, total: {total} &#125;,
              </p>
            ))}
            <p>],</p>
            <p className="fb-cq-in" style={at(returnAt + 0.6)}>
              <K>error</K>: <span className="c">undefined</span>,
            </p>
            <p className="fb-cq-in" style={at(returnAt + 0.8)}>
              <K>meta</K>: <span className="c">one span per step</span>
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
