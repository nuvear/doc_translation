import { useEffect, useRef, useCallback } from "react";
import type { JobStreamEvent } from "../../../shared/transcreationTypes";

export function useJobStream(
  jobId: string | null,
  onEvent: (event: JobStreamEvent) => void,
) {
  const esRef = useRef<EventSource | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const connect = useCallback(() => {
    if (!jobId) return;
    if (esRef.current) {
      esRef.current.close();
    }
    const url = `/api/sse/transcreation?jobId=${encodeURIComponent(jobId)}`;
    const es = new EventSource(url);
    esRef.current = es;

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.type === "connected") return;
        onEventRef.current(data as JobStreamEvent);
      } catch { /* ignore parse errors */ }
    };

    es.onerror = () => {
      es.close();
      esRef.current = null;
      // Reconnect after 2s
      setTimeout(() => connect(), 2000);
    };
  }, [jobId]);

  useEffect(() => {
    connect();
    return () => {
      esRef.current?.close();
      esRef.current = null;
    };
  }, [connect]);
}
