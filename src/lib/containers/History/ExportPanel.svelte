<svelte:options immutable={true} />

<script>
  /**
   * History's Export: which period, what to add, and Save CSV. The file is read
   * whole as it's asked for, and says what it leaves out.
   */
  import { mdiCheck } from "@mdi/js";
  import { onDestroy } from "svelte";

  import { routes } from "@dusk-network/networks";

  import {
    currencyWords,
    evmAddressesOf,
    exportCurrency,
    followRewardsByYear,
    makeExport,
    migrationFeeWords,
    otherProfiles,
    periodChoices,
    periodOf,
    savedWords,
    stampedName,
  } from "#lib/activity/accountantExport.js";
  import {
    addExportAddress,
    exportAddresses,
    removeExportAddress,
  } from "#lib/activity/exportAddresses.js";
  import { activityState } from "#lib/activity/index.js";
  import { RewardsByYear } from "#lib/components/index.js";
  import { hasPrice } from "#lib/prices/index.js";
  import { contactNamesOf, contactsStore } from "#lib/contacts/index.js";
  import { Button, Select, Textbox } from "@duskit/components";
  import { toast } from "#lib/dusk/components/Toast/store.js";
  import { randomUUID } from "@duskit/string";
  import { isValidEvmAddress, shortenAddress } from "#lib/dusk/string/index.js";
  import { WalletChangedError } from "#lib/errors/index.js";
  import { sozuStore } from "#lib/sozu/index.js";
  import { settingsStore, walletStore } from "#lib/stores/index.js";
  import nodeNetwork from "#lib/stores/nodeNetwork.js";
  import walletAccountNames from "#lib/wallets/accountNames.js";
  import { account as evmAccount } from "#lib/web3/walletConnection.js";

  /**
   * The account the file is of, how the wallet names it, and how the file
   * names it (`outsideName`), as the extension's does.
   *
   * @type {{ address: string, label: string, outsideName?: string } | null}
   */
  export let account;

  /** That profile's shielded address. */
  export let shieldedAddress = "";

  /** The network's name, for the file's name. */
  export let network = "";

  /** Called once the file is saved. */
  /** @type {() => void} */
  export let onSaved = () => {};

  const id = randomUUID();
  const choices = periodChoices();

  let period = "all";
  let from = "";
  let to = "";
  let withContacts = false;
  let fiat = false;
  let excel = false;
  let problem = "";

  /** What's being read: the file, or the rewards by year. */
  /** @type {"" | "file" | "rewards"} */
  let busyWith = "";

  /**
   * Staking rewards by calendar year, once asked for, and the account they're
   * of.
   *
   * @type {(Awaited<ReturnType<typeof import("#lib/activity/accountantExport.js").readRewardsByYear>> & { of: string }) | null}
   */
  let rewards = null;

  /**
   * Whether the rewards are given their value in the currency too, as asked
   * under them, as the extension asks under its years: CoinGecko's prices.
   */
  let rewardsValued = false;

  /** Whether one is being added, and what's typed for it. */
  let isAdding = false;
  let typedAddress = "";
  let addProblem = "";

  /** Keeps an EVM address of the person's for this profile's files. */
  function addAddress() {
    const address = typedAddress.trim();

    if (!isValidEvmAddress(address)) {
      addProblem = "That isn't an EVM account.";

      return;
    }

    addExportAddress(account?.address ?? "", address);
    typedAddress = "";
    addProblem = "";
    isAdding = false;
  }

  /**
   * Saves text as a file, as a download.
   *
   * @param {string} text
   * @param {string} name
   */
  function saveFile(text, name) {
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");

    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * The profile's file, as it's made now with `choices`, of the history read
   * whole.
   *
   * @param {import("#lib/activity/accountantExport.js").ExportChoices} choices
   */
  function makeFile(choices) {
    const own = [account?.address ?? "", shieldedAddress];
    const contacts = contactNamesOf($contactsStore);

    return makeExport({
      choices,
      contactName: (address) => contacts.get(address),
      currency,
      evmConnected: [...($evmAccount.addresses ?? []), ...added],
      net: $nodeNetwork,
      network,
      profile: {
        account: account?.address,
        address: shieldedAddress,
        name: account?.outsideName || account?.label,
      },
      profiles: otherProfiles($walletAccountNames, own),
      session:
        /** @type {NonNullable<ReturnType<typeof walletStore.startHistory>>} */ (
          walletStore.startHistory()
        ),
    });
  }

  /**
   * What the file holds of migrations' network fees, as made for the period
   * chosen and the addresses known: what's said of them above Add an EVM
   * address, from the file itself. `made` null where it couldn't be made.
   *
   * @type {{ key: string, made: Awaited<ReturnType<typeof makeExport>> | null }}
   */
  let fees = { key: "", made: null };

  /** What the file is being made for, to say its fees. */
  let feesAsked = "";

  /**
   * The readings of its fees, counted as each begins, and once Save says the
   * file's: one that ends after another began, or after Save, is too late.
   */
  let feesRead = 0;

  /**
   * Makes the file for its fees, as Save would make it for the period and
   * the addresses `key` says: what comes back too late, or once the wallet
   * changed, is said of nothing.
   *
   * @param {string} key
   */
  function readFees(key) {
    const stillOpen = walletStore.whileOpen();
    const reading = ++feesRead;

    feesAsked = key;
    makeFile({
      excel: false,
      fiat: false,
      from,
      period,
      to,
      withContacts: false,
    }).then(
      (made) => {
        stillOpen();

        if (reading === feesRead) {
          fees = { key, made };
        }
      },
      () => {
        if (reading === feesRead) {
          fees = { key, made: null };
        }
      },
    );
  }

  async function save() {
    if (isBusy) {
      return;
    }

    problem = "";

    try {
      periodOf({ from, period, to });
    } catch (error) {
      problem = /** @type {Error} */ (error).message;

      return;
    }

    busyWith = "file";

    // The file is of what's open as it begins: with anything else open once
    // it's read, there's none.
    const stillOpen = walletStore.whileOpen();
    const key = feesKey;

    try {
      const made = await makeFile({
        excel,
        fiat,
        from,
        period,
        to,
        withContacts,
      });

      stillOpen();

      // What it holds of migrations' fees, said as the file has them: a
      // reading begun before is too late.
      if (key && key === feesKey) {
        feesRead += 1;
        feesAsked = key;
        fees = { key, made };
      }

      if (made.count) {
        saveFile(made.csv, stampedName(made.fileName));
        toast("success", savedWords(made), mdiCheck, 6000);
        onSaved();
      } else {
        problem = "There's nothing in that period, so nothing was saved.";
      }
    } catch (error) {
      problem =
        error instanceof WalletChangedError
          ? "The wallet changed while this was read, so nothing was saved. Export again."
          : /** @type {Error} */ (error).message;
    } finally {
      busyWith = "";
    }
  }

  /** @type {() => void} */
  let stopRewards = () => {};

  onDestroy(() => stopRewards());

  function showRewards() {
    if (isBusy) {
      return;
    }

    problem = "";
    busyWith = "rewards";
    stopRewards();

    const of = account?.address ?? "";
    const stillOpen = walletStore.whileOpen();
    // Another profile shown since: what's read isn't its.
    const isShown = () => of === (account?.address ?? "");

    // Read again while a new stake's or unstake's facts aren't, what was
    // read standing meanwhile.
    stopRewards = followRewardsByYear(
      {
        currency,
        fiat: rewardsValued,
        net: $nodeNetwork,
        session:
          /** @type {NonNullable<ReturnType<typeof walletStore.startHistory>>} */ (
            walletStore.startHistory()
          ),
        sozuStatus: () => sozuStore.check(),
      },
      {
        onError: (error) => {
          busyWith = "";

          if (isShown()) {
            problem = /** @type {Error} */ (error).message;
          }
        },
        onRead: (read) => {
          busyWith = "";

          try {
            stillOpen();
          } catch {
            problem = "The wallet changed while this was read. Try again.";

            return;
          }

          if (isShown()) {
            rewards = { ...read, of };
          }
        },
      },
    );
  }

  $: isBusy = busyWith !== "";
  // Another profile shown: none of the one before's.
  $: if (rewards && rewards.of !== (account?.address ?? "")) {
    rewards = null;
  }
  // As the wallet's amounts are, in Settings' currency.
  $: currency = exportCurrency($settingsStore.currency, navigator.language);
  // Test DUSK has no value: no value is asked in a currency.
  $: priced = hasPrice($nodeNetwork);
  $: if (!priced && fiat) {
    fiat = false;
  }
  // Where DUSK could come over from another chain, the gas it took there
  // is the person's from their EVM addresses: which, said.
  $: hasMigrations = Boolean(
    $nodeNetwork &&
    routes($nodeNetwork).some(({ kind }) => kind === "migration"),
  );
  // The EVM addresses added for this profile's files, kept for it.
  $: added = (account && $exportAddresses[account.address]) || [];
  // This profile's: what it migrated from here, bridged to, or was added.
  $: evm = evmAddressesOf({
    account: account?.address ?? "",
    added,
    rows: $activityState.rows,
  });
  // What the file is made for, to say its migrations' fees: none while the
  // period isn't one.
  $: feesKey =
    hasMigrations && account && isPeriod(period, from, to)
      ? JSON.stringify([
          account.address,
          period,
          from,
          to,
          added,
          $evmAccount.addresses ?? [],
        ])
      : "";
  $: if (feesKey && feesKey !== feesAsked) {
    readFees(feesKey);
  }
  // Said as the file has them, once it's made.
  $: feesSaid = !feesKey
    ? ""
    : fees.key !== feesKey
      ? "Reading migrations' network fees…"
      : fees.made
        ? migrationFeeWords(fees.made, { saved: false }).join(" ") ||
          "No migration network fees in the file."
        : "Couldn't read migrations' network fees.";

  /**
   * Whether a period is one: both days, for dates.
   *
   * @param {string} chosen
   * @param {string} start
   * @param {string} end
   */
  function isPeriod(chosen, start, end) {
    try {
      periodOf({ from: start, period: chosen, to: end });

      return true;
    } catch {
      return false;
    }
  }
</script>

<section aria-label="Export CSV" class="export-panel" id="{id}-panel">
  <label class="export-panel__field">
    <span>Period</span>
    <Select
      aria-label="Period"
      bind:value={period}
      disabled={isBusy}
      options={choices}
    />
  </label>
  {#if period === "dates"}
    <div class="export-panel__dates">
      <label class="export-panel__field">
        <span>From</span>
        <input
          bind:value={from}
          class="dusk-textbox dusk-textbox-date"
          disabled={isBusy}
          type="date"
        />
      </label>
      <label class="export-panel__field">
        <span>To</span>
        <input
          bind:value={to}
          class="dusk-textbox dusk-textbox-date"
          disabled={isBusy}
          type="date"
        />
      </label>
    </div>
  {/if}
  <label class="export-panel__option">
    <input bind:checked={withContacts} class="dusk-checkbox" type="checkbox" />
    Contact names
  </label>
  <label class="export-panel__option">
    <input
      bind:checked={fiat}
      class="dusk-checkbox"
      disabled={!priced}
      type="checkbox"
    />
    Value in {currencyWords(currency).many} (CoinGecko, past year)
  </label>
  <label class="export-panel__option">
    <input bind:checked={excel} class="dusk-checkbox" type="checkbox" />
    Excel: keep accents
  </label>
  {#if hasMigrations}
    <div class="export-panel__evm">
      {#if feesSaid}
        <p class="export-panel__note" role="status">{feesSaid}</p>
      {/if}
      {#if evm.some(({ why }) => why === "added")}
        <ul aria-label="EVM accounts added" class="export-panel__added">
          {#each evm.filter(({ why }) => why === "added") as { address } (address)}
            <li>
              <code title={address}>{shortenAddress(address)}</code>
              <Button
                aria-label={`Remove ${address}`}
                disabled={isBusy}
                on:click={() =>
                  removeExportAddress(account?.address ?? "", address)}
                size="small"
                text="Remove"
                variant="secondary"
              />
            </li>
          {/each}
        </ul>
      {/if}
      {#if isAdding}
        <label class="export-panel__field">
          <span>EVM account you migrated from</span>
          <Textbox
            autocapitalize="off"
            autocomplete="off"
            bind:value={typedAddress}
            disabled={isBusy}
            on:keydown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addAddress();
              }
            }}
            placeholder="0x…"
            spellcheck="false"
            type="text"
          />
        </label>
        {#if addProblem}
          <p class="export-panel__error" role="alert">{addProblem}</p>
        {/if}
        <Button
          disabled={isBusy}
          on:click={addAddress}
          size="small"
          text="Add"
          variant="secondary"
        />
      {:else}
        <Button
          disabled={isBusy}
          on:click={() => {
            isAdding = true;
          }}
          size="small"
          text="Add an EVM account"
          variant="secondary"
        />
      {/if}
    </div>
  {/if}
  <p class="export-panel__note">
    One profile, exact amounts, UTC times, own transfers marked. For tax tools
    such as Koinly.
  </p>
  {#if problem}
    <p class="export-panel__error" role="alert">{problem}</p>
  {/if}
  <Button
    disabled={isBusy}
    on:click={save}
    text={busyWith === "file" ? "Reading your history…" : "Save CSV"}
    variant="primary"
  />
  <div class="export-panel__rewards">
    <Button
      disabled={isBusy}
      on:click={showRewards}
      size="small"
      text={busyWith === "rewards"
        ? "Reading your history…"
        : "Staking rewards by year"}
      variant="secondary"
    />
    {#if rewards}
      <RewardsByYear
        bind:valued={rewardsValued}
        {currency}
        disabled={isBusy}
        exact
        locale={$settingsStore.language}
        on:valued={showRewards}
        {priced}
        {rewards}
      />
    {/if}
  </div>
</section>

<style lang="postcss">
  .export-panel {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    margin-bottom: 1rem;
    padding: 1rem;
    border-radius: 0.75rem;
    background: var(--calm-s1);
  }

  .export-panel__field {
    display: flex;
    flex-direction: column;
    flex: 1;
    gap: 0.375rem;
    min-width: 0;
    color: var(--calm-muted);
    font-size: 0.875rem;

    & :global(.dusk-textbox) {
      width: 100%;
    }
  }

  .export-panel__dates {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .export-panel__option {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    font-size: 0.875rem;
    line-height: 1.4;
  }

  .export-panel__note {
    color: var(--calm-muted);
    font-size: 0.8125rem;
    line-height: 1.45;
  }

  .export-panel__evm {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;

    & .export-panel__field {
      align-self: stretch;
    }
  }

  .export-panel__added {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    list-style: none;

    & li {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.8125rem;
    }
  }

  .export-panel__error {
    color: var(--calm-danger);
    font-size: 0.875rem;
  }

  .export-panel__rewards {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.75rem;
  }
</style>
