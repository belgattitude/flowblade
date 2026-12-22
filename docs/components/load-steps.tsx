"use client";

import { useState, type CSSProperties, type ReactNode } from "react";

/** Second at which an element appears, see `.fb-steps-in` in global.css. */
const at = (seconds: number) => ({ "--at": `${seconds}s` }) as CSSProperties;

const K = ({ children }: { children: ReactNode }) => <span className="k">{children}</span>;
const S = ({ children }: { children: ReactNode }) => <span className="s">{children}</span>;
const C = ({ children }: { children: ReactNode }) => <span className="c">{children}</span>;

function Step({
  n,
  title,
  start,
  code,
  children,
}: {
  n: number;
  title: string;
  start: number;
  code: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="fb-steps-step" style={at(start)}>
      <p className="mb-3 flex items-center gap-2.5 text-sm font-medium text-fd-foreground">
        <span className="fb-steps-number">{n}</span>
        {title}
      </p>
      <div className="grid gap-x-6 gap-y-3 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <pre className="fb-code fb-steps-code">{code}</pre>
        <div className="min-w-0 text-[13px] leading-relaxed text-fd-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

const columns = [
  { name: "id", query: "number", sql: "INTEGER" },
  { name: "name", query: "string", sql: "VARCHAR" },
];

const rows = ["Ada", "Grace", "Alan"];

/**
 * The three steps of a load, from a Kysely query to a DuckDB table: the code on
 * one side, what it gives on the other. It plays once, then stays readable.
 * Without animation when the user prefers reduced motion.
 */
export function LoadSteps() {
  const [run, setRun] = useState(0);
  return (
    <figure className="not-prose my-6">
      <div className="fb-plate">
        <span className="fb-tick-bl" />
        <span className="fb-tick-br" />
        <div className="fb-plate-bar flex min-h-10 items-center justify-between gap-3 px-4 py-1.5">
          <span className="font-mono text-xs text-fd-foreground">From a Kysely query to a DuckDB table</span>
          <button type="button" className="fb-steps-replay" onClick={() => setRun(run + 1)}>
            Replay
          </button>
        </div>
        {/* a new key restarts the animations */}
        <ol key={run} className="fb-steps">
          <Step
            n={1}
            title="Stream a query"
            start={0}
            code={
              <>
                <K>const</K> query = ds.queryBuilder{"\n"}
                {"  "}.selectFrom(<S>&quot;user&quot;</S>){"\n"}
                {"  "}.select([<S>&quot;id&quot;</S>, <S>&quot;name&quot;</S>]);{"\n\n"}
                <K>const</K> users = ds.stream(query);
              </>
            }
          >
            <p className="fb-steps-in" style={at(0.6)}>
              Kysely knows the type of each row:
            </p>
            <pre className="fb-code fb-steps-in mt-1" style={at(1)}>
              &#123; id: <K>number</K>; name: <K>string</K> &#125;
            </pre>
          </Step>

          <Step
            n={2}
            title="Describe the table with Zod"
            start={2}
            code={
              <>
                <K>const</K> userSchema = z.object(&#123;{"\n"}
                {"  "}id: z.int32(),{"\n"}
                {"  "}name: z.string(),{"\n"}
                &#125;);
              </>
            }
          >
            <p className="fb-steps-in" style={at(2.6)}>
              One schema, used twice:
            </p>
            <table className="mt-1.5 w-full text-left">
              <thead>
                <tr className="fb-steps-in" style={at(2.6)}>
                  <th scope="col">Column</th>
                  <th scope="col">Checks the query</th>
                  <th scope="col">Creates</th>
                </tr>
              </thead>
              <tbody className="fb-code">
                {columns.map(({ name, query, sql }, i) => (
                  <tr key={name}>
                    <td className="fb-steps-in" style={at(3 + i * 0.4)}>{name}</td>
                    <td className="fb-steps-in" style={at(3.2 + i * 0.4)}>
                      {query} <span className="fb-steps-ok">✓</span>
                    </td>
                    <td className="fb-steps-in" style={at(4.2 + i * 0.4)}><K>{sql}</K></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Step>

          <Step
            n={3}
            title="Load it"
            start={5.4}
            code={
              <>
                <K>await</K> loader.load(&#123;{"\n"}
                {"  "}table: <K>new</K> Table(&#123; name: <S>&quot;user&quot;</S> &#125;),{"\n"}
                {"  "}schema: userSchema, <C>// creates the table</C>{"\n"}
                {"  "}rows: users, <C>// type-checked</C>{"\n"}
                &#125;);
              </>
            }
          >
            <p className="fb-steps-in" style={at(6)}>
              The rows are appended to the DuckDB table, in chunks of up to 2048:
            </p>
            <div className="mt-2 overflow-hidden">
              <table className="fb-steps-table w-full text-left">
                <thead className="fb-code">
                  <tr className="fb-steps-in" style={at(6)}>
                    {columns.map(({ name, sql }) => (
                      <th key={name} scope="col">
                        {name} <span className="k">{sql}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="fb-code">
                  {rows.map((name, i) => (
                    <tr key={name} className="fb-steps-in fb-steps-row" style={at(6.6 + i * 0.35)}>
                      <td>{i + 1}</td>
                      <td>{name}</td>
                    </tr>
                  ))}
                  <tr className="fb-steps-in fb-steps-row" style={at(6.6 + rows.length * 0.35)}>
                    <td>…</td>
                    <td>…</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Step>
        </ol>
        <div className="border-t border-fd-border px-4 py-3 text-[13px] leading-relaxed text-fd-muted-foreground">
          <p>
            <span className="fb-steps-ko">✗</span> If the query and the schema don&apos;t match, the code doesn&apos;t
            compile. With a nullable <code className="font-mono text-fd-foreground">name</code>:
          </p>
          <pre className="fb-code mt-1 whitespace-pre-wrap">
            <span className="e">Type &apos;string | null&apos; is not assignable to type &apos;string&apos;.</span>
          </pre>
        </div>
      </div>
    </figure>
  );
}
