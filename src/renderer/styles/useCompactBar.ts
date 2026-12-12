import { useLayoutEffect, useRef, useState } from 'react';
import { lengthToken } from '../tokens';

/** At the narrowest split widths controls move into a native popover. Keep
 * one instance of each control, with one tab stop and one accessible name. */
export function useCompactBar() {
  const ref = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const limit = lengthToken('size', 'compact-bar');
    const measure = () => setCompact(bar.offsetWidth < limit);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  return { ref, compact };
}
