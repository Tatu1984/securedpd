import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // React Bits components are vendored animation snippets (copied from reactbits.dev); the React Compiler purity
  // rules flag their ref-in-render patterns, which are intentional there.
  {
    files: ["src/components/reactbits/**"],
    rules: { "react-hooks/refs": "off", "react-hooks/set-state-in-effect": "off", "react-hooks/purity": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
