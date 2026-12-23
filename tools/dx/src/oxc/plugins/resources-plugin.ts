import { requireClose } from "./require-close.ts";

/** Loaded by `oxlintDefaultConfig`, as `resources/*`. */
const resourcesPlugin = {
  meta: { name: "resources" },
  rules: { "require-close": requireClose },
};

// oxlint reads the default export
export default resourcesPlugin;
