<svelte:options immutable={true} />

<script>
  import { onMount } from "svelte";
  import { toStore } from "svelte/store";
  import { feeToKeep } from "#lib/wallet-reserve/index.js";
  import { page } from "$app/state";
  import { wholeActivity } from "#lib/activity/index.js";
  import { Send } from "#lib/components/index.js";
  import {
    executeSend,
    getGasLimits,
    getGasSettings,
  } from "#lib/contracts/index.js";
  import { resolveDuskName } from "#lib/dusk-domains/index.js";
  import {
    REQUEST_FIELDS,
    ownWalletUrl,
    readPaymentLink,
  } from "#lib/payment-requests/index.js";
  import {
    gasPriceStore,
    gasStore,
    networkStore,
    settingsStore,
    walletStore,
  } from "#lib/stores/index.js";
  import nodeNetwork from "#lib/stores/nodeNetwork.js";
  import { waitingSends } from "#lib/transactions/index.js";
  import { nodeBaseUrl } from "#lib/url/index.js";
  import { profileLabel } from "#lib/wallet/index.js";
  import { openProfileNames } from "#lib/wallets/index.js";

  /** @type {"shielded" | "unshielded"} */
  let spendableSource = "unshielded";

  /**
   * Pays from the shielded balance for a transfer to a shielded address,
   * and from the public one otherwise, also while there is no recipient.
   *
   * @param {CustomEvent<{ type: "account" | "address" | undefined}>} event
   */
  function keyChangeHandler(event) {
    if (event.detail.type === "address") {
      spendableSource = "shielded";
    } else {
      spendableSource = "unshielded";
    }
  }

  /**
   * The `.dusk` names of past counterparties, newest first, for "Did you
   * mean …?".
   *
   * @param {ActivityRow[]} rows
   */
  const pastNames = (rows) => [
    ...new Set(
      rows.flatMap((row) =>
        [row.counterpartyName, row.toName].filter(
          /** @returns {name is string} */
          (name) => typeof name === "string" && name.endsWith(".dusk"),
        ),
      ),
    ),
  ];

  const BEP20_BRIDGE_ADDRESS = import.meta.env.VITE_BEP20_BRIDGE_ADDRESS;

  // The gas price as the network asks it now, for what's sent from here:
  // read again while the form shows, so its Review opens with it.
  onMount(() => gasPriceStore.keepFresh());

  // What this page sends, it sends from the wallet it was drawn for.
  const send = walletStore.forThisWallet()(executeSend);

  const { networkName } = $networkStore;

  /**
   * What the page's address asks of its form: a recipient, as from Send again
   * or a contact, or a link's amount and memo with it, or why a link fills in
   * nothing. It's read as any link is, whichever address it's opened at.
   *
   * @param {{ search: string, searchParams: Pick<URLSearchParams, "has"> }} at
   * @param {import("@dusk-network/networks").Network | null} net
   * @param {string} language
   */
  const askedBy = (at, net, language) =>
    REQUEST_FIELDS.some((field) => at.searchParams.has(field))
      ? readPaymentLink(
          `${ownWalletUrl()}/dashboard/send${at.search}`,
          net,
          language,
        )
      : null;

  const pageUrl = toStore(() => page.url);

  // The form starts again with another request, as from the search while it
  // shows.
  $: url = $pageUrl;
  $: asked = askedBy(url, $nodeNetwork, $settingsStore.language);
  $: askedKey = JSON.stringify(asked);

  /**
   * Names resolve through the wallet's own node: the origin of its
   * URL, which is where w3sper sends its requests.
   *
   * @param {string} name
   */
  const resolveName = (name) =>
    resolveDuskName(name, networkName, nodeBaseUrl());

  /** @type {GasOperation} */
  $: transferOperation =
    spendableSource === "shielded" ? "shielded-transfer" : "public-transfer";
  $: ({ customGasLimit, customGasPrice } = $settingsStore);

  // `Send` takes new gas settings while its form shows: make new ones only
  // when the operation, the stored gas values or the node's price change.
  $: gasSettings = getGasSettings(
    transferOperation,
    { customGasLimit, customGasPrice },
    $gasPriceStore,
  );
  $: gasLimits = getGasLimits(transferOperation, $gasStore);
  $: ({ balance, balanceRead, currentProfile } = $walletStore);
  $: spendable =
    spendableSource === "shielded"
      ? balance.shielded.spendable
      : balance.unshielded.value;
  $: shieldedAddress = currentProfile ? currentProfile.address.toString() : "";
  $: publicAddress = currentProfile ? currentProfile.account.toString() : "";
  // What the sends waiting to go out from that balance take of it, at most:
  // not there to send again.
  $: waiting = $waitingSends
    .filter(
      ({ from }) =>
        from ===
        (spendableSource === "shielded" ? shieldedAddress : publicAddress),
    )
    .reduce((sum, { lux, maxFee }) => sum + lux + maxFee, 0n);
  // All of the history, not the page History has shown so far: what an
  // address sent this profile days ago is on Review all the same (Chen's:
  // nothing said of a stranger's "URGENT: wallet suspended" memo of three
  // days before, as it was further back than that page).
  $: historyRows = $wholeActivity.rows;
  $: knownNames = pastNames(historyRows);
  $: ownAccounts = $walletStore.profiles.flatMap((profile) => {
    const label = profileLabel(
      $walletStore.profiles,
      profile,
      networkName,
      $openProfileNames,
    );

    return [
      { address: String(profile.account), label },
      { address: String(profile.address), label: `${label}, shielded` },
    ];
  });
</script>

{#key askedKey}
  <Send
    availableBalance={spendable > waiting ? spendable - waiting : 0n}
    balanceKnown={balanceRead !== false}
    bep20BridgeAddress={BEP20_BRIDGE_ADDRESS}
    execute={send}
    {gasLimits}
    {gasSettings}
    {historyRows}
    initialAmount={asked?.amount ?? ""}
    initialElsewhere={asked?.elsewhere ?? null}
    initialMemo={asked?.memo ?? ""}
    initialProblem={asked?.problem ?? ""}
    initialRecipient={asked?.to ?? ""}
    isSendBack={Boolean(page.state?.sendBack)}
    keepForLater={$feeToKeep}
    {knownNames}
    on:keyChange={keyChangeHandler}
    {ownAccounts}
    {publicAddress}
    {resolveName}
    shieldedBalance={balance.shielded.spendable}
    {shieldedAddress}
    {waiting}
  />
{/key}
