"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelSmsBroadcast } from "@/actions/sms";

export default function CancelSmsBroadcastButton({ broadcastId }: { broadcastId: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function cancel() {
    if (!window.confirm("Cancel queued recipients? Any provider request already in progress will finish.")) return;
    setError(null);
    startTransition(async () => {
      const result = await cancelSmsBroadcast(broadcastId);
      if ("error" in result) {
        setError(result.error ?? "Could not cancel this broadcast.");
        return;
      }
      router.refresh();
    });
  }

  return (
    <div>
      <button className="btn" type="button" disabled={pending} onClick={cancel}>
        {pending ? "Cancelling..." : "Cancel remaining recipients"}
      </button>
      {error && <p role="alert" className="bad">{error}</p>}
    </div>
  );
}
