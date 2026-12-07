/**
 * How contacts read: their letter, their last payment and their activity
 * from the history, and when their `.dusk` name was last checked.
 */

import { nameHides } from "@dusk-network/app-core/names";

import { dayLabel, describeRow } from "#lib/activity/present.js";

/**
 * @typedef {{
 *   amount: { exact: string, text: string },
 *   day: string,
 *   verb: "Received" | "Sent",
 * }} LastPayment
 */

/**
 * The letter a contact's avatar shows: none of a name with what can't be
 * seen in it, whose first may be one.
 *
 * @param {string} name
 */
export const initialOf = (name) =>
  nameHides(name)
    ? "?"
    : (Array.from(name.trim())[0] ?? "?").toLocaleUpperCase();

/**
 * The history's rows with an address as their counterparty, newest first,
 * as the history has them.
 *
 * @param {ActivityRow[]} rows
 * @param {string} address
 * @param {import("#lib/activity/present.js").PresentContext} context
 */
export const activityWith = (rows, address, context) =>
  rows
    .map((row) => ({ presentation: describeRow(row, context), row }))
    .filter(({ presentation }) => presentation.counterparty === address);

/**
 * The last payment with each address in the history: the newest transfer
 * that went through or is on its way, sent or received.
 *
 * @param {ActivityRow[]} rows The history, newest first
 * @param {import("#lib/activity/present.js").PresentContext} context
 * @returns {Map<string, LastPayment>}
 */
export function lastPayments(rows, context) {
  /** @type {Map<string, LastPayment>} */
  const payments = new Map();

  // Of all of the history: only transfers are described.
  for (const row of rows.filter(
    ({ category }) => category === "sent" || category === "received",
  )) {
    const p = describeRow(row, context);
    const { time } = row;

    if (
      p.counterparty &&
      p.status !== "failed" &&
      time !== null &&
      !payments.has(p.counterparty)
    ) {
      payments.set(p.counterparty, {
        amount: { exact: p.amount.exact, text: p.amount.text },
        day: dayLabel(time, { locale: context.locale }),
        verb: p.category === "received" ? "Received" : "Sent",
      });
    }
  }

  return payments;
}

/**
 * @typedef {{
 *   address: string,
 *   amount: { exact: string, text: string },
 *   day: string,
 *   duskName: string | null,
 * }} PaidPerson
 */

/**
 * The people the history shows this account paid, newest first, to offer
 * as contacts: public transfers that went through or are on their way, to
 * an address that isn't a contact or one of the wallet's own.
 *
 * @param {ActivityRow[]} rows The history, newest first
 * @param {{
 *   context: import("#lib/activity/present.js").PresentContext,
 *   limit?: number,
 *   saved: Set<string>,
 * }} options `saved`: the contacts' addresses and the wallet's own
 * @returns {PaidPerson[]}
 */
export function peopleYouPaid(rows, { context, limit = 5, saved }) {
  /** @type {Map<string, PaidPerson>} */
  const people = new Map();

  // Of all of the history: only what went out is described.
  for (const row of rows.filter(({ direction }) => direction === "out")) {
    const p = describeRow(row, context);
    const { time } = row;
    const to = p.counterparty;

    if (
      p.icon === "sent" &&
      p.status !== "failed" &&
      to &&
      time !== null &&
      !saved.has(to) &&
      !people.has(to)
    ) {
      people.set(to, {
        address: to,
        amount: { exact: p.amount.exact, text: p.amount.text },
        day: dayLabel(time, { locale: context.locale }),
        duskName: row.toName ?? row.counterpartyName ?? null,
      });
    }
  }

  return [...people.values()].slice(0, limit);
}

/**
 * When a name was last checked, as "just now", "5 minutes ago" or a date.
 *
 * @param {number} at
 * @param {string} locale
 * @param {number} [now]
 */
export function checkedLabel(at, locale, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });

  if (seconds < 60) {
    return "just now";
  }

  if (seconds < 3600) {
    return relative.format(-Math.floor(seconds / 60), "minute");
  }

  if (seconds < 86_400) {
    return relative.format(-Math.floor(seconds / 3600), "hour");
  }

  return `on ${dayLabel(at, { locale, now })}`;
}

/**
 * The address a `.dusk` name points to for a contact: of the same kind as
 * the contact's, a public account or a shielded address.
 *
 * @param {Contact} contact
 * @param {DuskNameResolution} resolution
 * @returns {string | undefined}
 */
export const pointedAddress = (contact, resolution) =>
  contact.type === "address" ? resolution.address : resolution.account;
