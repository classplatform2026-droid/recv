import { useCallback, useEffect, useState } from 'react';
import { DashboardPage } from './components/DashboardPage';
import { PairPage } from './components/PairPage';

interface RouteState {
  pathname: string;
  sessionId: string | null;
  token: string | null;
}

function parseRoute(): RouteState {
  const url = new URL(window.location.href);
  return {
    pathname: url.pathname,
    sessionId: url.searchParams.get('s'),
    token: url.searchParams.get('t'),
  };
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(() => parseRoute());

  useEffect(() => {
    const handlePopState = () => {
      setRoute(parseRoute());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    window.history.pushState({}, '', nextPath);
    setRoute(parseRoute());
  }, []);

  const isPairRoute = route.pathname.startsWith('/pair');

  if (isPairRoute) {
    return (
      <PairPage
        sessionId={route.sessionId}
        token={route.token}
        onBackToDashboard={() => navigate('/')}
        onSubmitManualPair={(sessionId, token) =>
          navigate(`/pair?s=${encodeURIComponent(sessionId)}&t=${encodeURIComponent(token)}`)
        }
      />
    );
  }

  return <DashboardPage onNavigatePair={() => navigate('/pair')} />;
}
