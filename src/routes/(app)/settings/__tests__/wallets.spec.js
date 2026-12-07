import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { get } from "svelte/store";

import * as navigation from "#lib/navigation/index.js";
import { settingsStore, walletStore } from "#lib/stores/index.js";
import { stubWalletNetwork } from "#lib/test-helpers/index.js";
import vault from "#lib/vault/index.js";
import fixtures from "#lib/vault/__tests__/fixtures/login-v1.json";
import {
  addWallet,
  switchToWallet,
  unlockWallets,
} from "#lib/wallets/index.js";

import Settings from "../+page.svelte";

// Each wallet's profiles their own accounts, as on the network.
vi.mock("#lib/mocks/ProtocolDriver.js", async (importOriginal) => ({
  .../** @type {object} */ (await importOriginal()),
  generateProfile: (await import("#lib/test-helpers/distinctProfile.js"))
    .default,
}));

const EVENT = `${CONFIG.LOCAL_STORAGE_APP_KEY}-wallet-event`;
const V1 = `${CONFIG.LOCAL_STORAGE_APP_KEY}-login`;
const PASSWORD = "password123";

// Public BIP39 test phrases, never a real wallet's.
const A =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const B =
  "scheme spot photo card baby mountain device kick cradle pact join borrow";

describe("Settings, with more than one wallet", () => {
  const logoutSpy = vi
    .spyOn(navigation, "logout")
    .mockImplementation(async () => walletStore.reset());

  stubWalletNetwork();

  afterEach(async () => {
    cleanup();
    walletStore.reset();
    settingsStore.reset();
    await vault.clear();
    localStorage.clear();
    logoutSpy.mockClear();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it("locks every wallet in every tab, and says Reset takes them all", async () => {
    await vault.setUp(A, PASSWORD);
    await unlockWallets(PASSWORD);
    await addWallet(B, PASSWORD);

    const { getByRole } = render(Settings);

    expect(
      getByRole("button", { name: "Reset all wallets" }),
    ).toBeInTheDocument();

    await fireEvent.click(getByRole("button", { name: "Lock" }));

    expect(logoutSpy).toHaveBeenCalledWith(false);
    expect(get(walletStore).wallets).toEqual([]);
    expect(JSON.parse(localStorage.getItem(EVENT) ?? "{}").type).toBe("lock");
  });

  it("speaks of every wallet the vault holds, those another password opens too", async () => {
    // A wallet under one password; the phrase of earlier versions, under
    // another, moves in as this tab unlocks with that one.
    await vault.setUp(A, "an older password");
    localStorage.setItem(V1, fixtures.current.stored);
    await unlockWallets(fixtures.current.password);

    expect(get(walletStore).wallets).toHaveLength(1);
    expect(vault.list()).toHaveLength(2);

    const { getByRole } = render(Settings);

    await vi.waitFor(() =>
      expect(
        getByRole("button", { name: "Reset all wallets" }),
      ).toBeInTheDocument(),
    );
  });

  it("shows the block the open wallet was made at, each its own", async () => {
    settingsStore.update((s) => ({ ...s, walletCreationBlockHeight: 99n }));
    await vault.setUp(A, PASSWORD);
    await unlockWallets(PASSWORD);

    const [first] = vault.list() ?? [];

    await addWallet(B, PASSWORD, { height: 42n, syncFrom: 42n });

    const { getByRole, queryByDisplayValue } = render(Settings);

    await fireEvent.click(getByRole("button", { name: "Advanced" }));

    expect(queryByDisplayValue("42")).toBeInTheDocument();

    // The first wallet set up with a password isn't the one of before:
    // nothing kept of the block it was made at.
    await switchToWallet(first.id);
    cleanup();

    const again = render(Settings);

    await fireEvent.click(again.getByRole("button", { name: "Advanced" }));

    expect(again.queryByDisplayValue("42")).toBeNull();
    expect(again.queryByDisplayValue("99")).toBeNull();
  });
});
