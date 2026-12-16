import type { PropsWithChildren } from "react";

import { SystemInfoLayout } from "@/features/system/pages/system-info-layout.tsx";

export default function SystemInfoRouteLayout({ children }: PropsWithChildren) {
  return (
    <div className="flex min-h-full flex-1 flex-col gap-4">
      <SystemInfoLayout>{children}</SystemInfoLayout>
    </div>
  );
}
