<script>
  import { afterNavigate } from "$app/navigation";
  import { nameHides } from "@dusk-network/app-core/names";
  import { searchKey } from "@dusk-network/app-core/text";
  import { createEventDispatcher } from "svelte";
  import {
    mdiAccountPlusOutline,
    mdiAlertCircleOutline,
    mdiCheckCircleOutline,
    mdiMagnify,
    mdiSendOutline,
  } from "@mdi/js";
  import { AnchorButton, Button, Icon } from "@duskit/components";
  import { BalanceValue, SectionHead } from "#lib/components/index.js";
  import { sidePanel } from "#lib/dusk/motion/index.js";
  import {
    alikeContacts,
    contactNameText,
    removeContact,
  } from "#lib/contacts/index.js";
  import { historyDuskNames, shortAddress } from "#lib/activity/present.js";
  import { contactHas } from "#lib/containers/Shell/search.js";
  import { addBasePath, pageTitle } from "#lib/navigation/index.js";

  import ContactDetail from "./ContactDetail.svelte";
  import ContactForm from "./ContactForm.svelte";
  import { initialOf, lastPayments, peopleYouPaid } from "./contactPresent";

  /** @type {Contact[]} */
  export let contacts;

  /** @type {ActivityRow[]} */
  export let rows;

  /**
   * The verified .dusk names of contacts' accounts, looked up for them, by
   * account: what History names them by too.
   *
   * @type {Map<string, string | null>}
   */
  export let names = new Map();

  /** @type {string} */
  export let locale;

  /**
   * The contact open, "new" for the form of a new one, or null.
   *
   * @type {string | null}
   */
  export let selected = null;

  /** Whether the open contact is being changed. */
  export let editing = false;

  /** @type {(name: string) => Promise<DuskNameResolution>} */
  export let resolveName;

  /** The wallet's own accounts and addresses, never offered as contacts. */
  /** @type {string[]} */
  export let own = [];

  /** The profiles here, of every wallet, by name: no contact takes one's. */
  /** @type {{ address: string, name: string }[]} */
  export let profiles = [];

  const dispatch = createEventDispatcher();

  let query = "";

  /** What a new contact starts with: a person from the history. */
  /** @type {{ name: string, recipient: string } | null} */
  let prefill = null;

  /**
   * Whether the panel shows, until it's gone: the list keeps its room while
   * it fades out.
   */
  let isPanelShown = false;

  /**
   * @param {string | null} id
   * @param {boolean} [edit]
   */
  const select = (id, edit = false) => dispatch("select", { edit, id });

  /**
   * The row to give the focus back to as the step closing a contact ends:
   * going back through the browser's history takes it away.
   *
   * @type {HTMLElement | null}
   */
  let focusBack = null;

  afterNavigate(() => {
    focusBack?.focus();
    focusBack = null;
  });

  /**
   * Closes the contact shown, and gives the focus back to its row.
   *
   * @param {string} id
   */
  function closeDetail(id) {
    select(null);
    focusBack = document.querySelector(`.contacts__open[data-contact="${id}"]`);
    focusBack?.focus();
  }

  /** @param {Contact} contact */
  const sendHref = (contact) =>
    addBasePath(`/dashboard/send?to=${encodeURIComponent(contact.address)}`);

  // The .dusk names History names addresses by, and those looked up for
  // the contacts: a contact saved without one is known by it too.
  $: duskNames = new Map([
    .../** @type {[string, string][]} */ (
      [...names].filter(([, name]) => name)
    ),
    ...historyDuskNames(rows),
  ]);
  // Whatever their accents and case, as the search finds them, and those
  // whose names look like it.
  $: q = searchKey(query);
  $: shown = q
    ? contacts.filter((contact) => contactHas(contact, query, duskNames))
    : contacts;
  // Whose names look like another's: each said so, with its address.
  $: alike = alikeContacts(contacts, profiles);
  $: payments = lastPayments(rows, { locale });
  $: paid = contacts.length
    ? []
    : peopleYouPaid(rows, { context: { locale }, saved: new Set(own) });
  $: open = contacts.find((contact) => contact.id === selected) ?? null;
  $: panel =
    selected === "new" ? "new" : open ? (editing ? "edit" : "detail") : null;
  $: if (panel) {
    isPanelShown = true;
  }
</script>

<div class="contacts" class:contacts--open={isPanelShown}>
  <section aria-labelledby="contacts-title" class="contacts__main">
    <header class="contacts__header">
      <h1 class="contacts__title" id="contacts-title" use:pageTitle>
        Contacts
      </h1>
      <Button
        icon={{ path: mdiAccountPlusOutline }}
        on:click={() => select("new")}
        text="New contact"
        variant="primary"
      />
    </header>
    <p class="contacts__note">Kept in this browser only.</p>

    {#if contacts.length}
      <label class="contacts__search">
        <Icon path={mdiMagnify} />
        <input
          aria-label="Search contacts"
          bind:value={query}
          placeholder="Search names or addresses"
          type="search"
        />
      </label>
    {/if}

    {#if !contacts.length}
      <p class="contacts__empty">No contacts yet.</p>
      {#if paid.length}
        <section aria-labelledby="contacts-paid" class="contacts__paid">
          <SectionHead className="contacts__paid-title" id="contacts-paid"
            >Paid before</SectionHead
          >
          <ul>
            {#each paid as person (person.address)}
              {@const who = person.duskName ?? shortAddress(person.address)}
              <li class="contacts__person">
                <span aria-hidden="true" class="contacts__avatar"
                  >{initialOf(who)}</span
                >
                <span class="contacts__who">
                  <span class="contacts__name" title={person.address}
                    >{who}</span
                  >
                  <span class="contacts__sub"
                    >Sent <BalanceValue
                      exact={person.amount.exact}
                      value={person.amount.text}
                    /> DUSK · {person.day}</span
                  >
                </span>
                <Button
                  aria-label="Save {who} to contacts"
                  on:click={() => {
                    prefill = {
                      name: "",
                      recipient: person.duskName ?? person.address,
                    };
                    select("new");
                  }}
                  size="small"
                  text="Save"
                  variant="secondary"
                />
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {:else if !shown.length}
      <p class="contacts__empty">No contact has "{query.trim()}".</p>
    {:else}
      <table class="contacts__table">
        <thead>
          <tr>
            <th class="ledger-label" scope="col">Name</th>
            <th class="contacts__col-dusk ledger-label" scope="col"
              >.dusk name</th
            >
            <th class="contacts__col-type ledger-label" scope="col">Type</th>
            <th class="contacts__col-address ledger-label" scope="col"
              >Address</th
            >
            <th class="contacts__col-last ledger-label" scope="col"
              >Last activity</th
            >
            <th class="contacts__col-send" scope="col"
              ><span class="sr-only">Send</span></th
            >
          </tr>
        </thead>
        <tbody>
          {#each shown as contact (contact.id)}
            {@const last = payments.get(contact.address)}
            <tr
              class="contacts__row"
              class:contacts__row--selected={contact.id === selected}
            >
              <td>
                <button
                  aria-expanded={contact.id === selected}
                  class="contacts__open"
                  data-contact={contact.id}
                  on:click={() =>
                    select(contact.id === selected ? null : contact.id)}
                  type="button"
                >
                  <span aria-hidden="true" class="contacts__avatar"
                    >{initialOf(contact.name)}</span
                  >
                  <span class="contacts__who">
                    <span class="contacts__name"
                      >{contactNameText(contact.name)}</span
                    >
                    {#if nameHides(contact.name)}
                      <span class="contacts__hidden"
                        >Its name has hidden characters</span
                      >
                    {/if}
                    {#if alike.has(contact.address)}
                      <span class="contacts__alike"
                        >{shortAddress(contact.address)} · name looks like another</span
                      >
                    {/if}
                    <span class="contacts__sub">
                      {#if last}
                        {last.verb}
                        <BalanceValue
                          exact={last.amount.exact}
                          value={last.amount.text}
                        /> DUSK · {last.day}
                      {:else}
                        {contact.duskName ??
                          duskNames.get(contact.address) ??
                          shortAddress(contact.address)}
                      {/if}
                    </span>
                  </span>
                </button>
              </td>
              <td class="contacts__col-dusk">
                {#if contact.duskName}
                  <span class="contacts__dusk"
                    >{contact.duskName}
                    {#if contact.movedTo !== undefined}
                      <span
                        class="contacts__moved"
                        title="Points to another address now"
                        ><Icon path={mdiAlertCircleOutline} />moved</span
                      >
                    {:else if contact.checkedAt}
                      <span
                        class="contacts__checked"
                        title="Pointed to this address when last checked"
                        ><Icon path={mdiCheckCircleOutline} /></span
                      >
                    {/if}</span
                  >
                {:else if duskNames.has(contact.address)}
                  <!-- Its address's, as History names it. -->
                  <span class="contacts__dusk"
                    >{duskNames.get(contact.address)}</span
                  >
                {:else}
                  <span aria-label="None">—</span>
                {/if}
              </td>
              <td class="contacts__col-type">
                <span class="contacts__badge"
                  >{contact.type === "address" ? "Shielded" : "Public"}</span
                >
              </td>
              <td class="contacts__col-address">
                <code title={contact.address}
                  >{shortAddress(contact.address)}</code
                >
              </td>
              <td class="contacts__col-last">
                {#if last}
                  {last.verb}
                  <BalanceValue
                    exact={last.amount.exact}
                    value={last.amount.text}
                  /> DUSK · {last.day}
                {:else}
                  <span aria-label="None">—</span>
                {/if}
              </td>
              <td class="contacts__col-send">
                <AnchorButton
                  aria-label="Send to {contactNameText(contact.name)}"
                  href={sendHref(contact)}
                  icon={{ path: mdiSendOutline }}
                  size="small"
                  text="Send"
                  variant="secondary"
                />
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </section>

  <!-- One panel, which fades in and out; what it shows changes in place. -->
  {#if panel}
    <div
      class="contacts__panel"
      on:outroend={() => {
        isPanelShown = Boolean(panel);
      }}
      transition:sidePanel={{ open: Boolean(panel) }}
    >
      {#if panel === "new"}
        <ContactForm
          on:cancel={() => {
            prefill = null;
            select(null);
          }}
          on:saved={(event) => {
            prefill = null;
            select(event.detail.id);
          }}
          {own}
          {profiles}
          {prefill}
          {resolveName}
        />
      {:else if panel === "edit" && open}
        {#key open.id}
          <ContactForm
            contact={open}
            on:cancel={() => select(open?.id ?? null)}
            on:delete={(event) => {
              removeContact(event.detail.id);
              select(null);
            }}
            on:saved={(event) => select(event.detail.id)}
            {own}
            {profiles}
            {resolveName}
          />
        {/key}
      {:else if open}
        <ContactDetail
          contact={open}
          {locale}
          on:close={() => closeDetail(open?.id ?? "")}
          on:edit={() => select(open?.id ?? null, true)}
          {resolveName}
          {rows}
        />
      {/if}
    </div>
  {/if}
</div>

<style lang="postcss">
  .contacts {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    flex: 1;
    width: 100%;

    &--open {
      grid-template-columns: minmax(0, 1fr) 28rem;
    }
  }

  .contacts__main {
    min-width: 0;
    padding: 2.25rem 3rem 3rem;
  }

  .contacts__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;

    /* Centred on the title, without making its row taller: the title sits
       where every page's does. */
    & > :global(.dusk-button) {
      margin-block: -0.4rem;
    }
  }

  .contacts__title {
    font-size: 1.75rem;
    font-weight: 500;
    letter-spacing: -0.01em;
    line-height: 1.15;
  }

  .contacts__note {
    margin-top: 0.375rem;
    color: var(--calm-muted);
    font-size: 0.84375rem;
  }

  .contacts__search {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 28rem;
    height: 2.75rem;
    margin: 1.25rem 0 0.75rem;
    padding: 0 0.875rem;
    border: 1px solid var(--calm-field-edge);
    border-radius: 0.75rem;
    background: var(--calm-field);
    color: var(--calm-muted);

    &:focus-within {
      border-color: var(--calm-focus);
      box-shadow: 0 0 0 2px var(--focus-ring-color);
    }

    & :global(.dusk-icon) {
      width: 1.125rem;
      height: 1.125rem;
    }

    & input {
      all: unset;
      flex: 1;
      min-width: 0;
      color: var(--calm-text);
      font-size: 0.9375rem;
    }

    &:focus-within {
      outline: 2px solid var(--calm-focus);
    }
  }

  .contacts__empty {
    margin-top: 2rem;
    color: var(--calm-muted);
  }

  .contacts__table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;

    & th {
      padding: 0.625rem 0.75rem;
      border-bottom: 1px solid var(--calm-line2);
      color: var(--calm-muted);
      text-align: left;
    }

    & td {
      padding: 0.5rem 0.75rem;
      border-bottom: 1px solid var(--calm-line);
      vertical-align: middle;
    }
  }

  .contacts__row--selected {
    background: var(--calm-s1);
  }

  .contacts__open {
    all: unset;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 44px;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--calm-focus);
      outline-offset: 2px;
      border-radius: 0.5rem;
    }
  }

  .contacts__avatar {
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 50%;
    background: var(--calm-s2);
    font-weight: 500;
  }

  .contacts__who {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .contacts__name {
    font-weight: 500;
    overflow-wrap: anywhere;
  }

  .contacts__hidden {
    color: var(--calm-danger);
    font-size: 0.8125rem;
  }

  /* As History marks it. */
  .contacts__alike {
    color: var(--calm-pending);
    font-size: 0.8125rem;
  }

  .contacts__sub {
    display: none;
    color: var(--calm-muted);
    font-size: 0.8125rem;
  }

  .contacts__dusk {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
  }

  .contacts__moved {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--calm-pending);
    font-size: 0.8125rem;
  }

  .contacts__moved :global(.dusk-icon) {
    width: 1rem;
    height: 1rem;
  }

  .contacts__paid {
    margin-top: 1.5rem;

    & ul {
      display: flex;
      flex-direction: column;
      margin: 0;
      padding: 0;
      list-style: none;
    }
  }

  .contacts__paid :global(.contacts__paid-title) {
    margin: 0 0 0.5rem;
  }

  .contacts__person {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.5rem;
    border-top: 1px solid var(--calm-line);

    & .contacts__who {
      flex: 1 1 auto;
      min-width: 0;
    }
  }

  .contacts__checked :global(.dusk-icon) {
    width: 1rem;
    height: 1rem;
    color: var(--calm-online);
  }

  .contacts__badge {
    padding: 0.125rem 0.5rem;
    border-radius: 999px;
    background: var(--calm-s2);
    font-size: 0.78125rem;
  }

  .contacts__col-address code {
    color: var(--calm-muted);
    font-family: var(--code-font-family);
    font-size: 0.8125rem;
    white-space: nowrap;
  }

  /* With a contact open beside it, the list leaves its kind and address to
     the panel on all but wide screens. */
  @media (max-width: 89.99rem) {
    .contacts--open .contacts__col-type,
    .contacts--open .contacts__col-address {
      display: none;
    }
  }

  .contacts__col-send {
    text-align: right;
  }

  .contacts__panel {
    position: sticky;
    top: var(--header-height);
    align-self: start;
    height: calc(100vh - var(--header-height));
    overflow-y: auto;
    border-left: 1px solid var(--calm-line2);
    background: var(--calm-panel);
  }

  /* The title as high as Staking's, at each width. */
  @media (max-width: 79.99rem) {
    .contacts__main {
      padding-top: 2rem;
    }
  }

  /* Narrow screens: the panel over the list, as a page of its own. */
  @media (max-width: 63.99rem) {
    .contacts--open {
      grid-template-columns: minmax(0, 1fr);
    }

    /* Above a phone's keyboard, so that the form's buttons can be reached. */
    .contacts__panel {
      position: fixed;
      inset: var(--header-height) 0 var(--keyboard-inset, 0px);
      align-self: stretch;
      z-index: 11;
      height: auto;
      border-left: 0 none;
    }

    .contacts__main {
      padding: 1.75rem 1.5rem 2rem;
    }

    .contacts__col-type,
    .contacts__col-address {
      display: none;
    }
  }

  /* Phones: the name with its last payment, and Send. */
  @media (max-width: 47.99rem) {
    .contacts__main {
      padding: 1rem 1rem 1.5rem;
    }

    .contacts__col-dusk,
    .contacts__col-last {
      display: none;
    }

    /* Still read out, not shown. */
    .contacts__table thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .contacts__sub {
      display: block;
    }

    .contacts__table td {
      padding: 0.5rem 0.25rem;
    }
  }
</style>
