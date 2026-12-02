import { useCallback, useEffect, useRef, useState } from "react";

export interface SingleFlight<A extends unknown[], R> {
  /** Runs `fn` unless a previous call is pending, in which case it resolves to undefined. */
  run: (...args: A) => Promise<R | undefined>;
  isPending: () => boolean;
}

/**
 * Guards an async function so only one call is in flight. The flag is a plain
 * variable, so two calls in the same tick are caught. A rejection resets the guard
 * and reaches the caller of `run` unchanged.
 */
export function createSingleFlight<A extends unknown[], R>(
  fn: (...args: A) => Promise<R> | R,
  onChange?: (pending: boolean) => void,
): SingleFlight<A, R> {
  let pending = false;
  const run = async (...args: A): Promise<R | undefined> => {
    if (pending) return undefined;
    pending = true;
    onChange?.(true);
    try {
      return await fn(...args);
    } finally {
      pending = false;
      onChange?.(false);
    }
  };
  return { run, isPending: () => pending };
}

/**
 * Wraps an async click handler so double clicks start one request. `pending`
 * is for disabling the button while the call runs. Always use this for handlers
 * that start a side effect.
 */
export function useSingleFlight<A extends unknown[], R>(
  fn: (...args: A) => Promise<R> | R,
) {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  const [pending, setPending] = useState(false);
  const flight = useRef<SingleFlight<A, R> | null>(null);
  useEffect(() => {
    flight.current ??= createSingleFlight(
      (...args: A) => latest.current(...args),
      setPending,
    );
  }, []);
  const run = useCallback((...args: A) => flight.current!.run(...args), []);
  return { run, pending };
}
