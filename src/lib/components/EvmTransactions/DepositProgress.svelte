<script>
  import { onMount } from "svelte";

  import {
    depositActivityStore,
    trackDepositTransaction,
  } from "#lib/bridge/depositActivity.js";
  import { AppAnchorButton } from "#lib/components/index.js";

  import ArrivalNotice from "../Bridge/ArrivalNotice.svelte";
  import DepositLifecycle from "./DepositLifecycle.svelte";

  /** @type {string} */
  export let transactionHash;

  /** @type {any} */
  let deposit = null;

  onMount(() => {
    const unsubscribe = depositActivityStore.subscribe((items) => {
      deposit =
        items.find((item) => item.transactionHash === transactionHash) ?? null;
    });

    void trackDepositTransaction(transactionHash);
    return unsubscribe;
  });
</script>

<div class="deposit-progress">
  <!-- In the flow that sent it: its figures show, with balances hidden too. -->
  <DepositLifecycle {deposit} hidden={false} />
  {#if deposit?.stage !== "completed" && deposit?.stage !== "failed"}
    <ArrivalNotice />
  {/if}
  <div class="deposit-progress__actions">
    <AppAnchorButton
      href={`/dashboard/bridge/transactions?tx=${transactionHash}`}
      text="Track in Transfers"
    />
    <AppAnchorButton href="/dashboard" text="Home" variant="secondary" />
  </div>
</div>

<style lang="postcss">
  .deposit-progress {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    width: 100%;

    &__actions {
      display: grid;
      gap: 0.75rem;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 30rem) {
    .deposit-progress__actions {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
