import { redirect } from "#lib/navigation/index.js";

/** @type {import('./$types').PageLoad} */
export function load() {
  redirect(301, "/setup");
}
