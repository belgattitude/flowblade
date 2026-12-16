"use client";

import type { ColDef } from "ag-grid-community";
import type { FC } from "react";

import { ReportAgGrid } from "@/components/grid/ag-grid/report-ag-grid";
import type { ProductRow } from "@/features/demo/cross-query/server/demo-cross-query.repo";

const colDefs: ColDef<ProductRow>[] = [
  { field: "id", width: 90 },
  { field: "code", width: 120 },
  { field: "name", flex: 1, minWidth: 200 },
  { field: "brand", width: 200 },
  { field: "category", width: 160 },
  {
    field: "categoryPath",
    headerName: "Category path",
    flex: 1,
    minWidth: 260,
  },
];

export const ProductsGrid: FC<{ rows: ProductRow[] }> = ({ rows }) => (
  <ReportAgGrid<ProductRow>
    className="h-[600px]"
    columnDefs={colDefs}
    rowData={rows}
    getRowId={(params) =>
      `${params.data.id}:${params.data.categoryId ?? "none"}`
    }
    autoSizeStrategy={undefined}
  />
);
