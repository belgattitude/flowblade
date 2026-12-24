/**
 * es-check configuration, as read from `.escheckrc` (es-check doesn't ship types).
 *
 * @see https://github.com/yowainwright/es-check#configuration
 */
export type EscheckConfig = {
  ecmaVersion?: string;
  files: string | string[];
  not?: string[];
  module?: boolean;
  allowHashBang?: boolean;
  checkFeatures?: boolean;
  checkBrowser?: boolean;
  browserslistQuery?: string;
  browserslistPath?: string;
  browserslistEnv?: string;
  ignore?: string;
  allowList?: string;
  looseGlobMatching?: boolean;
};

/**
 * es-check base for the publishable packages: the esm files in `dist` use es2024
 * syntax only.
 */
export const escheckDefaultConfig: EscheckConfig = {
  ecmaVersion: "es2024",
  module: true,
  files: ["./dist/**/*.{js,mjs}"],
  not: ["./dist/**/*.map.js"],
  allowHashBang: false,
};
