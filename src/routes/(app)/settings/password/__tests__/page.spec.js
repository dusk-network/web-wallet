import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/svelte";

import * as navigation from "#lib/navigation/index.js";
import { walletStore } from "#lib/stores/index.js";
import { stubWalletNetwork } from "#lib/test-helpers/index.js";
import vault from "#lib/vault/index.js";
import { addWallet, unlockWallets } from "#lib/wallets/index.js";

import ChangePassword from "../+page.svelte";

// Each wallet's profiles their own accounts, as on the network.
vi.mock("#lib/mocks/ProtocolDriver.js", async (importOriginal) => ({
  .../** @type {object} */ (await importOriginal()),
  generateProfile: (await import("#lib/test-helpers/distinctProfile.js"))
    .default,
}));

const PASSWORD = "password123";

// Public BIP39 test phrases, never a real wallet's.
const A =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const B =
  "scheme spot photo card baby mountain device kick cradle pact join borrow";

describe("Change password", () => {
  const gotoSpy = vi.spyOn(navigation, "goto").mockResolvedValue(undefined);

  stubWalletNetwork();

  beforeEach(async () => {
    localStorage.clear();
    await vault.setUp(A, PASSWORD);
    await unlockWallets(PASSWORD);
    await addWallet(B, PASSWORD);
  });

  afterEach(async () => {
    cleanup();
    walletStore.reset();
    await vault.clear();
    localStorage.clear();
    gotoSpy.mockClear();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it("refuses the password it has as the new one, and changes nothing", async () => {
    const { getByLabelText, getByRole } = render(ChangePassword);

    await fireEvent.input(getByLabelText("Current password"), {
      target: { value: PASSWORD },
    });
    await fireEvent.input(getByLabelText("New password"), {
      target: { value: PASSWORD },
    });
    await fireEvent.input(getByLabelText("Confirm password"), {
      target: { value: PASSWORD },
    });
    await fireEvent.click(getByRole("button", { name: "Change password" }));

    expect(getByLabelText("New password")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(gotoSpy).not.toHaveBeenCalled();
  });

  it("seals every wallet again with the new password, once the fields are right and the current one is", async () => {
    const { getByLabelText, getByRole } = render(ChangePassword);
    const [current, next, again] = [
      "Current password",
      "New password",
      "Confirm password",
    ].map((label) => getByLabelText(label));
    const change = () =>
      fireEvent.click(getByRole("button", { name: "Change password" }));

    await change();
    expect(current).toHaveAttribute("aria-invalid", "true");

    await fireEvent.input(current, { target: { value: "password12" } });
    await fireEvent.input(next, { target: { value: "short" } });
    await change();
    // At least 8 characters.
    expect(next).toHaveAttribute("aria-invalid", "true");
    expect(next).toHaveAccessibleDescription(/(?<![\d.,])8(?!\d|[.,]\d)/);

    await fireEvent.input(next, { target: { value: "a new password" } });
    await fireEvent.input(again, { target: { value: "another one" } });
    await change();
    expect(again).toHaveAttribute("aria-invalid", "true");

    await fireEvent.input(again, { target: { value: "a new password" } });
    await change();
    await vi.waitFor(() =>
      expect(current).toHaveAttribute("aria-invalid", "true"),
    );

    await fireEvent.input(current, { target: { value: PASSWORD } });
    await change();
    await vi.waitFor(() => expect(gotoSpy).toHaveBeenCalledWith("/settings"));

    expect((await vault.unlock("a new password")).wallets).toHaveLength(2);
    await expect(vault.unlock(PASSWORD)).rejects.toThrow("Wrong password");
  });
});
