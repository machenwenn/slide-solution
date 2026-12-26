import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  productionBrowserSourceMaps: process.env.BUNDLE_SOURCE_MAPS === "1",
  transpilePackages: ["@slide-solution/shared", "@slide-solution/ui"],
  redirects() {
    // /decks was renamed /presentations (cosmetic route change, same ids).
    return Promise.resolve([
      { source: "/decks", destination: "/presentations", permanent: true },
      { source: "/decks/:path*", destination: "/presentations/:path*", permanent: true },
    ]);
  },
};

export default nextConfig;
