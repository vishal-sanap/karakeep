"use client";
import { useState } from "react";

/** A site's favicon, hidden when it fails to load (no broken-image box). */
export function Favicon({ src, className = "h-3.5 w-3.5 rounded-sm" }: { src: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={14} height={14} className={className} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}
