import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserSignIn } from './components/BrowserSignIn';
import './styles.css';

function SignInPage() {
  const [request, setRequest] = useState(window.location.href);
  useEffect(() => {
    const changed = () => setRequest(window.location.href);
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  return <BrowserSignIn key={request}/>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><SignInPage/></StrictMode>);
