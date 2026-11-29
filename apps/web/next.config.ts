import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@slide-solution/shared", "@slide-solution/ui"],
};

export default nextConfig;
