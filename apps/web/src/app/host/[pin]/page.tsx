import { notFound } from "next/navigation";

import { findActiveSessionByPin } from "@/server/active-session";

import HostClient from "./host-client";

// Server wrapper: an unknown, malformed or ended PIN must be a real 404 on
// GET (not a 200 shell hanging on "connecting"); the client component then
// connects over the socket as before.
export const dynamic = "force-dynamic";

export default async function HostPage({
  params,
}: {
  params: Promise<{ pin: string }>;
}) {
  const { pin } = await params;
  const session = await findActiveSessionByPin(pin);
  if (!session) notFound();
  return <HostClient pin={pin} />;
}
