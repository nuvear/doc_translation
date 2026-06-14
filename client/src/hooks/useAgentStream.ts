import { useEffect, useRef, useCallback, useState } from "react";
import type { StreamEvent } from "../../../shared/agentTypes";

export interface UseAgentStreamOptions {
  onEvent?: (event: StreamEvent) => void;
  maxEvents?: number;
}

export function useAgentStream({ onEvent, maxEvents = 500 }: UseAgentStreamOptions = {}) {
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const esRef = useRef<EventSource | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const connect = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
    }

    const es = new EventSource("/api/sse/stream");
    esRef.current = es;

    es.onopen = () => setConnected(true);

    es.onmessage = (e) => {
      try {
        const event: StreamEvent = JSON.parse(e.data);
        if (event.eventType === "Connected") return;

        setEvents((prev) => {
          const next = [...prev, event];
          return next.length > maxEvents ? next.slice(next.length - maxEvents) : next;
        });

        onEventRef.current?.(event);
      } catch {
        // ignore parse errors
      }
    };

    es.onerror = () => {
      setConnected(false);
      es.close();
      // Reconnect after 2s
      setTimeout(connect, 2000);
    };
  }, [maxEvents]);

  useEffect(() => {
    connect();
    return () => {
      esRef.current?.close();
    };
  }, [connect]);

  const clearEvents = useCallback(() => setEvents([]), []);

  return { events, connected, clearEvents };
}
