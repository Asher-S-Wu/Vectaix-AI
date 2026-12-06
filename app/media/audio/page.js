"use client";
import AudioWorkspace from "@/app/components/media/AudioWorkspace";
import { useMediaAccess } from "@/app/components/media/MediaShell";

export default function AudioPage() {
  const { capabilities } = useMediaAccess();
  return <AudioWorkspace availability={capabilities} />;
}
