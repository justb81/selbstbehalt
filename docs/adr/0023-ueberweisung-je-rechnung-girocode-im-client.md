<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# ADR-0023: Das Konto steht an der Rechnung, und der GiroCode entsteht im Browser

| | |
|---|---|
| **Status** | akzeptiert |
| **Beschlossen** | PR „Überweisen mit GiroCode" |
| **Kapitel** | [`architecture.md`](../architecture.md) §5.2, §5.5, §6.1 |

## Kontext

Wer eine Rechnung in der App erfasst hat, musste sie zum Bezahlen noch einmal mit der Bank-App
scannen oder die 22 Zeichen der IBAN abtippen. Auf der Rechnung stehen IBAN und Empfänger; der
Empfänger ist oft nicht die Praxis, sondern eine Abrechnungsstelle. Eine falsche Ziffer schickt das
Geld woandershin, und eine geänderte IBAN ist das Merkmal gefälschter Rechnungen. Die Anwendung hat
keine Verbindung zu einer Bank und soll auch keine bekommen.

## Entscheidung

**Jede Rechnung trägt IBAN, Empfänger und Verwendungszweck selbst, und aus ihnen erzeugt der
Browser einen GiroCode (EPC069-12).** Die Bank-App liest ihn vom Bildschirm oder als geteiltes Bild.

- Gelesen werden die Daten im Browser aus dem erkannten Text. Übernommen wird nur eine IBAN mit
  richtigen Prüfziffern; eine verlesene wird zum Korrigieren angeboten.
- `NULL` heißt beim Empfänger „die Praxis" und beim Verwendungszweck „die Rechnungsnummer". Beide
  folgen damit einer Korrektur der Rechnung.
- Ob eine IBAN neu ist, ergibt sich aus den anderen Rechnungen. Es zählen nur **bezahlte**, sonst
  würde eine zweite gefälschte Rechnung die erste bestätigen. Bei einer bekannten Praxis mit neuer
  IBAN fragt die App nach, bevor sie den Code zeigt.
- Die Daten bleiben auch an einer eingereichten Rechnung änderbar: Mit ihnen rechnet nichts, und
  bezahlt wird oft erst danach.

## Betrachtete Alternativen

- **Die IBAN an der Praxis speichern** — eine Praxis kann über mehrere Abrechnungsstellen
  abrechnen und das Konto wechseln. Bezahlte Rechnungen zeigten dann das falsche Konto, und eine
  neue IBAN überschriebe still die alte.
- **Den aufgedruckten GiroCode abfotografieren** — viele Rechnungen haben keinen, und
  `BarcodeDetector` fehlt in Safari und Firefox.
- **`payto:`- oder Bank-Links** — keine Bank-App in Deutschland nimmt sie verlässlich an.
- **Den Code auf dem Server erzeugen** — ohne Vorteil, und der GiroCode fehlte ohne Verbindung.

## Konsequenzen

- Der Kodierer `uqr` kommt als Abhängigkeit ins Bundle. Er rechnet nur und lädt nichts nach.
- Eine bestätigte neue IBAN wird nicht gemerkt: Bis zur Zahlung fragt die App bei jedem Öffnen.
- Die Bank vergleicht den Namen des Empfängers mit dem Konto. Ein falsch gelesener Name führt dort zu
  einer Warnung; deshalb gilt der Name von der letzten Rechnung mit derselben IBAN.
- Ein geteiltes oder gesichertes Bild liegt außerhalb der Anwendung. Es enthält Empfänger, Betrag
  und Verwendungszweck, aber keine Behandlung.
- Sicherungen aus einer älteren Version lassen sich nicht mehr importieren (ADR-0015).
- Abrechnungsstellen mit Telefon und Portal können aus den Empfängern entstehen wie die Praxen
  aus den Rechnungsnamen (ADR-0022).
