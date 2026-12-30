import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import MobileBeaconView from './components/MobileBeaconView.tsx';
import DevicePairView from './components/DevicePairView.tsx';
import PublicShareView from './components/PublicShareView.tsx';
import './index.css';

// Detect Google Maps Platform authentication or tile quota limits and notify App shell
(window as unknown as Record<string, unknown>).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const origError = console.error;
console.error = (...args: unknown[]) => {
  origError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

// Register PWA service worker for offline app-shell caching
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore registration issues in restricted preview frames
    });
  });
}

// Fast-path mobile GPS beacon / QR pairing / public live share mode
const params = new URLSearchParams(window.location.search);
const beaconId = params.get('beacon');
const beaconKey = params.get('key');
const pairCode = params.get('pair');
const shareToken = params.get('share');

createRoot(document.getElementById('root')!).render(
  shareToken ? (
    <PublicShareView shareToken={shareToken} />
  ) : pairCode ? (
    <DevicePairView pairCode={pairCode} />
  ) : beaconId && beaconKey ? (
    <MobileBeaconView beaconId={beaconId} writeKey={beaconKey} />
  ) : (
    <App />
  ),
);
