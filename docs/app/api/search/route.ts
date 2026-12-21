import { createFromSource } from "fumadocs-core/search/server";

import { source } from "@/lib/source";

// Statically cached: the search runs in the browser (static export)
export const revalidate = false;
export const { staticGET: GET } = createFromSource(source, {
  language: "english",
});
