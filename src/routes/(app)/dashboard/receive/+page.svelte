<svelte:options immutable={true} />

<script>
  import { onMount } from "svelte";

  import { getPrimaryName } from "#lib/dusk-domains/index.js";
  import {
    paidAtOf,
    rememberRequest,
    requestsStore,
  } from "#lib/payment-requests/index.js";
  import { networkStore, walletStore } from "#lib/stores/index.js";
  import nodeNetwork from "#lib/stores/nodeNetwork.js";
  import {
    PaymentRequests,
    Receive,
    RequestPayment,
  } from "#lib/components/index.js";
  import { ExclusiveChoice } from "@duskit/components";
  import { PageCard } from "#lib/containers/Cards/index.js";
  import { nodeBaseUrl } from "#lib/url/index.js";
  import { openProfileNames } from "#lib/wallets/index.js";

  let addressToShow = "public";
  let isMounted = false;

  /** What's asked of whoever pays, once it can be paid. */
  /** @type {{ dusk: string, link: string, lux: bigint | null, memo: string } | null} */
  let request = null;

  /**
   * Whether Request payment is open: its Copy request and Share request then
   * come first, and the address's own buttons go below it. As it opens, it
   * says so itself: open where a request was typed before.
   *
   * @type {boolean | undefined}
   */
  let isRequestOpen = undefined;

  const options = [
    { disabled: false, label: "Public", value: "public" },
    { disabled: false, label: "Shielded", value: "shielded" },
  ];

  onMount(() => {
    isMounted = true;
  });

  /**
   * Keeps what's asked in the list as it leaves the wallet: what left, or
   * what's on screen. The same request asked again isn't kept twice: one
   * paid already goes as its own link, the same one, once the person said to
   * give it out all the same, where it was pressed.
   *
   * @param {{ address: string, request: { lux?: bigint | null, memo?: string } | null }} [used]
   */
  function keepRequest(used = { address: currentAddress, request }) {
    if (used.request) {
      rememberRequest({
        lux: used.request.lux ?? null,
        memo: used.request.memo ?? "",
        network: $nodeNetwork?.name ?? "",
        to: used.address,
      });
    }
  }

  /** The verified .dusk name of the profile shown, once looked up: "" for none. */
  let verifiedName = "";

  /**
   * Takes the name a lookup gives, unless another was asked for since.
   *
   * @param {string | Promise<string>} asked
   */
  function takeName(asked) {
    verifiedName = "";
    Promise.resolve(asked).then(
      (found) => {
        if (asked === name) {
          verifiedName = found || "";
        }
      },
      () => {},
    );
  }

  /** @type {"account" | "address"} */
  $: addressProp = addressToShow === "public" ? "account" : "address";
  $: ({ currentProfile, profiles } = $walletStore);
  $: ({ networkName } = $networkStore);
  $: currentAddress = currentProfile
    ? currentProfile[addressProp].toString()
    : "";
  // The name shown with the address, looked up once the page has rendered:
  // the public account's verified primary name, which the shielded address
  // shows only if the name pays to it as well.
  $: name =
    isMounted && currentProfile
      ? getPrimaryName(
          currentProfile.account.toString(),
          networkName,
          nodeBaseUrl(),
          addressProp === "address" ? currentAddress : undefined,
        )
      : "";
  $: takeName(name);
  // When the request on screen was paid, where it's one paid already: its
  // Copy, Share and Download QR ask first, where they're pressed.
  $: paidAt = request
    ? paidAtOf($requestsStore, {
        lux: request.lux,
        memo: request.memo,
        network: $nodeNetwork?.name ?? "",
        to: currentAddress,
      })
    : null;
  // Whose a request is, as Share and Copy say it: the verified .dusk name,
  // else the name given the profile here, none for one known by its number.
  $: requestName =
    verifiedName ||
    (currentProfile
      ? ($openProfileNames[profiles.indexOf(currentProfile)] ?? "")
      : "");
</script>

<PageCard gap="medium" heading="Receive">
  <ExclusiveChoice {options} bind:value={addressToShow} />
  <Receive
    address={currentAddress}
    addressBelow={Boolean(isRequestOpen)}
    addressType={addressProp}
    {name}
    onUse={keepRequest}
    {paidAt}
    {request}
  >
    <RequestPayment
      address={currentAddress}
      bind:isOpen={isRequestOpen}
      bind:request
      onUse={keepRequest}
      {paidAt}
      {requestName}
      slot="request"
    />
    {#if currentProfile}
      <PaymentRequests
        addresses={[
          currentProfile.account.toString(),
          currentProfile.address.toString(),
        ]}
        {requestName}
      />
    {/if}
  </Receive>
</PageCard>
