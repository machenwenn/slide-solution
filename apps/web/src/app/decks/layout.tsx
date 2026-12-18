import type { ReactNode } from "react";

import { UserHeader } from "@/components/user-header";

// All /decks pages are authenticated user pages: they get the shared header
// (language picker, user name, sign out).
export default function DecksLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <UserHeader />
      {children}
    </>
  );
}
