import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@livedeck/shared", "@livedeck/ui"],
};

export default nextConfig;
