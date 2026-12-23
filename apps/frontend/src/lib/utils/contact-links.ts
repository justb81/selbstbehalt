// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Links that reach a practice or a billing service through the phone, the mail app or the
// browser of the device (docs/architecture.md §5.2). The app itself never calls or sends
// anything.

/**
 * Windows passes a link on to the mail app only up to a little over 2000 characters and
 * drops a longer one without a word.
 */
const MAX_LINK_LENGTH = 2000;

/** `+49 (0)30 123` is dialled without the `0`, which only counts within the country. */
export function phoneHref(phone: string): string {
  const number = phone.trim().replace(/^((?:\+|00)[^(]*)\(0\)/, '$1');
  return `tel:${number.replace(/[^\d+]/g, '')}`;
}

export const mailHref = (email: string): string => `mailto:${email}`;

/** What someone types into an address bar, as a full address. */
export function webAddress(text: string): string {
  const address = text.trim();
  return /^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : `https://${address}`;
}

/** A web address without what only the browser needs. */
export const shownAddress = (url: string): string =>
  url.replace(/^https?:\/\//i, '').replace(/\/$/, '');

/** A mail with subject and text; `complete` is `false` when the text had to stay out. */
export function mailDraft(
  email: string,
  { subject, text }: { subject: string; text: string },
): { href: string; complete: boolean } {
  const withSubject = `${mailHref(email)}?subject=${encodeURIComponent(subject)}`;
  // RFC 6068 wants CRLF for a line break.
  const href = `${withSubject}&body=${encodeURIComponent(text.replace(/\r?\n/g, '\r\n'))}`;
  const complete = href.length <= MAX_LINK_LENGTH;
  return { href: complete ? href : withSubject, complete };
}
