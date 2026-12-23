// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { mailDraft, mailHref, phoneHref } from './contact-links';

describe('phoneHref', () => {
  it.each([
    ['030 / 23125-410', 'tel:03023125410'],
    ['(030) 23125 410', 'tel:03023125410'],
    ['+49 30 23125-410', 'tel:+493023125410'],
    // The bracketed zero is only dialled within the country.
    ['+49 (0)30 23125-410', 'tel:+493023125410'],
    ['0049 (0) 30 23125410', 'tel:00493023125410'],
  ])('dials %s', (phone, href) => {
    expect(phoneHref(phone)).toBe(href);
  });
});

describe('mailDraft', () => {
  const EMAIL = 'info@augenzentrum.example';

  it('hands subject and text over, line breaks included', () => {
    const { href, complete } = mailDraft(EMAIL, {
      subject: 'Rückfrage zu 100 % & mehr',
      text: 'Guten Tag,\n\nFaktor 2,3?',
    });
    expect(complete).toBe(true);
    expect(href).toBe(
      `${mailHref(EMAIL)}?subject=R%C3%BCckfrage%20zu%20100%20%25%20%26%20mehr` +
        '&body=Guten%20Tag%2C%0D%0A%0D%0AFaktor%202%2C3%3F',
    );
  });

  it('leaves out a text that the link cannot carry, and says so', () => {
    const { href, complete } = mailDraft(EMAIL, { subject: 'Frage', text: 'ä'.repeat(400) });
    expect(complete).toBe(false);
    expect(href).toBe(`mailto:${EMAIL}?subject=Frage`);
  });
});
