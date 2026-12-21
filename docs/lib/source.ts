import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

import { docsRoute } from "./shared";

const docs = defineDocs({
  dir: "content/docs",
});

export const source = loader(docs.toFumadocsSource(), {
  baseUrl: docsRoute,
});
