import type { Metadata } from "next";
import type { ReactNode } from "react";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { TRPCProvider } from "@/lib/trpc";

import { LocaleProvider } from "@slide-solution/ui";

import { APP_NAME } from "@slide-solution/shared";
import "./globals.css";

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
} as const;

export const metadata: Metadata = {
  title: APP_NAME,
  description:
    "Live presentation and interaction platform, self-hosted to run inside mainland China.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <TRPCProvider>
          <LocaleProvider>
            <div className="fixed right-3 top-3 z-10">
              <LocaleSwitcher />
            </div>
            {children}
          </LocaleProvider>
        </TRPCProvider>
      </body>
    </html>
  );
}
