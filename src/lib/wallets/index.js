/**
 * The wallets on this device, as one password unlocks them all: unlocking,
 * switching between them without the password, adding one, removing one,
 * naming one or its profiles, a new password for all of them, and a lock,
 * each told to the other tabs, which follow.
 */

import { derived, get } from "svelte/store";

import { currentActivity } from "#lib/activity/index.js";
import { forgetWalletBridgeRecords } from "#lib/bridge/bridgeRecordKeys.js";
import { forgetWalletRouteTransfers } from "#lib/bridge/migrationActivity.js";
import PasskeyGoneError from "#lib/errors/passkey-gone-error.js";
import { forgetPlace, keptProfile, logout } from "#lib/navigation/index.js";
import {
  askPasskey,
  createPasskey,
  signalPasskeyGone,
} from "#lib/security/passkey.js";
import { settingsStore, walletStore } from "#lib/stores/index.js";
import vault, {
  NOT_HERE,
  ONLY_WALLET,
  isMovedFromV1,
  normalizedPhrase,
} from "#lib/vault/index.js";
import getSeedFromMnemonic from "#lib/wallet/getSeedFromMnemonic.js";
import profileGeneratorFrom from "#lib/wallet/profileGeneratorFrom.js";
import { walletCacheFor } from "#lib/wallet-cache/index.js";

import { keepIncarnation, startIncarnation } from "./dataNames";
import {
  NAME_LIMIT,
  forgetDirectoryWallet,
  normalizeWalletName,
  noteActiveWallet,
  profileNameAt,
  readDirectory,
  setLegacyWallet,
  setProfileName,
  setWalletHeight,
  setWalletName,
  typedWalletName,
  walletDirectory,
  walletLabel,
} from "./directory";
import { profilesOf } from "./profiles";
import { onOtherTabs, tellOtherTabs } from "./tabs";
import { forgetWalletData } from "./walletData";

export {
  NAME_LIMIT,
  normalizeWalletName,
  profileNameAt,
  typedWalletName,
  walletDirectory,
  walletLabel,
};
export { default as walletAccountNames, profilesHere } from "./accountNames";

/**
 * The names the open wallet's profiles were given here, by profile: "" for
 * one without.
 *
 * @type {import("svelte/store").Readable<string[]>}
 */
export const openProfileNames = derived(
  [walletStore, walletDirectory],
  ([{ walletKey }, directory]) =>
    directory.wallets[walletKey]?.profileNames ?? [],
);

/**
 * The open wallet's name, as the switcher shows it, when there's more than
 * one wallet here: what says which wallet a profile or a review is of. ""
 * with one.
 *
 * @type {import("svelte/store").Readable<string>}
 */
export const openWalletName = derived(
  [walletStore, walletDirectory],
  ([{ walletKey, wallets }, directory]) => {
    const open = wallets.find(({ key }) => key === walletKey);

    return wallets.length > 1 && open
      ? walletLabel({ n: open.n, name: directory.wallets[open.key]?.name })
      : "";
  },
);

/** @param {string} mnemonic */
const generatorOf = (mnemonic) =>
  profileGeneratorFrom(getSeedFromMnemonic(mnemonic));

/** @param {Profile[]} profiles */
const shownOf = (profiles) => ({
  accounts: profiles.map((profile) => String(profile.account)),
  addresses: profiles.map((profile) => String(profile.address)),
});

/**
 * Keeps in the directory what the wallet open now shows, and makes it the
 * one the next unlock opens. A wallet without a password has nothing to
 * keep.
 */
export async function noteOpenWallet() {
  const { initialized, profiles, walletKey } = get(walletStore);

  if (initialized && walletKey) {
    await noteActiveWallet(walletKey, shownOf(profiles));
  }
}

/**
 * Forgets the wallets the directory lists that the vault doesn't hold any
 * more, with their data: one removed, or every one replaced by a setup cut
 * short. The wallets the unlock opened stay, v1's included while it's still
 * to move. Nothing while the vault can't be read.
 *
 * @param {string[]} opened The vault IDs of the wallets the unlock opened
 */
async function forgetWalletsGone(opened) {
  const inVault = vault.list();

  if (!inVault) {
    return;
  }

  const kept = new Set([...inVault.map(({ id }) => id), ...opened]);

  for (const [key, shown] of Object.entries(readDirectory().wallets)) {
    if (!kept.has(key)) {
      await forgetWalletData(key, shown);
      await forgetDirectoryWallet(key);
    }
  }
}

/**
 * The data kept as it was before this device kept more than one wallet,
 * for the wallet whose phrase v1 held, as it moves: its own when this
 * device's settings say it's the wallet the device had; nobody's when no
 * other wallet here has them, and then it starts them anew; else another
 * wallet's, which keeps them.
 *
 * @param {string} key
 * @param {ProfileGenerator} generator
 */
async function placeMovedWallet(key, generator) {
  const { legacy } = readDirectory();

  if (legacy === key) {
    return;
  }

  const [first] = await profilesOf(generator);

  if (String(first.address) !== get(settingsStore).userId) {
    if (legacy && vault.list()?.some((wallet) => wallet.id === legacy)) {
      return;
    }

    await walletCacheFor("").clear();
    forgetWalletBridgeRecords("");
    forgetWalletRouteTransfers("");
  }

  await setLegacyWallet(key);
}

/**
 * Of the wallets the directory doesn't list yet, which have no data of
 * their own so far, the one the device's settings name as the wallet it
 * had: undefined for none.
 *
 * @param {Array<{ key: string, profileGenerator: ProfileGenerator }>} unknown
 */
async function walletTheSettingsName(unknown) {
  const { userId } = get(settingsStore);

  for (const wallet of userId ? unknown : []) {
    const [first] = await profilesOf(wallet.profileGenerator);

    if (String(first.address) === userId) {
      return wallet;
    }
  }

  return undefined;
}

/**
 * Which wallet keeps the data of before, decided for the wallets the
 * directory doesn't list yet, which have none of their own: while no wallet
 * in the vault keeps it, the one the settings name, as with a vault whose
 * directory is gone; then the one moved from v1, now or in an unlock cut
 * short before its place was decided (placeMovedWallet). A wallet the
 * directory lists keeps the names it has.
 *
 * @param {Array<{ key: string, profileGenerator: ProfileGenerator }>} opened
 * @param {string | null} fromV1
 */
async function placeWallets(opened, fromV1) {
  const { legacy, wallets } = readDirectory();
  const unknown = opened.filter(({ key }) => !wallets[key]);

  if (!vault.list()?.some(({ id }) => id === legacy)) {
    const named = await walletTheSettingsName(unknown);

    if (named) {
      await setLegacyWallet(named.key);
    }
  }

  for (const { key, profileGenerator } of opened) {
    if (key === fromV1 || (isMovedFromV1(key) && !wallets[key])) {
      await placeMovedWallet(key, profileGenerator);
    }
  }
}

/**
 * Opens what the vault opened, the one open last.
 *
 * @param {{ fromV1: string | null, wallets: import("#lib/vault/index.js").OpenedWallet[] }} unlocked
 * @param {{ signal?: AbortSignal }} [options]
 */
async function openUnlocked({ fromV1, wallets }, { signal } = {}) {
  const opened = [];

  for (const { id, mnemonic, n } of wallets) {
    opened.push({ key: id, n, profileGenerator: await generatorOf(mnemonic) });
  }

  signal?.throwIfAborted();
  await forgetWalletsGone(opened.map(({ key }) => key));
  await placeWallets(opened, fromV1);

  // A wallet kept from before incarnations has its own from now on.
  await Promise.all(opened.map(({ key }) => keepIncarnation(key)));

  signal?.throwIfAborted();

  const active = readDirectory().active || fromV1 || undefined;
  const profile = active === undefined ? undefined : keptProfile(active);

  await walletStore.open(opened, {
    active,
    ...(profile === undefined ? {} : { profile }),
  });
  await noteOpenWallet();
}

/**
 * Unlocks every wallet the password opens, the phrase of earlier versions
 * moved in first, and opens the one open last. A wrong password throws
 * InvalidPasswordError.
 *
 * @param {string} password
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function unlockWallets(password, { signal } = {}) {
  await openUnlocked(await vault.unlock(password, { signal }), { signal });
}

/**
 * Unlocks what fingerprint or face unlock opens, as the password would, once
 * the person is verified: PasskeyGoneError where it isn't on any more, and
 * what the browser throws where it wasn't used.
 *
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function unlockWithPasskey({ signal } = {}) {
  const passkey = vault.passkey();

  if (!passkey) {
    throw new PasskeyGoneError();
  }

  const prf = await askPasskey(passkey, { signal });

  try {
    await openUnlocked(
      await vault.unlockWithPasskey(prf, passkey.credentialId, { signal }),
      { signal },
    );
  } finally {
    prf.fill(0);
  }
}

/**
 * Turns on fingerprint or face unlock for the wallets here, with the password
 * that opens them: a wrong one asks nothing of the device. Nothing stays on
 * unless it all went through: PasskeyNoPrfError where the device can't, and what
 * the browser throws where it was refused or cancelled.
 *
 * @param {string} password
 */
export async function enablePasskey(password) {
  const stillOpen = walletStore.whileOpen();
  const { walletKey, wallets } = get(walletStore);

  await vault.check(password, walletKey);

  const passkey = await createPasskey();

  try {
    const prf = await askPasskey(passkey);

    try {
      await vault.addPasskey({ ...passkey, prf }, password, {
        beforeWrite: stillOpen,
        held: wallets.map(({ key }) => key),
      });
    } finally {
      prf.fill(0);
    }
  } catch (error) {
    signalPasskeyGone(passkey);

    throw error;
  }
}

/** Turns fingerprint or face unlock off. */
export async function disablePasskey() {
  const passkey = vault.passkey();

  await vault.removePasskey();
  signalPasskeyGone(passkey);
}

/**
 * Opens the wallet without a password, its phrase this device's: one kept
 * from before incarnations has its own from now on. Nothing opens once
 * `signal` aborts, as the unlock is left.
 *
 * @param {ProfileGenerator} profileGenerator
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function unlockWithoutPassword(profileGenerator, { signal } = {}) {
  await keepIncarnation("");
  signal?.throwIfAborted();

  const profile = keptProfile("");

  await (profile === undefined
    ? walletStore.init(profileGenerator)
    : walletStore.init(profileGenerator, undefined, { profile }));
}

/**
 * Opens another wallet held here, without the password, at one of its
 * profiles, and tells the other tabs; in the wallet open, its profile.
 * Nothing is told once this tab locked meanwhile.
 *
 * @param {string} key
 * @param {number} [profile]
 * @param {{ syncFromBlock?: bigint }} [options]
 */
export async function switchToWallet(key, profile = 0, options = {}) {
  const before = get(walletStore).walletKey;

  await walletStore.switchWallet(key, profile, options);

  if (key !== before && get(walletStore).walletKey === key) {
    await noteOpenWallet();
    tellOtherTabs({ key, profile, type: "switch" });
  }
}

/**
 * Adds a wallet under the password the wallets here share, and opens it.
 * A phrase that's here already is refused (DUPLICATE_PHRASE), and so is a
 * wrong password. One made here syncs from `syncFrom`, the block it's made
 * at (`height`); one restored, from the block given, or the first.
 *
 * It's added only while the wallet open as it began still is: once this
 * tab locked, or another wallet opened, the vault takes nothing and
 * nothing opens (WalletChangedError). Locked after the vault took it, it
 * stays there for the next unlock, and nothing opens.
 *
 * @param {string} mnemonic
 * @param {string} password
 * @param {{ height?: bigint, syncFrom?: bigint }} [options]
 * @returns {Promise<{ id: string, n: number }>}
 */
export async function addWallet(mnemonic, password, { height, syncFrom } = {}) {
  const stillOpen = walletStore.whileOpen();
  const held = get(walletStore).wallets.map(({ key }) => key);
  const phrase = normalizedPhrase(mnemonic);
  const profileGenerator = await generatorOf(phrase);
  // Its incarnation first: where it can't be kept, it isn't added.
  const wallet = await vault.add(phrase, password, {
    beforeWrite: (id) => {
      stillOpen();
      startIncarnation(String(id));
    },
    held,
  });

  stillOpen();
  walletStore.holdWallet({ key: wallet.id, n: wallet.n, profileGenerator });

  if (height !== undefined) {
    await setWalletHeight(wallet.id, height);
  }

  stillOpen();
  await switchToWallet(wallet.id, 0, { syncFromBlock: syncFrom });

  return wallet;
}

/**
 * What a held wallet's data is kept by: its profiles' public accounts and
 * shielded addresses, from its phrase and as it last showed them.
 *
 * @param {string} key
 * @param {ProfileGenerator} generator
 */
async function keptBy(key, generator) {
  const shown = readDirectory().wallets[key];
  const fromPhrase = shownOf(await profilesOf(generator));

  /** @param {"accounts" | "addresses"} what */
  const all = (what) => [
    ...new Set([...fromPhrase[what], ...(shown?.[what] ?? [])]),
  ];

  return { accounts: all("accounts"), addresses: all("addresses") };
}

/**
 * Another wallet than `key` opened, as `key` goes: on failing, they all
 * lock, as none may stay open on a wallet the vault doesn't hold.
 *
 * @param {string} key
 * @param {Array<{ key: string }>} wallets
 */
async function openAnotherThan(key, wallets) {
  const next = /** @type {{ key: string }} */ (
    wallets.find((wallet) => wallet.key !== key)
  );

  try {
    await switchToWallet(next.key);
  } catch (error) {
    await lockWallets();
    throw error;
  }
}

/**
 * Whether the wallet a check was taken for is still open.
 *
 * @param {() => void} stillOpen
 */
function isStillOpen(stillOpen) {
  try {
    stillOpen();

    return true;
  } catch {
    return false;
  }
}

/**
 * A wallet the vault let go, let go here too, and its data with it: the
 * open one after another opens. Once this tab locked or another wallet
 * opened meanwhile (`opened` null), as for a removal in another tab.
 *
 * @param {string} key
 * @param {{ accounts: string[], addresses: string[] }} data What its data is kept by
 * @param {{ walletKey: string, wallets: Array<{ key: string }> } | null} opened
 *   The wallets as the removal began
 */
async function letGo(key, data, opened) {
  if (!opened) {
    await followWallets();
  } else {
    if (key === opened.walletKey) {
      await openAnotherThan(key, opened.wallets);
    }

    walletStore.releaseWallet(key);
  }

  await forgetWalletData(key, data);
  await forgetDirectoryWallet(key);
}

/**
 * Removes one wallet with the password: its phrase, then its data. The
 * open one goes after another opens. The others stay as they are.
 *
 * Its phrase goes only while the wallet open as it began still is: once
 * this tab locked, or another wallet opened, the vault keeps it
 * (WalletChangedError).
 *
 * @param {string} key
 * @param {string} password
 */
export async function removeWallet(key, password) {
  const stillOpen = walletStore.whileOpen();
  const { walletKey, wallets } = get(walletStore);
  const held = walletStore.heldWallet(key);

  if (!held || wallets.length < 2) {
    throw new Error(held ? ONLY_WALLET : NOT_HERE);
  }

  const data = await keptBy(key, held.profileGenerator);
  const passkey = vault.passkey();

  // The vault first: a wrong password changes nothing.
  await vault.remove(key, password, { beforeWrite: stillOpen });
  signalPasskeyGone(passkey);
  await letGo(
    key,
    data,
    isStillOpen(stillOpen) ? { walletKey, wallets } : null,
  );
  tellOtherTabs({ type: "wallets" });
}

/**
 * Names a wallet, only on this device, or gives it its number back with "".
 * Nothing is named once this tab locked, or another wallet opened
 * (WalletChangedError), nor a wallet removed meanwhile (NOT_HERE).
 *
 * @param {string} key
 * @param {string} name
 */
export async function renameWallet(key, name) {
  const stillOpen = walletStore.whileOpen();

  await setWalletName(key, name, () => {
    stillOpen();

    if (!vault.list()?.some((wallet) => wallet.id === key)) {
      throw new Error(NOT_HERE);
    }
  });
}

/**
 * Names one of the open wallet's profiles, only on this device, or gives it
 * its number back with "". Nothing is named once this tab locked, or
 * another wallet opened (WalletChangedError), nor a wallet removed
 * meanwhile (NOT_HERE).
 *
 * @param {string} key The wallet's vault ID: "" for one without a password
 * @param {number} index The profile's
 * @param {string} name
 */
export async function renameProfile(key, index, name) {
  const stillOpen = walletStore.whileOpen();

  await setProfileName(key, index, name, () => {
    stillOpen();

    if (key && !vault.list()?.some((wallet) => wallet.id === key)) {
      throw new Error(NOT_HERE);
    }
  });
}

/**
 * A new password for every wallet here: the current one must open each
 * wallet open in this tab. The other tabs lock. Nothing changes once this
 * tab locked, or another wallet opened, before it's written
 * (WalletChangedError).
 *
 * @param {string} password
 * @param {string} newPassword
 */
export async function changeWalletPassword(password, newPassword) {
  const stillOpen = walletStore.whileOpen();
  const held = get(walletStore).wallets.map(({ key }) => key);
  const passkey = vault.passkey();

  await vault.changePassword(password, newPassword, {
    beforeWrite: stillOpen,
    held,
  });
  signalPasskeyGone(passkey);
  tellOtherTabs({ type: "password" });
}

/**
 * Locks every wallet, here and in the other tabs, on purpose: this tab's next
 * unlock starts over at Home, and the others', where they were.
 */
export async function lockWallets() {
  tellOtherTabs({ type: "lock" });

  await logout(false);
  forgetPlace();
}

/**
 * The wallet another tab opened, opened here too, without the password; a
 * tab that doesn't hold it (one added since it unlocked) locks.
 *
 * @param {string} key
 * @param {number} profile
 */
async function follow(key, profile) {
  if (key === get(walletStore).walletKey) {
    return;
  }

  if (!walletStore.heldWallet(key)) {
    await logout(false);

    return;
  }

  try {
    await walletStore.switchWallet(key, profile);
  } catch {
    await logout(false);
  }
}

/**
 * The wallets the vault holds now, after a removal in another tab: the ones
 * it doesn't hold any more are let go here, the open one too, after the
 * one the other tab opened opens.
 */
async function followWallets() {
  const inVault = vault.list();

  if (!inVault) {
    return;
  }

  for (const { key } of get(walletStore).wallets) {
    if (!inVault.some((wallet) => wallet.id === key)) {
      if (key === get(walletStore).walletKey) {
        await follow(readDirectory().active, 0);
      }

      if (get(walletStore).initialized) {
        walletStore.releaseWallet(key);
      }
    }
  }
}

/**
 * @param {import("./tabs").TabEvent} event
 */
async function followTab(event) {
  if (!get(walletStore).initialized) {
    return;
  }

  if (event.type === "lock" || event.type === "password") {
    await logout(false);
  } else if (event.type === "switch") {
    await follow(event.key, event.profile);
  } else if (event.type === "sent") {
    // What another tab sent shows in this one's history too. Not awaited: a
    // lock or a new password heard meanwhile mustn't wait for a slow read.
    Promise.resolve(currentActivity()?.refresh()).catch(() => {});
  } else {
    await followWallets();
  }
}

/**
 * Follows what the other tabs do with the wallets, one event at a time: a
 * switch, a removal, a new password or a lock.
 *
 * @returns {() => void} Stops following
 */
export function followOtherTabs() {
  let queue = Promise.resolve();

  return onOtherTabs((event) => {
    queue = queue.then(() => followTab(event)).catch(() => {});
  });
}
