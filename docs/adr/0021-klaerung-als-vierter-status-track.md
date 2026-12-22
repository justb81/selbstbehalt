<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# ADR-0021: Die Klärung mit der Praxis ist ein vierter Status-Track

| | |
|---|---|
| **Status** | akzeptiert |
| **Beschlossen** | PR „Klärung mit der Praxis" |
| **Kapitel** | [`architecture.md`](../architecture.md) §5.2, §5.5, §6.2 |

## Kontext

Die Rechnungsprüfung beanstandet Positionen, und der übliche nächste Schritt ist
eine Rückfrage bei der Praxis. Bis zur Antwort vergehen Tage bis Wochen; ohne
gespeicherten Zustand ist in Liste und Dashboard nicht zu sehen, dass noch
etwas aussteht. Die Rückfrage ist an keinen anderen Schritt gebunden: Man kann
trotz offener Frage bezahlen, und man kann nach dem Bezahlen noch fragen.

## Entscheidung

Zu den drei Tracks aus [ADR-0007](./0007-drei-abgeleitete-status-tracks.md) kommt
ein vierter, `clarification`, nach demselben Muster — Ereignisse in
`invoice_status_events`, Zustand abgeleitet:
`keine_rückfrage → in_klärung → geklärt | strittig`. Er **informiert nur**: Er
setzt keinen anderen Track voraus und sperrt keinen. Die Oberfläche lässt
Bezahlen und Einreichen zurücktreten, solange etwas offen ist („Trotzdem …").

Eine **korrigierte Rechnung ersetzt den Inhalt derselben Rechnung** (`PUT
/api/invoices/:id`), statt eine zweite anzulegen. Nummer und Betrag der
bisherigen stehen in der Notiz des `geklärt`-Ereignisses.

Der Text an die Praxis wird im Client aus den Beanstandungen erzeugt, ist
änderbar und wird **nicht gespeichert**. Die Anwendung verschickt nichts.

## Betrachtete Alternativen

- **Ein weiterer Wert im Track `review`** — Zahlung und Einreichung verlangen
  `review = geprüft`; „in Klärung" würde beides sperren, die Rechnung aus der
  Günstigerprüfung nehmen und eine Rückfrage nach der Zahlung unmöglich machen.
- **Spalten an `invoices`** (`asked_on`, `clarification`) — verliert die Historie
  wiederholter Rückfragen und widerspricht ADR-0007. Außerdem weist der
  Datenbank-Import (ADR-0015) Dateien mit abweichenden Spalten ab; eine neue
  Spalte macht ältere Backups unbrauchbar, eine geänderte View nicht.
- **Korrigierte Rechnung als eigener Datensatz** mit Verweis auf die ersetzte —
  bewahrt die alten Positionen, verlangt aber, die ersetzte Rechnung überall
  auszuschließen, wo summiert wird (`R_Y`, Vorleistungen, Statistik,
  Fälligkeiten). Eine vergessene Stelle zählt dieselbe Behandlung doppelt.

## Konsequenzen

- Liste und Dashboard filtern „in Klärung" über die View wie jeden anderen Track.
- Das DTO-Feld `status` ist `{review, clarification, payment, submission,
  asked_on, paid_on}`.
- Die Positionen der ersetzten Rechnung sind nach dem Ersetzen nicht mehr
  einsehbar.
- Ersetzen geht nur, solange die Rechnung bearbeitbar ist; nach Zahlung oder
  Einreichung müssen diese erst zurückgenommen werden.
