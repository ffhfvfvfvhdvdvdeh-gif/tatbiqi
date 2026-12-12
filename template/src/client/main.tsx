import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
// Optional shop fonts (settings → «الألوان والخط»). Only the chosen one is downloaded by the browser.
import '@fontsource/cairo/400.css';
import '@fontsource/cairo/700.css';
import '@fontsource/tajawal/400.css';
import '@fontsource/tajawal/700.css';
import '@fontsource/almarai/400.css';
import '@fontsource/almarai/700.css';
import './styles.css';
import { AppProvider } from './state';
import { App } from './App';
import { startTelegram } from './lib/telegram';
import { registerServiceWorker } from './lib/install';
import { capturePromoFromUrl } from './lib/promoCode';

startTelegram('#ffffff');
registerServiceWorker();
capturePromoFromUrl();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AppProvider>
        <App />
      </AppProvider>
    </BrowserRouter>
  </StrictMode>,
);
