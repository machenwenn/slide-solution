import { notFound } from "next/navigation";

import { findActiveSessionByPin } from "@/server/active-session";

import ProjectorClient from "./projector-client";

// Server wrapper: an unknown, malformed or ended PIN must be a real 404 on
// GET (not a 200 shell hanging on "connecting"); the client component then
// connects over the socket as before.
export const dynamic = "force-dynamic";

export default async function ProjectorPage({
  params,
}: {
  params: Promise<{ pin: string }>;
}) {
  const { pin } = await params;
  const session = await findActiveSessionByPin(pin);
  if (!session) notFound();
  return <ProjectorClient pin={pin} />;
}
