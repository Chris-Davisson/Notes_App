import { useLayoutEffect, useRef, useState } from 'react';
import { lengthToken } from '../tokens';

/** At the narrowest split widths controls move into a native popover. Keep
 * one instance of each control, with one tab stop and one accessible name. */
export function useCompactBar(minEm = 0) {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const limit = lengthToken('size', 'compact-bar');
    const measure = () => {
      const fontSize = minEm ? parseFloat(getComputedStyle(bar).fontSize) : 0;
      setCompact(bar.offsetWidth < limit);
      setNarrow(bar.offsetWidth < minEm * fontSize);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [minEm]);
  return { ref, compact, narrow };
}
