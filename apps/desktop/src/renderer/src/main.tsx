import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

function AppPlaceholder() {
  return (
    <main>
      <h1>OIDC Playground</h1>
      <p>Desktop shell ready.</p>
    </main>
  );
}

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <AppPlaceholder />
    </StrictMode>,
  );
}
