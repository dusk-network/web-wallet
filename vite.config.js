import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import { coverageConfigDefaults } from "vitest/config";
import { default as basicSsl } from "@vitejs/plugin-basic-ssl";
import { execSync } from "child_process";
import { defineConfig, loadEnv } from "vite";
import { readFileSync } from "fs";
import { resolve } from "path";

import { cspDirectives } from "./scripts/csp.js";

const supportedBrowsers = ["chrome129", "edge129", "firefox130", "safari18"];

/**
 * SvelteKit's configuration for a Vite mode: its static fallback, hash-based
 * Content-Security-Policy (built from the mode's `.env` files and any
 * environment overrides), base path, and commit version.
 *
 * @param {string} [mode]
 * @returns {Parameters<typeof sveltekit>[0]}
 */
export function kitConfig(mode = "production") {
  const env = loadEnv(mode, process.cwd());
  const fallBackBase = env.VITE_BASE_PATH ? `${env.VITE_BASE_PATH}/` : "";

  return {
    adapter: adapter({ fallback: `${fallBackBase}index.html` }),
    // Kit 3 dropped the built-in $lib alias; keep it so existing imports work.
    alias: { $lib: "src/lib" },

    // Only the wallet's own scripts, its inline ones by their hashes, which
    // every page carries in its policy, and what it reads from
    // (scripts/csp.js): Cloudflare sends it as a header too
    // (deploy/stage.js).
    csp: { directives: cspDirectives(env), mode: "hash" },

    paths: {
      base: /** @type {"" | `/${string}` | undefined} */ (env.VITE_BASE_PATH),
      relative: false,
    },

    preprocess: vitePreprocess(),

    // Registered only by whoever asks to be told when a transfer arrives.
    serviceWorker: { register: false },

    // The commit built, not the time of the build: the same source builds the
    // same files. The footer shows it, and the build manifest records it.
    version: { name: execSync("git rev-parse HEAD").toString().trim() },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  // What the wallet keeps in the browser is keyed by the package's name, and
  // its version shows in the footer, both from package.json: npm only gives
  // them to Vite when npm runs it.
  const { name: APP_NAME, version: APP_VERSION } = JSON.parse(
    readFileSync(resolve("package.json"), "utf8"),
  );

  const commonPlugins = [sveltekit(kitConfig(mode))];

  // needed to use %sveltekit.env.PUBLIC_APP_VERSION% in app.html
  process.env.PUBLIC_APP_VERSION = APP_VERSION;

  return {
    build: {
      target: supportedBrowsers,
    },
    define: {
      CONFIG: { LOCAL_STORAGE_APP_KEY: APP_NAME },
      "import.meta.env.APP_VERSION": JSON.stringify(APP_VERSION),
      "process.env": {
        MODE_MAINTENANCE: env.VITE_MODE_MAINTENANCE,
        VITE_FEATURE_ALLOCATE: env.VITE_FEATURE_ALLOCATE,
        VITE_FEATURE_BRIDGE: env.VITE_FEATURE_BRIDGE,
        VITE_FEATURE_MIGRATE: env.VITE_FEATURE_MIGRATE,
        VITE_FEATURE_STAKE: env.VITE_FEATURE_STAKE,
        VITE_FEATURE_TRANSACTION_HISTORY: env.VITE_FEATURE_TRANSACTION_HISTORY,
        VITE_FEATURE_TRANSFER: env.VITE_FEATURE_TRANSFER,
        VITE_GAS_LIMIT_UPPER: env.VITE_GAS_LIMIT_UPPER,
        VITE_GAS_PRICE_DEFAULT: env.VITE_GAS_PRICE_DEFAULT,
        VITE_GAS_PRICE_LOWER: env.VITE_GAS_PRICE_LOWER,
        VITE_GAS_PRICE_UPPER: env.VITE_GAS_PRICE_UPPER,
        VITE_NODE_URL: env.VITE_NODE_URL,
        VITE_REOWN_PROJECT_ID: env.VITE_REOWN_PROJECT_ID,
        VITE_SYNC_INTERVAL: env.VITE_SYNC_INTERVAL,
      },
    },
    plugins:
      mode === "development" ? [basicSsl(), ...commonPlugins] : commonPlugins,
    resolve: {
      // Vitest runs in Node, but these are DOM tests (jsdom). Prefer browser
      // export conditions so Svelte resolves to the client runtime.
      conditions: mode === "test" ? ["browser"] : undefined,
    },
    server: {
      proxy: {
        "/on": { target: "ws://localhost:8080/", ws: true },
        "/rusk": {
          rewrite: (path) => path.replace(/^\/rusk/, ""),
          target: "http://localhost:8080/",
        },
        "/static/drivers": { target: "http://localhost:8080/" },
      },
    },
    test: {
      alias: [
        // Aliases to mock private w3sper's modules
        {
          find: /.+\/protocol-driver\/mod\.js$/,
          replacement: resolve("./src/lib/mocks/ProtocolDriver.js"),
        },
        {
          find: /.*\/components\/transactions\.js$/,
          replacement: resolve("./src/lib/mocks/Transactions.js"),
        },
      ],
      coverage: {
        all: true,
        exclude: [
          "src/routes/components-showcase/**",
          "src/lib/vendor/**",
          ...coverageConfigDefaults.exclude,
        ],
        include: ["src/**/*.{js,ts,svelte}"],
        provider: "v8",
      },
      env: {
        APP_VERSION: "0.1.5",
        VITE_FEATURE_ALLOCATE: "true",
        VITE_FEATURE_BRIDGE: "true",
        VITE_FEATURE_MIGRATE: "true",
        VITE_FEATURE_STAKE: "true",
        VITE_FEATURE_TRANSACTION_HISTORY: "true",
        VITE_FEATURE_TRANSFER: "true",
        VITE_GAS_LIMIT_UPPER: "1000000000",
        VITE_GAS_PRICE_DEFAULT: "1",
        VITE_GAS_PRICE_LOWER: "1",
        VITE_NODE_URL: "",
        VITE_SYNC_INTERVAL: "300000",
      },
      environment: "jsdom",
      // The scripts' own and the Worker's, not those in the scripts' folders,
      // which aren't run in CI.
      include: [
        "src/**/*.{test,spec}.{js,ts}",
        "scripts/*.spec.js",
        "deploy/*.spec.js",
      ],
      server: {
        deps: {
          // we inline w3sper and duskit to be able to use aliases
          inline: ["@dusk/w3sper", /@duskit\/.*/],
        },
      },
      setupFiles: ["./vite-setup.js"],
    },
  };
});
