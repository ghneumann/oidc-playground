import type { OidcApi } from './index.js';

declare global {
  interface Window {
    readonly oidcApi: OidcApi;
  }
}
