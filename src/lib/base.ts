/**
 * The app is built with `base: "/desk/"` so it can be mounted under the shell.
 * Every app-owned URL goes through here; `import.meta.env.BASE_URL` is "/" under
 * vitest, so tests see the same paths they always did.
 */
const BASE = import.meta.env.BASE_URL;

export function baseUrl(path: string): string {
  return `${BASE}${path.replace(/^\/+/, "")}`;
}
