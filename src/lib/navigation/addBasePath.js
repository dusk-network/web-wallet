import { resolve } from "$app/paths";

/** The app's configured base path, without a trailing slash. */
export const basePath = () => resolve("/").replace(/\/$/, "");

/**
 * Strips the leading slash from an app-relative href so SvelteKit 3's
 * `resolve(pathname)` preserves route-level type checking.
 *
 * @template {`/${string}`} T
 * @param {T} href
 * @returns {T extends `/${infer Rest}` ? Rest : never}
 */
export const routePath = (href) => /** @type {any} */ (href.slice(1));

/**
 * @template {string | URL} T
 * @param {T} path
 */
const addBasePath = (path) =>
  path instanceof URL
    ? path
    : path.startsWith("/")
      ? `${basePath()}${path}`
      : path;

export default addBasePath;
