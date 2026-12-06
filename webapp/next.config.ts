import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A second local dev server (tests on another port) needs its own build folder: Next refuses two
  // dev servers on one. Unset everywhere else.
  ...(process.env.GF_DIST_DIR ? { distDir: process.env.GF_DIST_DIR } : {}),
  // The share page and the build routes read data/ at request time; /assemble only reads it at
  // build time, so tracing was never needed before.
  outputFileTracingIncludes: {
    "/b/[shareId]": ["./data/*.json", "./data/parts.csv"],
    "/api/**": ["./data/connectors.json", "./data/parts.csv"],
  },
};

export default nextConfig;
