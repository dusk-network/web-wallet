<script>
  import { createEventDispatcher, onMount } from "svelte";
  import { nameHides } from "@dusk-network/app-core/names";
  import {
    mdiCheckCircleOutline,
    mdiChevronRight,
    mdiClose,
    mdiPencilOutline,
    mdiSendOutline,
  } from "@mdi/js";
  import { resolve } from "$app/paths";
  import { AnchorButton, Button, CopyButton, Icon } from "@duskit/components";
  import { toast } from "#lib/dusk/components/Toast/store.js";
  import { FullAddress, SectionHead } from "#lib/components/index.js";
  import {
    contactNameText,
    contactNamesOf,
    contactsStore,
    findContact,
    markContactNameChecked,
    markContactNameMoved,
    saveContact,
  } from "#lib/contacts/index.js";
  import { addBasePath } from "#lib/navigation/index.js";
  import { settingsStore } from "#lib/stores/index.js";

  import ActivityRowItem from "../Home/ActivityRowItem.svelte";
  import { groupByDay } from "#lib/activity/present.js";

  import {
    activityWith,
    checkedLabel,
    initialOf,
    pointedAddress,
  } from "./contactPresent";

  /** @type {Contact} */
  export let contact;

  /** @type {ActivityRow[]} */
  export let rows;

  /** @type {string} */
  export let locale;

  /** @type {(name: string) => Promise<DuskNameResolution>} */
  export let resolveName;

  const dispatch = createEventDispatcher();

  /** @type {HTMLButtonElement} */
  let closeButton;

  /**
   * What the check of the contact's `.dusk` name found.
   *
   * @type {{ state: "checking" } | { state: "same" } | { state: "failed" } | { address: string, state: "moved" } | null}
   */
  let check = null;

  /** Whether the user asked to take the address the name points to now. */
  let isTakingNew = false;

  /** The contact that has the new address already, if the user tried it. */
  let takenBy = "";

  /**
   * What makes a contact the one checked: not when it was checked.
   *
   * @param {Contact} c
   */
  const keyOf = (c) => [c.id, c.address, c.duskName ?? ""].join("\n");

  /**
   * Checks that the contact's `.dusk` name still points to its address, and
   * notes when it did. A check for a contact changed since is dropped.
   */
  async function checkName() {
    const checked = contact;
    const key = keyOf(checked);

    if (!checked.duskName) {
      check = null;
      return;
    }

    check = { state: "checking" };
    isTakingNew = false;
    takenBy = "";

    const resolution = await resolveName(checked.duskName).catch(() => null);

    if (keyOf(contact) === key) {
      check = checkOutcome(checked, resolution);
    }
  }

  /**
   * What a check found, noted on the contact: still its address, or moved.
   * Null when the network has no names to check.
   *
   * @param {Contact} checked
   * @param {DuskNameResolution | null} resolution
   * @returns {typeof check}
   */
  function checkOutcome(checked, resolution) {
    const pointed = resolution ? pointedAddress(checked, resolution) : null;

    // No names on this network: nothing was checked, and nothing is noted.
    if (resolution?.error === "unsupported-network") {
      return null;
    }

    if (!resolution || resolution.error === "lookup-failed") {
      return { state: "failed" };
    }

    if (pointed === checked.address) {
      markContactNameChecked(checked);

      return { state: "same" };
    }

    markContactNameMoved(checked, pointed ?? "");

    return { address: pointed ?? "", state: "moved" };
  }

  /**
   * Takes the address the contact's name points to now, unless another
   * contact has it: one address, one contact.
   *
   * @param {string} address
   */
  function takeNewAddress(address) {
    const other = findContact(address);

    if (other && other.id !== contact.id) {
      takenBy = contactNameText(other.name);

      return;
    }

    saveContact({ ...contact, address, checkedAt: Date.now() });
    toast(
      "success",
      `${contactNameText(contact.name)} now has the new address`,
      mdiCheckCircleOutline,
    );
  }

  $: activity = activityWith(rows, contact.address, {
    contactNames: contactNamesOf($contactsStore),
    hidden: $settingsStore.hideBalances,
    locale,
  }).slice(0, 5);
  $: days = groupByDay(activity, ({ row }) => row.time, { locale });
  $: checkedAt = contact.checkedAt;

  // A new contact, or the same one changed, is checked again; noting when
  // it was checked is no change.
  $: checkKey = keyOf(contact);
  $: if (checkKey) {
    void checkName();
  }

  onMount(() => {
    closeButton?.focus();
  });
</script>

<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
<aside
  aria-labelledby="contact-detail-title"
  class="contact-detail"
  on:keydown={(event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      dispatch("close");
    }
  }}
>
  <header class="contact-detail__header">
    <span aria-hidden="true" class="contact-detail__avatar"
      >{initialOf(contact.name)}</span
    >
    <div class="contact-detail__who">
      <h2 id="contact-detail-title">{contactNameText(contact.name)}</h2>
      <!-- Public or shielded is the address's heading, below. -->
      {#if contact.duskName}
        <p class="contact-detail__sub"><span>{contact.duskName}</span></p>
      {/if}
    </div>
    <button
      aria-label="Close the contact"
      bind:this={closeButton}
      class="contact-detail__close"
      on:click={() => dispatch("close")}
      type="button"
    >
      <Icon path={mdiClose} />
    </button>
  </header>

  {#if nameHides(contact.name)}
    <p class="contact-detail__hidden" role="note">
      This name has hidden characters, shown here as codes. Edit the contact to
      type it again, or delete it.
    </p>
  {/if}

  <div class="contact-detail__actions">
    <Button
      icon={{ path: mdiPencilOutline }}
      on:click={() => dispatch("edit")}
      text="Edit"
      variant="secondary"
    />
    <AnchorButton
      href={addBasePath(
        `/dashboard/send?to=${encodeURIComponent(contact.address)}`,
      )}
      icon={{ path: mdiSendOutline }}
      text="Send"
      variant="primary"
    />
  </div>

  <section class="contact-detail__address">
    <h3>
      {contact.type === "address" ? "Shielded address" : "Public account"}
    </h3>
    <p class="contact-detail__code">
      <FullAddress address={contact.address} />
    </p>
    <div class="contact-detail__check">
      {#if check?.state === "same" && checkedAt}
        <p class="contact-detail__note contact-detail__note--checked">
          <Icon path={mdiCheckCircleOutline} />
          <span
            >{contact.duskName} still points to this address. Checked {checkedLabel(
              checkedAt,
              locale,
            )}.</span
          >
        </p>
      {:else if check?.state === "checking"}
        <p class="contact-detail__note">Checking {contact.duskName}…</p>
      {:else if check?.state === "failed"}
        <p class="contact-detail__note">
          Couldn't check {contact.duskName}.
          <button
            class="contact-detail__link"
            on:click={() => checkName()}
            type="button">Try again</button
          >
        </p>
      {:else if check?.state === "moved"}
        {@const newAddress = check.address}
        <div class="contact-detail__warning" role="alert">
          <p>
            <strong
              >{contact.duskName} now points to {newAddress
                ? "another address"
                : "no address of this kind"}.</strong
            >
            This contact keeps the address saved here, and Send uses it.
          </p>
          {#if newAddress}
            {#if isTakingNew}
              <p class="contact-detail__code">
                <FullAddress address={newAddress} />
              </p>
              <div class="contact-detail__confirm">
                <Button
                  on:click={() => {
                    isTakingNew = false;
                  }}
                  text="Keep the saved one"
                  variant="secondary"
                />
                <Button
                  on:click={() => takeNewAddress(newAddress)}
                  text="Use the new address"
                  variant="primary"
                />
              </div>
              {#if takenBy}
                <p class="contact-detail__taken">
                  This address is already saved as {takenBy}.
                </p>
              {/if}
            {:else}
              <button
                class="contact-detail__link"
                on:click={() => {
                  isTakingNew = true;
                }}
                type="button">See the new address</button
              >
            {/if}
          {/if}
        </div>
      {/if}
      <CopyButton
        className="contact-detail__copy"
        name="address"
        size="small"
        label="Copy address"
        rawValue={contact.address}
        variant="secondary"
      />
    </div>
  </section>

  <section class="contact-detail__activity">
    <header class="contact-detail__activity-header">
      <SectionHead level={3}>Activity</SectionHead>
      <a class="text-link" href={resolve("dashboard/transactions/")}
        >See all <Icon path={mdiChevronRight} /></a
      >
    </header>
    {#if activity.length}
      {#each days as day (day.key)}
        <h4 class="contact-detail__day">{day.label}</h4>
        <ul>
          {#each day.items as { presentation, row } (row.hash)}
            <li>
              <ActivityRowItem
                {locale}
                {presentation}
                {row}
                withoutCounterparty
              />
            </li>
          {/each}
        </ul>
      {/each}
    {:else}
      <p class="contact-detail__note">
        No payments with {contactNameText(contact.name)} in your history yet.
      </p>
    {/if}
  </section>
</aside>

<style lang="postcss">
  .contact-detail {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    min-width: 0;
    padding: 1.5rem;
    background: var(--calm-panel);
  }

  .contact-detail__header {
    display: flex;
    align-items: center;
    gap: 0.875rem;

    & h2 {
      font-size: 1.375rem;
      font-weight: 500;
      overflow-wrap: anywhere;
    }
  }

  .contact-detail__avatar {
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 50%;
    background: var(--calm-s2);
    font-size: 1.25rem;
    font-weight: 500;
  }

  .contact-detail__who {
    flex: 1;
    min-width: 0;
  }

  .contact-detail__sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.25rem;
    color: var(--calm-muted);
    font-size: 0.875rem;
  }

  .contact-detail__close {
    all: unset;
    display: grid;
    place-items: center;
    align-self: flex-start;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    color: var(--calm-muted);
    cursor: pointer;

    &:hover {
      color: var(--calm-text);
    }

    &:focus-visible {
      outline: 2px solid var(--calm-focus);
    }
  }

  .contact-detail__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.625rem;

    & > :global(*) {
      flex: 1 1 auto;
    }
  }

  .contact-detail__address,
  .contact-detail__activity {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }

  .contact-detail__address h3 {
    color: var(--calm-muted);
    font-size: 0.875rem;
    font-weight: 400;
  }

  .contact-detail__code {
    padding: 0.75rem 0.875rem;
    border-radius: 0.75rem;
    background: var(--calm-s1);
  }

  .contact-detail__check {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.625rem;
  }

  .contact-detail__hidden {
    color: var(--calm-danger);
    font-size: 0.875rem;
  }

  .contact-detail__note {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.375rem;
    color: var(--calm-text);
    font-size: 0.875rem;

    & :global(.dusk-icon) {
      flex: 0 0 auto;
      width: 1rem;
      height: 1rem;
      color: var(--calm-online);
    }
  }

  /* The mark stays beside its line, however it wraps. */
  .contact-detail__note--checked {
    align-items: flex-start;
    flex-wrap: nowrap;

    & :global(.dusk-icon) {
      margin-top: 0.125rem;
    }
  }

  .contact-detail__warning {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    width: 100%;
    padding: 0.75rem 0.875rem;
    border: 1px solid var(--calm-pending);
    border-radius: 0.75rem;
    font-size: 0.875rem;
  }

  .contact-detail__taken {
    color: var(--calm-danger);
  }

  .contact-detail__confirm {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .contact-detail__link {
    all: unset;
    color: var(--calm-text);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--calm-focus);
    }
  }

  /*
   * On phones, held either way, a tap across 44 × 44 px at least around it,
   * which doesn't move it, as the app's small controls have
   * (tap-targets.css).
   */
  @media (max-width: 30rem), (pointer: coarse) {
    .contact-detail__link {
      position: relative;
    }

    .contact-detail__link::before {
      content: "";
      position: absolute;
      top: 50%;
      left: 50%;
      width: max(100%, 44px);
      height: max(100%, 44px);
      transform: translate(-50%, -50%);
    }
  }

  .contact-detail__activity-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;

    & a {
      display: inline-flex;
      align-items: center;
      gap: 0.125rem;
      min-height: 44px;
      font-size: 0.84375rem;
      text-decoration: none;
    }

    & :global(.dusk-icon) {
      width: 0.9375rem;
      height: 0.9375rem;
    }
  }

  .contact-detail__day {
    margin: 0.75rem 0 0;
    color: var(--calm-muted);
    font-size: 0.8125rem;
    font-weight: 500;
  }

  .contact-detail__activity ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
