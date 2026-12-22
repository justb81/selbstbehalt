// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// German display names for the invoice lifecycle and the submission channel.

import type { InvoiceStatusEventValue, StatusTrack, SubmissionChannel } from '../enums.js';

/** Display names for every status value of the four tracks. */
export const INVOICE_STATUS_LABELS: Record<InvoiceStatusEventValue, string> = {
  neu: 'Neu',
  geprüft: 'Geprüft',
  keine_rückfrage: 'Keine Rückfrage',
  in_klärung: 'In Klärung',
  geklärt: 'Geklärt',
  strittig: 'Strittig',
  offen: 'Offen',
  bezahlt: 'Bezahlt',
  nicht_eingereicht: 'Nicht eingereicht',
  eingereicht: 'Eingereicht',
  erstattet: 'Erstattet',
};

/** Display names for the lifecycle tracks (`statusTrackValues`). */
export const STATUS_TRACK_LABELS: Record<StatusTrack, string> = {
  review: 'Prüfung',
  clarification: 'Klärung',
  payment: 'Zahlung',
  submission: 'Einreichung',
};

/** Display names for the submission channels (`submissionChannelValues`). */
export const SUBMISSION_CHANNEL_LABELS: Record<SubmissionChannel, string> = {
  app: 'App',
  post: 'Post',
  email: 'E-Mail',
};
