import { useState, type ReactNode } from "react";

/** Zalo avatar that falls back (usually to initials) when the link is missing or no longer loads. */
export function AvatarImage({ src, fallback }: { src: string | null | undefined; fallback: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <>{fallback}</>;
  return <img src={src} alt="" className="h-full w-full object-cover" onError={() => setFailed(src)} />;
}
