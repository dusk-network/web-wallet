<svelte:options immutable={true} />

<script>
  import {
    gasPriceStore,
    gasStore,
    settingsStore,
    walletStore,
  } from "#lib/stores/index.js";
  import { getGasLimits, getGasSettings } from "#lib/contracts/index.js";
  import { Allocate } from "#lib/components/index.js";

  const gasLimits = getGasLimits("allocate", $gasStore);

  $: ({ customGasLimit, customGasPrice } = $settingsStore);
  $: gasSettings = getGasSettings(
    "allocate",
    { customGasLimit, customGasPrice },
    $gasPriceStore,
  );
  $: ({ balance, balanceRead, currentProfile } = $walletStore);
  $: shieldedAddress = currentProfile ? currentProfile.address.toString() : "";
  $: unshieldedAddress = currentProfile
    ? currentProfile.account.toString()
    : "";
</script>

<Allocate
  {shieldedAddress}
  {unshieldedAddress}
  shieldedBalance={balance.shielded}
  unshieldedBalance={balance.unshielded.value}
  balanceKnown={balanceRead !== false}
  {gasLimits}
  {gasSettings}
  on:operationChange
/>
