import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ["pdfjs-dist"],
  outputFileTracingIncludes: {
    "/api/v2/stocks": ["./.agents/skills/radar-opportunity-evidence/**/*.md"],
    "/api/v2": ["./.agents/skills/radar-opportunity-evidence/**/*.md"],
  },
};

export default nextConfig;
