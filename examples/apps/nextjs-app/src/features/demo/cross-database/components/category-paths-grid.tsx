"use client";

import type { ColDef } from "ag-grid-community";
import type { FC } from "react";

import { ReportAgGrid } from "@/components/grid/ag-grid/report-ag-grid";
import type { CategoryPathRow } from "@/features/demo/cross-database/server/demo-cross-database.repo";

const colDefs: ColDef<CategoryPathRow>[] = [
  { field: "id", width: 100 },
  { field: "name" },
  { field: "depth", width: 100 },
  { field: "path", flex: 1, minWidth: 300 },
  { field: "brandCount", headerName: "Brands (postgres)", width: 160 },
];

export const CategoryPathsGrid: FC<{ rows: CategoryPathRow[] }> = ({
  rows,
}) => (
  <ReportAgGrid<CategoryPathRow>
    className="h-[600px]"
    columnDefs={colDefs}
    rowData={rows}
    getRowId={(params) => String(params.data.id)}
    autoSizeStrategy={undefined}
  />
);
