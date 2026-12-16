import PocketBase from 'pocketbase';

// Same origin as the page: PocketBase serves the app in production and Vite proxies /api in dev.
export const pb = new PocketBase(typeof window === 'undefined' ? 'http://localhost' : window.location.origin);
pb.autoCancellation(false);
