import { useCallback, useEffect, useState } from 'react';
import { pageHref, parseHash, type Route } from '../utils/navigation';

const HOME = pageHref('overview');

function current(): Route {
  const route = parseHash(window.location.hash);
  if (route) return route;
  window.history.replaceState(null, '', HOME); // empty or unknown address
  return parseHash(HOME) as Route;
}

/** The page shown is always the one in the address bar, so F5, Back and bookmarks work. */
export function useRoute(): { route: Route; navigate: (href: string, replace?: boolean) => void } {
  const [route, setRoute] = useState<Route>(current);

  useEffect(() => {
    const update = () => setRoute(current());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  const navigate = useCallback((href: string, replace = false) => {
    if (replace) window.history.replaceState(null, '', href);
    else if (window.location.hash !== href) window.history.pushState(null, '', href);
    setRoute(current());
  }, []);

  return { route, navigate };
}
