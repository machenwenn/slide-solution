import { FloatingLocaleSwitcher } from "@/components/floating-locale-switcher";

import PlayClient from "./play-client";

// Server wrapper, force-dynamic: the page reads ?pin= via useSearchParams,
// so it must be rendered per request with the real query string — a static
// prerender ships a shell whose text does not match the first client render
// (hydration failure, seen on Firefox).
export const dynamic = "force-dynamic";

export default function PlayPage() {
  return (
    <>
      <FloatingLocaleSwitcher />
      <PlayClient />
    </>
  );
}
