<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# ADR-0022: Praxen entstehen aus den Rechnungen, und nur der gleiche Name verknüpft

| | |
|---|---|
| **Status** | akzeptiert |
| **Beschlossen** | Issue #361 |
| **Kapitel** | [`architecture.md`](../architecture.md) §5.2, §5.4, §5.5, §6.1 |

## Kontext

Der Name der Praxis war Freitext an der Rechnung, und meist liest ihn die Texterkennung. Dieselbe
Praxis stand deshalb in mehreren Schreibweisen da: Summen je Praxis stimmten nicht, die Art
der Praxis war jedes Mal neu zu setzen, und für Telefon oder E-Mail gab es keinen Ort. Eine
Liste, die man vor dem Erfassen pflegen muss, passt nicht zu einer einzelnen Rechnung vom
Notdienst. Zwei Praxen können fast gleich heißen; eine falsche Verknüpfung fällt kaum auf.

## Entscheidung

**Jede Rechnung gehört zu einer Praxis (`providers`), und der Name auf der Rechnung findet sie
oder legt sie an.** Das macht der Server beim Speichern, in einer Transaktion mit der Rechnung.

- Verknüpft wird nur bei gleichem Namen (ohne Groß-/Kleinschreibung, Satzzeichen, Akzente und
  Umlautschreibung) oder bei einer **gelernten Schreibweise** (`provider_aliases`). Alles, was nur
  ähnlich klingt, ist eine Frage an den Nutzer.
- `invoices.provider_name` bleibt und ist immer gleich dem Namen der Praxis. Umbenennen ändert
  alle ihre Rechnungen.
- `invoices.provider_type` bleibt je Rechnung, denn damit rechnet die Erstattung. Der Wert an der
  Praxis ist nur die Vorbelegung der nächsten Rechnung.
- Eine verlesene Schreibweise wird gelernt, ein völlig anderer Name nicht: Er ist oft der
  Briefkopf einer Abrechnungsstelle, die für viele Praxen schreibt.

## Betrachtete Alternativen

- **Nur Vorschläge aus bisherigen Namen**, ohne eigene Tabelle — spart das Tippen, gibt der Praxis
  aber keine Identität, an der Kontakt und Schreibweisen hängen können.
- **Verknüpfung freiwillig, Anlegen als Einstellung** — jede Auswertung müsste mit verknüpften und
  freien Rechnungen umgehen, und wer die Einstellung nicht findet, hat nichts davon.
- **Der alte Name bleibt nach dem Umbenennen auf den Rechnungen stehen** — bewahrt, was gelesen
  wurde. Meist wurde aber verlesen, und die Liste zeigte dieselbe Praxis weiter unter zwei Namen.
- **Ähnliche Namen selbst zusammenfassen**, bei der Migration oder beim Speichern — liegt bei
  „Dr. Müller" und „Dr. Möller" irgendwann falsch, und wieder trennen ist mühsam.

## Konsequenzen

- Niemand legt Praxen an. Eine, die ihre letzte Rechnung verliert und über die nichts eingetragen
  ist, verschwindet wieder.
- Die Migration legt je vorhandenem Namen eine Praxis an. Doppelte legt der Nutzer zusammen
  („Praxis ändern" mit dem Namen der anderen).
- Wer `provider_name` schreibt, geht über `apps/backend/src/lib/providers.ts`; sonst laufen
  Rechnung und Praxis auseinander.
- Sicherungen aus einer älteren Version lassen sich nicht mehr importieren, weil der Import
  (ADR-0015) abweichende Spalten abweist.
- Abrechnungsstellen, Erkennungsvorlagen und ein Abruf von PDFs haben mit der Praxis einen Ort,
  an dem sie hängen können.
