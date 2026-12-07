import { afterEach, describe, expect, it } from "vitest";
import { networks } from "@dusk-network/networks";
import { basePath } from "#lib/navigation/addBasePath.js";

import { setNodeNetwork } from "#lib/stores/nodeNetwork.js";
import routesStopped from "#lib/test-helpers/routesStopped.js";

import { load } from "../+page.js";

/** Where the page sends to: the redirect it throws. */
function sentTo() {
  try {
    load(/** @type {any} */ ({}));
  } catch (redirect) {
    return /** @type {{ location: string, status: number }} */ (redirect);
  }

  return null;
}

describe("Migrate", () => {
  const base = basePath();

  afterEach(() => {
    setNodeNetwork(null);
  });

  it("opens the Bridge on the first migration into Dusk that's running, BNB Smart Chain's on mainnet", () => {
    setNodeNetwork(networks.mainnet);

    // Within the app, as deployed under its base path.
    expect(sentTo()).toMatchObject({
      location: `${base}/dashboard/bridge?route=bsc-to-dusk`,
      status: 307,
    });

    // Testnet's, from its BSC test chain.
    setNodeNetwork(networks.testnet);

    expect(sentTo()?.location).toBe(
      `${base}/dashboard/bridge?route=bsc-to-dusk`,
    );
  });

  it("opens the Bridge with no route where no migration is running, or there is none", () => {
    setNodeNetwork(routesStopped(networks.testnet));

    expect(sentTo()?.location).toBe(`${base}/dashboard/bridge`);

    setNodeNetwork(networks.devnet);

    expect(sentTo()?.location).toBe(`${base}/dashboard/bridge`);
  });
});
