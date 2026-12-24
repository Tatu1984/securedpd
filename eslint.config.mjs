import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // React Bits components are vendored animation snippets (copied from reactbits.dev); the React Compiler purity
  // rules flag their ref-in-render patterns, which are intentional there, and they render plain <img> on purpose.
  {
    files: ["src/components/reactbits/**"],
    rules: { "react-hooks/refs": "off", "react-hooks/set-state-in-effect": "off", "react-hooks/purity": "off", "@next/next/no-img-element": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".next-*/**",
    // Runtime data, local tooling and unversioned working files, not source.
    ".edge-hls/**",
    ".gate-ai/**",
    ".venv*/**",
    "deliverables/**",
  ]),
]);

export default eslintConfig;
