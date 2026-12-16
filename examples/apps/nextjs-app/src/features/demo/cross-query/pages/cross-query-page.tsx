import { ProductsGrid } from "@/features/demo/cross-query/components/products-grid";
import { SpansPanel } from "@/features/demo/cross-query/components/spans-panel";
import { demoCrossQueryRepo } from "@/server/config/cross-query.config";

/** Server rendered: postgres tables materialized in DuckDB, then queried together */
export const CrossQueryPage = async () => {
  const result = await demoCrossQueryRepo.products();
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h1 className="text-xl font-semibold">Cross query</h1>
        <p className="text-sm text-muted-foreground">
          Postgres <code>product</code>, <code>brand</code>,{" "}
          <code>category</code> and <code>product_category</code> tables
          materialized in DuckDB and combined with a single query.
        </p>
      </div>
      {result.error === undefined ? (
        <>
          <ProductsGrid rows={result.data ?? []} />
          <SpansPanel meta={result.meta} />
        </>
      ) : (
        <p className="text-destructive">{result.error.message}</p>
      )}
    </div>
  );
};
