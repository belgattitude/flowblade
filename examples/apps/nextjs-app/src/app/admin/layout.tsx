import type { Metadata } from "next";
import type { PropsWithChildren } from "react";

import { DashboardLayout } from "@/components/layout/dashboard-layout";

export const metadata: Metadata = {
  title: "Admin",
};

// Nested in the root layout (app/layout.tsx), which renders <html> and <body>
export default function AdminRouteLayout({ children }: PropsWithChildren) {
  return <DashboardLayout>{children}</DashboardLayout>;
}
