import { useEffect, useRef, useState } from 'react';
import './ShoppingGlobe.css';

/**
 * Globe geometry adapted from Beautiful UI's MIT-licensed blank.tsx globe icon.
 * Activity behavior follows the bundled Thinking Orbs guidance: explicit label,
 * separate inline/large sizes, monochrome, reduced motion and visibility pause.
 * This component describes sample-link preparation, never a live web search.
 */
export function ShoppingGlobe({ size = 'inline', label = 'Preparing sample shopping links' }: { size?: 'inline' | 'large'; label?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    let intersecting = true;
    const update = () => setPaused(document.hidden || !intersecting);
    const observer = new IntersectionObserver(([entry]) => { intersecting = entry.isIntersecting; update(); });
    if (ref.current) observer.observe(ref.current);
    document.addEventListener('visibilitychange', update);
    update();
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);
  return <svg ref={ref} className={`shopping-globe shopping-globe-${size}`} data-paused={paused} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size === 'large' ? '.8' : '1.25'} role="img" aria-label={label}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    {size === 'large' && <><ellipse cx="12" cy="8" rx="8" ry="2.5" /><ellipse cx="12" cy="16" rx="8" ry="2.5" /></>}
    <ellipse className="shopping-globe-meridian" cx="12" cy="12" rx="6" ry="9" />
  </svg>;
}
