<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# ADR-0025: Beitrag, Selbstbehalt und Leistungen gehören zum Tarifbaustein

| | |
|---|---|
| **Status** | akzeptiert |
| **Beschlossen** | Issues #363, #365; PR „Tarifbausteine" |
| **Kapitel** | [`architecture.md`](../architecture.md) §5.2, §5.4, §5.5, §8.4, §8.5 |

## Kontext

Eine versicherte Person hatte genau einen Tarif, einen Beitrag und einen Selbstbehalt. Ein
Versicherungsschein nennt aber mehrere Teile, etwa Kranken, Pflege und Ausland, jeden mit eigenem
Beitrag und manchen ohne Selbstbehalt. Eine Zahnrechnung verbrauchte so rechnerisch einen
Selbstbehalt, den sie nie berührt. Außerdem ändern sich die Beiträge fast jedes Jahr, und ein
überschriebener Beitrag macht jede Rechnung über frühere Jahre falsch.

## Entscheidung

**Unter der versicherten Person liegen Tarifbausteine (`tariff_components`); Beitrag, Selbstbehalt
und Leistungen gehören zu ihnen.** Die Beitragsrückerstattung bleibt bei der versicherten Person,
weil eine Staffel alle Bausteine gemeinsam betrifft.

- Der Beitrag ist ein Verlauf aus Einträgen mit Beginn. Jedes Leistungsjahr rechnet mit dem Beitrag,
  der an seinem Ende galt.
- Eine Position gehört zu dem Baustein, in dessen Leistungen ihr Leistungsbereich steht, sonst zum
  ersten. Rechnungen nennen keinen Baustein.
- Je Baustein sagt `bre_relevant`, ob er für die Rückerstattung zählt. Ist es aus, erhöht sein
  Beitrag sie nicht, und seine Auszahlung beendet die leistungsfreie Zeit nicht.
- Das Beitragsschreiben der Kasse wird je Vertrag in einem Zug eingetragen.

## Betrachtete Alternativen

- **Je Baustein ein eigener Vertrag** — ging schon bisher, verteilt aber Beiträge und
  Rückerstattung auf Verträge, die es nicht gibt.
- **Die Rückerstattung ebenfalls am Baustein** — die Staffel einer Person bricht für alle Bausteine
  gemeinsam; zwei Staffeln müssten sich gegenseitig zurücksetzen.
- **Der Baustein als Angabe an der Rechnung** — eine Rechnung kann mehrere treffen, und die Kasse
  teilt selbst zu. Der Leistungsbereich ist schon bekannt.
- **Der Beitragsverlauf als eigene Tabelle** — er wird nur mit seinem Baustein gelesen und als
  Ganzes geschrieben, wie die Staffel der Rückerstattung.
- **Auch Selbstbehalt und Leistungen mit Verlauf** — sie ändern sich selten; der Aufwand träfe jede
  Eingabe.

## Konsequenzen

- Wer wissen will, wessen Selbstbehalt gilt, fragt `componentFor`, in Frontend und Backend.
- Zwei Bausteine einer Person dürfen nicht denselben Leistungsbereich haben.
- Fehlen einem Baustein, der Rechnungen bezahlt, die Leistungen, ist die Erstattung unbekannt, nicht 0.
- Die Migration macht aus jedem bisherigen Tarif genau einen Baustein, dessen Beitrag ab
  Versicherungsbeginn gilt: `kranken`, bei einem Zusatztarif `zahn` oder `sonstiges`. Weitere
  Bausteine und frühere Beiträge trägt man nach.
- Sicherungen aus einer älteren Version lehnt der Import ab, weil die Spalten nicht mehr passen.
- Ein Wechsel des Selbstbehalts gilt rückwirkend für alle Jahre (§11.1).
