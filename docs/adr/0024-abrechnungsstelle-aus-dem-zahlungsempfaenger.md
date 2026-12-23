<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# ADR-0024: Abrechnungsstellen entstehen aus dem Empfänger der Rechnung

| | |
|---|---|
| **Status** | akzeptiert |
| **Beschlossen** | PR „Abrechnungsstellen" |
| **Kapitel** | [`architecture.md`](../architecture.md) §5.2, §5.4, §5.5 |

## Kontext

Viele Praxen lassen eine Abrechnungsstelle kassieren. Fragen zu Zahlung, Mahnung oder PDF gehen
dann an sie und nicht an die Praxis, und wenige Stellen decken die meisten Rechnungen ab. Bisher
stand sie nur als Text im Empfänger der Überweisung (ADR-0023); für Telefon und Kundenportal gab es
keinen Ort. Der Empfänger ist aber nicht immer eine Abrechnungsstelle: Oft ist es der Arzt selbst
oder die Praxis in anderer Schreibweise.

## Entscheidung

**Nennt eine Rechnung einen Empfänger, der nicht die Praxis selbst ist, gehört sie zu einer
Abrechnungsstelle (`billing_services`); der Name findet sie oder legt sie an.** Das macht der Server
beim Speichern, wie bei den Praxen (ADR-0022).

- Die Praxis selbst ist, wer ihr ähnlich heißt oder ein Arzt ohne Rechtsform ist.
- Ein Konto hat einen Inhaber: Ein anderer Name zur selben IBAN berichtigt den bisherigen, auf allen
  ihren Rechnungen. Eine Rückfrage wie bei den Praxen braucht es deshalb nicht.
- `invoices.payee_name` bleibt und ist bei einer verknüpften Rechnung immer der Name der
  Abrechnungsstelle. Die IBAN bleibt eine Kopie je Rechnung.
- Als Konto der Abrechnungsstelle zeigt die App nur, wohin schon überwiesen wurde.

## Betrachtete Alternativen

- **Die Praxen um eine Art „Abrechnungsstelle" erweitern** — eine Rechnung hätte dann zwei Praxen,
  und Summen je Praxis, Art und Schreibweisen müssten sie überall ausnehmen.
- **Die Abrechnungsstelle an der Praxis festhalten** — eine Praxis kann sie wechseln oder mehrere
  nutzen. An der Rechnung steht, welche es war; die Seite der Praxis leitet es daraus ab.
- **Erst ab zwei Praxen als Abrechnungsstelle führen** — die erste Rechnung hätte keinen Ort für
  Telefon und Portal, gerade wenn man beides nachschlägt.
- **Von Hand anlegen** — eine Liste, die man pflegen muss, bevor sie etwas nützt.

## Konsequenzen

- Ein Kontoinhaber ohne Titel und Rechtsform („Max Muster") gilt als Abrechnungsstelle, auch wenn er
  der Arzt ist. Das stört wenig: Er steht dann als Empfänger bei seiner einen Praxis.
- Die Migration legt je vorhandenem Empfänger eine an, ohne diese Unterscheidung. Beim nächsten
  Speichern der Rechnung wird sie nachgeholt.
- Wer `payee_name` schreibt, geht über `apps/backend/src/lib/billing-services.ts`.
- Eine Abrechnungsstelle ohne Rechnungen und ohne Eintragungen verschwindet wieder.
- Sicherungen aus einer älteren Version lassen sich nicht mehr importieren (ADR-0015).
- Erkennungsvorlagen und ein Abruf von PDFs können an der Abrechnungsstelle hängen.
