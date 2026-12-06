import { useCallback, useEffect, useRef, useState } from "react";

export interface SleepTimerState {
  minutes: number | null;
  secondsLeft: number | null;
  start: (minutes: number | null) => void;
}

/**
 * Countdown state for the player sleep timer. `onExpire` is kept in a ref so the
 * interval is created once per activation instead of on every parent render.
 */
export function useSleepTimer(onExpire: () => void): SleepTimerState {
  const [minutes, setMinutes] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  const active = secondsLeft !== null;

  useEffect(() => {
    if (!active) return;
    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev === null || prev <= 1) {
          onExpireRef.current();
          setMinutes(null);
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [active]);

  const start = useCallback((nextMinutes: number | null) => {
    if (nextMinutes === null || nextMinutes <= 0) {
      setMinutes(null);
      setSecondsLeft(null);
    } else {
      setMinutes(nextMinutes);
      setSecondsLeft(nextMinutes * 60);
    }
  }, []);

  return { minutes, secondsLeft, start };
}
