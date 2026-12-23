import { useEffect, useState } from 'react';

/**
 * Increments whenever the active color scheme may have changed — either via
 * `<meta name="color-scheme">` mutations or OS `prefers-color-scheme` changes.
 */
export function useThemeVersion(): number {
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => setVersion((n) => n + 1);
    const obs = new MutationObserver(bump);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) obs.observe(meta, { attributes: true, attributeFilter: ['content'] });

    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener('change', bump);

    return () => {
      obs.disconnect();
      mq?.removeEventListener('change', bump);
    };
  }, []);

  return version;
}
