import { useEffect, useState, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { loadSession, type RestoredSession } from "../../booth/persist";

/**
 * Loads a saved booth session (after a page refresh) before showing the booth,
 * so the booth starts with your photos, stickers and text already in place.
 */
export default function RestoreSession({
  storageKey,
  children,
}: {
  storageKey: string;
  children: (restored: RestoredSession | null) => ReactNode;
}) {
  const [state, setState] = useState<{ key: string; restored: RestoredSession | null } | null>(null);

  useEffect(() => {
    let alive = true;
    loadSession(storageKey).then((restored) => alive && setState({ key: storageKey, restored }));
    return () => {
      alive = false;
    };
  }, [storageKey]);

  if (!state || state.key !== storageKey) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center text-red-600" aria-label="Loading">
        <LoaderCircle className="animate-spin" size={26} />
      </div>
    );
  }
  return <>{children(state.restored)}</>;
}
