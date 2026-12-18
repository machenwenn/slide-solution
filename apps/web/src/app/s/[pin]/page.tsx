import { notFound } from "next/navigation";

import { FloatingLocaleSwitcher } from "@/components/floating-locale-switcher";

import { findSessionPageView } from "@/server/active-session";

import ProjectorClient from "./projector-client";

// Server wrapper: an unknown PIN is a real 404 on GET (not a 200 shell
// hanging on "connecting"); an ended session stays viewable (thank-you
// screen) only within ENDED_SESSION_GRACE_MS, then 404s too. The client
// component then connects over the socket as before.
export const dynamic = "force-dynamic";

export default async function ProjectorPage({
  params,
}: {
  params: Promise<{ pin: string }>;
}) {
  const { pin } = await params;
  const session = await findSessionPageView(pin);
  if (!session) notFound();
  return (
    <>
      <FloatingLocaleSwitcher />
      <ProjectorClient pin={pin} />
    </>
  );
}
