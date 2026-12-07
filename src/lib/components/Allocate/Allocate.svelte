<svelte:options immutable={true} />

<script>
  import { amountForField } from "@dusk-network/app-core/amounts";
  import { onMount } from "svelte";
  import {
    mdiArrowUpBoldBoxOutline,
    mdiShieldLock,
    mdiShieldLockOpenOutline,
  } from "@mdi/js";

  import { areValidGasSettings, followDefaultGas } from "$lib/contracts";
  import {
    formatDusk,
    formatDuskExact,
    formatDuskPlain,
    formatFee,
  } from "$lib/dusk/currency";
  import { getDecimalSeparator } from "$lib/dusk/number";
  import { shortenAddress } from "$lib/dusk/string";
  import { Badge, Icon, Textbox } from "@duskit/components";
  import { Wizard, WizardStep } from "$lib/dusk/components";
  import {
    BalanceValue,
    DuskIcon,
    GasSettings,
    ReviewAmount,
    ReviewWallet,
    TransactionResult,
  } from "$lib/components";
  import { formDraft, gasToKeep, keptGas } from "$lib/navigation";
  import { settingsStore, walletStore } from "$lib/stores";
  import { nothingWentOut } from "$lib/transactions";
  import { Gas } from "@dusk/w3sper";
  import Banner from "../Banner/Banner.svelte";
  import { readDuskInput } from "../Stake/stakeAmount";

  /** @type {ContractGasSettings} */
  export let gasSettings;

  /** @type {GasStoreContent} */
  export let gasLimits;

  /** @type {string} */
  export let shieldedAddress;

  const draft = formDraft("allocate");

  /** What was typed before a lock, a reload or a failed send. */
  const typedBefore = draft.read();

  /** @type {string} */
  export let unshieldedAddress;

  /** @type {AddressBalance} */
  export let shieldedBalance;

  /** @type {bigint} */
  export let unshieldedBalance;

  /**
   * Whether the profile's balances were read since it or the wallet opened:
   * what moves is worked out from them, so no amount is offered, nor its
   * review, before they are, as after a switch of profile.
   */
  export let balanceKnown = true;

  // What's brought back as the form opens is read in it, before what follows
  // it is.
  let { language } = $settingsStore;

  /**
   * An amount as its field shows it: every decimal, with the language's
   * decimal separator and no grouping.
   *
   * @param {bigint} lux
   */
  const fieldText = (lux) =>
    amountForField(formatDuskPlain(lux), getDecimalSeparator(language));

  /**
   * Takes the amount typed in one field, with a decimal point or comma, and
   * shows what's left in the other.
   *
   * @param {Event} event
   */
  function handleBalanceChange(event) {
    const { name, value } = /** @type {HTMLInputElement} */ (event.target);
    const lux = readDuskInput(value, language);
    const isShieldedAmount = name === "shielded-amount";

    typedAmount = name;

    if (isShieldedAmount) {
      shieldedText = value;
    } else {
      unshieldedText = value;
    }

    if (lux === null) {
      hasInvalidInput = true;
      return;
    }

    hasInvalidInput = false;
    shielded = isShieldedAmount ? lux : totalBalance - lux;

    // What's left for the other: never less than nothing, however much more
    // than the balance is typed, which the form says it is.
    const left = totalBalance - lux > 0n ? totalBalance - lux : 0n;

    if (isShieldedAmount) {
      unshieldedText = fieldText(left);
    } else {
      shieldedText = fieldText(left);
    }
  }

  // What this screen sends, it sends from the wallet it was drawn for.
  const forThisWallet = walletStore.forThisWallet();

  async function allocate() {
    const gas = new Gas({ limit: gasLimit, price: gasPrice });

    // It goes out now, as far as a reload can tell: nothing brings it back.
    isSent = true;
    draft.clear();

    if (difference !== 0n) {
      const transactionInfo = await (
        isShielding
          ? forThisWallet(walletStore.shield)(difference, gas)
          : forThisWallet(walletStore.unshield)(-difference, gas)
      ).catch((error) => {
        if (nothingWentOut(error)) {
          draft.keep(typed);
        }

        throw error;
      });

      return transactionInfo.hash;
    }

    // We shouldn't end up in this case,
    // as the next button should be disabled
    return Promise.resolve();
  }

  onMount(() => {
    isGasValid = areValidGasSettings(gasPrice, gasLimit, gasLimits);
  });

  /** @type {WizardStep} */
  let resultStep;

  /** @type {WizardStep} */
  let reviewStep;

  /** What the open review is of (`reviewOf`): it closes once that's not it. */
  let reviewed = "";

  /** @type {boolean} */
  let isNextButtonDisabled = false;

  /** @type {boolean} */
  let isGasValid = false;

  let { gasLimit, gasPrice } = keptGas(typedBefore?.gas, gasSettings);

  /** Whether the first step, where the gas can be edited, shows. */
  let isEditing = true;

  /** Whether the transaction was asked for, and hasn't failed since. */
  let isSent = false;

  let defaultGas = gasSettings;

  let hasInvalidInput = false;

  /**
   * The field the user last typed in: kept with what's typed in it, which a
   * lock or a reload brings back.
   *
   * @type {string}
   */
  let typedAmount = "";

  // The balances it works from: the profile's, as the wallet has them now.
  // A switch of profile, or the balances read again, as after a reload,
  // gives it new ones (followBalances).
  let totalBalance = shieldedBalance.spendable + unshieldedBalance;

  // What's shielded now: what moves is what's typed for it less this.
  let initialShielded = shieldedBalance.spendable;

  // Internal state of the balances
  let shielded = shieldedBalance.spendable;
  $: unshielded = totalBalance - shielded;

  // What each field shows: as typed in the one typed in, what's left in the
  // other.
  let shieldedText = fieldText(shielded);
  let unshieldedText = fieldText(totalBalance - shielded);

  // What was typed before, in the field it was typed in, read as it's typed.
  if (typedBefore?.field) {
    handleBalanceChange(
      /** @type {any} */ ({
        target: { name: typedBefore.field, value: typedBefore.value },
      }),
    );
  }

  /**
   * Takes the balances the wallet has now, where they changed: what's typed
   * stays, read against them, and the other field says what's left of them;
   * with nothing typed, both fields show them.
   *
   * @param {bigint} spendable The shielded balance that can be spent
   * @param {bigint} publicBalance
   */
  function followBalances(spendable, publicBalance) {
    if (
      spendable === initialShielded &&
      spendable + publicBalance === totalBalance
    ) {
      return;
    }

    totalBalance = spendable + publicBalance;
    initialShielded = spendable;

    const typedText =
      typedAmount === "shielded-amount" ? shieldedText : unshieldedText;

    // What's typed and reads as an amount stays, read against them; an
    // emptied field, or one that doesn't read, is nothing typed: what the
    // other said was worked out from the balances before.
    if (typedAmount && readDuskInput(typedText, language) !== null) {
      handleBalanceChange(
        /** @type {any} */ ({
          target: { name: typedAmount, value: typedText },
        }),
      );
    } else {
      typedAmount = "";
      hasInvalidInput = false;
      shielded = spendable;
      shieldedText = fieldText(spendable);
      unshieldedText = fieldText(publicBalance);
    }
  }

  $: followBalances(shieldedBalance.spendable, unshieldedBalance);

  // What's typed, kept as it's typed, for as long as it hasn't gone out.
  $: typed = typedAmount
    ? {
        field: typedAmount,
        gas: gasToKeep({ gasLimit, gasPrice }, defaultGas),
        value:
          typedAmount === "shielded-amount" ? shieldedText : unshieldedText,
      }
    : {};
  $: if (!isSent) {
    draft.save(typed);
  }

  // A flow the person started shows its figures, with balances hidden too.
  $: ({ language } = $settingsStore);

  $: isShielding = difference > 0n;
  $: amount = isShielding ? difference : -difference;

  $: fee = gasLimit * gasPrice;
  $: difference = shielded - initialShielded;

  // What a review is of: the profile, by its addresses, and what moves,
  // from balances read for it. Nothing, until they're read.
  $: reviewOf = balanceKnown
    ? `${unshieldedAddress} ${shieldedAddress} ${difference}`
    : "";

  // An open review that no longer shows what it would move, as after a
  // switch of profile, closes: nothing goes that wasn't reviewed, nor from
  // a profile whose balances aren't read yet.
  $: if (!isEditing && !isSent && reviewOf !== reviewed) {
    reviewStep?.back(new Event("change"));
  }

  // The default gas can change while the form is open, as when the node's
  // price arrives: the form takes it while its gas can be edited, unless it
  // was edited here, and keeps the gas a review shows.
  $: if (isEditing && gasSettings !== defaultGas) {
    ({ gasLimit, gasPrice } = followDefaultGas(
      { gasLimit, gasPrice },
      defaultGas,
      gasSettings,
    ));
    defaultGas = gasSettings;
    isGasValid = areValidGasSettings(gasPrice, gasLimit, gasLimits);
  }

  $: hasEnoughFundsForFees =
    difference === 0n ||
    (isShielding
      ? unshieldedBalance - difference - fee >= 0n
      : shieldedBalance.spendable + difference - fee >= 0n);
  $: fundsErrorMessage = hasEnoughFundsForFees
    ? ""
    : shielded < 0n || unshielded < 0n
      ? "More than your balance."
      : "Not enough DUSK for the amount and fee.";

  $: isNextButtonDisabled =
    !balanceKnown ||
    !hasEnoughFundsForFees ||
    !isGasValid ||
    difference === 0n || // No change in balance
    shielded < 0n || // Shielded balance is negative
    unshielded < 0n || // Unshielded balance is negative
    shielded + unshielded > totalBalance ||
    hasInvalidInput;
</script>

<div class="operation">
  <Wizard steps={3} let:key>
    <WizardStep
      step={0}
      {key}
      backButton={{
        disabled: false,
        href: "/dashboard",
        isAnchor: true,
      }}
      nextButton={{
        action: () => {
          reviewed = reviewOf;
          isEditing = false;
        },
        disabled: isNextButtonDisabled,
        label: "Review",
      }}
    >
      <div class="operation__allocate">
        <fieldset class="operation__fieldset">
          <p class="operation__label">Public</p>

          <div class="operation__address-wrapper">
            <Icon path={mdiShieldLockOpenOutline} />
            {shortenAddress(unshieldedAddress)}
          </div>

          <div class="operation__input-wrapper">
            <Textbox
              className="operation__input-field"
              value={balanceKnown ? unshieldedText : ""}
              autocomplete="off"
              disabled={!balanceKnown}
              required
              type="text"
              inputmode="decimal"
              id="unshielded-amount"
              on:input={handleBalanceChange}
              name="unshielded-amount"
              aria-label="Public amount"
            />
            <DuskIcon />
          </div>

          <hr class="glyph" />

          <p class="operation__label">
            Shielded<br />
            {#if !balanceKnown}
              <small role="status">Reading your balances…</small>
            {:else}
              <small
                ><BalanceValue
                  exact={formatDuskExact(shieldedBalance.spendable, language)}
                  hidden={false}
                  value={formatDusk(shieldedBalance.spendable, language)}
                />
                of
                <BalanceValue
                  exact={formatDuskExact(shieldedBalance.value, language)}
                  hidden={false}
                  value={formatDusk(shieldedBalance.value, language)}
                /> spendable</small
              >
            {/if}
          </p>

          <div class="operation__address-wrapper">
            <Icon path={mdiShieldLock} />
            {shortenAddress(shieldedAddress)}
          </div>

          <div class="operation__input-wrapper">
            <Textbox
              className="operation__input-field"
              value={balanceKnown ? shieldedText : ""}
              autocomplete="off"
              disabled={!balanceKnown}
              required
              type="text"
              inputmode="decimal"
              on:input={handleBalanceChange}
              name="shielded-amount"
              aria-label="Shielded amount"
            />
            <DuskIcon />
          </div>
        </fieldset>

        <GasSettings
          {fee}
          limit={gasLimit}
          limitLower={gasLimits.gasLimitLower}
          limitUpper={gasLimits.gasLimitUpper}
          price={gasPrice}
          priceLower={gasLimits.gasPriceLower}
          on:gasSettings={(event) => {
            isGasValid = areValidGasSettings(
              event.detail.price,
              event.detail.limit,
              gasLimits,
            );

            if (isGasValid) {
              gasPrice = event.detail.price;
              gasLimit = event.detail.limit;
            }
          }}
        />

        {#if fundsErrorMessage && balanceKnown}
          <Banner title={fundsErrorMessage} variant="error" />
        {/if}
      </div>
    </WizardStep>
    <WizardStep
      bind:this={reviewStep}
      step={1}
      {key}
      backButton={{
        action: () => {
          isEditing = true;
        },
      }}
      nextButton={{
        confirm: true,
        icon: { path: mdiArrowUpBoldBoxOutline, position: "before" },
        label: `${isShielding ? "Shield" : "Unshield"} ${formatDuskExact(amount, language)} DUSK`,
        variant: "primary",
      }}
    >
      <div class="operation__allocate">
        <Badge
          className="operation__review-notice"
          text="Review"
          variant="warning"
        />
        <ReviewWallet />
        <ReviewAmount
          label="Amount"
          value={formatDuskExact(amount, language)}
        />
        <dl class="operation__review-transaction">
          <dt class="review-transaction__label">
            <span>From</span>
          </dt>
          <dd class="operation__review-address">
            <span>
              {isShielding ? unshieldedAddress : shieldedAddress}
            </span>
          </dd>
        </dl>
        <dl class="operation__review-transaction">
          <dt class="review-transaction__label">
            <span>To</span>
          </dt>
          <dd class="operation__review-address">
            <span>
              {isShielding ? shieldedAddress : unshieldedAddress}
            </span>
          </dd>
        </dl>
        <ReviewAmount
          label="Fee up to"
          value={formatFee(fee, language, { max: true })}
        />
        <ReviewAmount
          label="Total up to"
          value={formatFee(amount + fee, language, { max: true })}
        />
      </div>
    </WizardStep>
    <WizardStep bind:this={resultStep} step={2} {key} showNavigation={false}>
      <TransactionResult
        maxFee={fee}
        onRetry={(event) => {
          isSent = false;
          resultStep.back(event);
        }}
        operation={allocate()}
      />
    </WizardStep>
  </Wizard>
</div>

<style lang="postcss">
  .operation {
    &__fieldset {
      display: flex;
      padding: 1em 1.25em;
      flex-direction: column;
      justify-content: center;
      align-items: flex-start;
      gap: var(--medium-gap);
      align-self: stretch;

      border-radius: var(--fieldset-border-radius);
      background: var(--fieldset-background-color);
    }

    &__address-wrapper,
    &__input-wrapper {
      display: flex;
      align-items: center;
      width: 100%;
    }

    &__address-wrapper {
      font-family: var(--mono-font-family);
      justify-content: space-between;
    }

    &__review-address {
      background-color: var(--surface-soft-color);
      border: 1px solid var(--surface-border-color);
      border-radius: var(--border-radius-lg);
      font-family: var(--mono-font-family);
      font-size: 0.875rem;
      padding: 0.75em 1em;
      width: 100%;
      line-break: anywhere;
    }

    &__review-transaction {
      display: flex;
      flex-direction: column;
      gap: 0.625em;
    }

    &__allocate {
      display: flex;
      flex-direction: column;
      gap: 1.2em;
    }

    &__label {
      font-variant-numeric: tabular-nums;
    }

    &__input-wrapper {
      column-gap: var(--default-gap);
    }

    :global(&__input-field) {
      width: 100%;
    }

    :global(&__review-notice) {
      text-align: center;
    }
  }

  .review-transaction__label {
    display: inline-flex;
    align-items: center;
    gap: var(--small-gap);
  }

  .glyph {
    margin: var(--default-gap) 0;
    height: 1px;
  }

  .glyph:after {
    content: "↑↓";
    display: inline-block;
    position: relative;
    top: -1.2em;
    color: var(--divider-border-color);
    border: 1px solid var(--divider-border-color);
    border-radius: 2em;
    padding: 0.5em 1.25em;
    background-color: var(--divider-background-color);
  }
</style>
