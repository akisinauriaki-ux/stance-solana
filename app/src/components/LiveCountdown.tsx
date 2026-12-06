import { useEffect, useState } from "react";

interface LiveCountdownProps {
  targetUnixSec: number;
  expiredLabel?: string;
  className?: string;
}

export function LiveCountdown({
  targetUnixSec,
  expiredLabel = "LOCKED",
  className = "",
}: LiveCountdownProps) {
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const remain = Math.max(0, targetUnixSec - nowSec);
  if (remain === 0) return <span className={className}>{expiredLabel}</span>;

  const h = Math.floor(remain / 3600);
  const m = Math.floor((remain % 3600) / 60);
  const s = remain % 60;
  const formatted = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return <span className={`font-mono tabular-nums ${className}`}>{formatted}</span>;
}
