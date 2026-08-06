export type Theme = 'system' | 'light' | 'dark';

export const SYSTEM_QUERY = '(prefers-color-scheme: dark)';

export function resolveTheme(pref: Theme, prefersDark: boolean): 'light' | 'dark' {
  if (pref === 'system') return prefersDark ? 'dark' : 'light';
  return pref;
}

export function applyTheme(resolved: 'light' | 'dark'): void {
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  document.documentElement.style.colorScheme = resolved;
}

export function subscribeToSystemChanges(pref: Theme, onChange: () => void): () => void {
  if (pref !== 'system') return () => {};
  const mql = window.matchMedia(SYSTEM_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
