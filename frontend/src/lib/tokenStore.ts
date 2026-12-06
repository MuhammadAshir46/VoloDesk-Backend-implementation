import type { TokenPair } from '@/types/api';

const ACCESS_TOKEN_KEY = 'volodesk.access';
const REFRESH_TOKEN_KEY = 'volodesk.refresh';

export interface SetTokensOptions {
  remember?: boolean;
}

function safeGetItem(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage: Storage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage quota or private browsing restriction — ignore cleanly
  }
}

function safeRemoveItem(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Ignore cleanly
  }
}

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    safeGetItem(window.localStorage, ACCESS_TOKEN_KEY) ??
    safeGetItem(window.sessionStorage, ACCESS_TOKEN_KEY)
  );
}

export function getRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    safeGetItem(window.localStorage, REFRESH_TOKEN_KEY) ??
    safeGetItem(window.sessionStorage, REFRESH_TOKEN_KEY)
  );
}

export function isRememberedSession(): boolean {
  if (typeof window === 'undefined') return true;
  if (
    safeGetItem(window.sessionStorage, REFRESH_TOKEN_KEY) ||
    safeGetItem(window.sessionStorage, ACCESS_TOKEN_KEY)
  ) {
    return false;
  }
  return true;
}

export function setTokens(
  tokens: Pick<TokenPair, 'accessToken' | 'refreshToken'>,
  options?: SetTokensOptions,
): void {
  if (typeof window === 'undefined') return;

  const remember = options?.remember ?? isRememberedSession();
  const target = remember ? window.localStorage : window.sessionStorage;
  const other = remember ? window.sessionStorage : window.localStorage;

  safeRemoveItem(other, ACCESS_TOKEN_KEY);
  safeRemoveItem(other, REFRESH_TOKEN_KEY);

  safeSetItem(target, ACCESS_TOKEN_KEY, tokens.accessToken);
  safeSetItem(target, REFRESH_TOKEN_KEY, tokens.refreshToken);
}

export function clearTokens(): void {
  if (typeof window === 'undefined') return;
  safeRemoveItem(window.localStorage, ACCESS_TOKEN_KEY);
  safeRemoveItem(window.localStorage, REFRESH_TOKEN_KEY);
  safeRemoveItem(window.sessionStorage, ACCESS_TOKEN_KEY);
  safeRemoveItem(window.sessionStorage, REFRESH_TOKEN_KEY);
}
