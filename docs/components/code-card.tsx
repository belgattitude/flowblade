import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock";

/** A code sample framed as a drafting plate, with a title bar. */
export function CodeCard({
  title,
  hint,
  code,
  lang = "ts",
}: {
  title: string;
  hint?: string;
  code: string;
  lang?: string;
}) {
  return (
    <div className="fb-plate overflow-hidden">
      <span className="fb-tick-bl" />
      <span className="fb-tick-br" />
      <div className="fb-plate-bar flex items-center justify-between gap-4 px-4 py-2 font-mono text-xs text-fd-muted-foreground">
        <span className="text-fd-foreground">{title}</span>
        {hint ? <span className="hidden truncate sm:inline">{hint}</span> : null}
      </div>
      <div className="[&_figure]:my-0 [&_figure]:rounded-none [&_figure]:border-0 [&_figure]:bg-transparent">
        <DynamicCodeBlock lang={lang} code={code} />
      </div>
    </div>
  );
}
