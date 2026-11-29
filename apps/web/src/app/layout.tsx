import type { Metadata } from "next";
import type { ReactNode } from "react";
import { TRPCProvider } from "@/lib/trpc";
import "./globals.css";

export const metadata: Metadata = {
  title: "Livedeck",
  description:
    "Live presentation and interaction platform, self-hosted to run inside mainland China.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <TRPCProvider>{children}</TRPCProvider>
      </body>
    </html>
  );
}
