import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    ".next-dev/**",
    ".next-employee-visual/**",
    ".next-verify-*/**",
    ".next-handshake-verify-*/**",
    "uploads/**",
    ".venv-image-gpu/**"
  ])
]);
