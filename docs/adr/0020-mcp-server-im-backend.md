<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# ADR-0020: Der MCP-Server ist eine Route des Backends und darf Rechnungen prüfen

| | |
|---|---|
| **Status** | akzeptiert |
| **Beschlossen** | Issue #212 |
| **Kapitel** | [`architecture.md`](../architecture.md) §5.4, §7.3 |

## Kontext

KI-Agenten sollen die REST-API nutzen und Positions- und Rechnungsdaten prüfen
können. [ADR-0001](./0001-ocr-und-regelpruefung-im-client.md) verortet Erkennung
und Regelprüfung im Client; ein Agent hat aber keinen Browser, in dem die
Prüfung liefe.

## Entscheidung

Das Backend bietet unter `/api/mcp` einen zustandslosen MCP-Server (Streamable
HTTP), standardmäßig abgeschaltet und mit eigenem Schlüssel. Die Werkzeuge rufen
die REST-Routen im selben Prozess auf. Als einzige Domänenlogik kommt
`check_invoice` hinzu: die deterministische Regelprüfung aus dem neuen Paket
`packages/fee-rules`, das auch die Client-Engine benutzt. Das engt ADR-0001 ein:
Erkennung bleibt ausschließlich im Client, die Regelprüfung darf zusätzlich auf
Anfrage eines MCP-Clients auf dem Server laufen.

## Betrachtete Alternativen

- **Lokaler stdio-Server** — müsste auf jedem Rechner installiert werden und
  erreicht gehostete Clients nicht.
- **Eigener Container** — zweiter Prozess und zweiter Datenbankzugriff (oder ein
  HTTP-Umweg) auf Hardware mit 128–256 MB.
- **Werkzeuge direkt auf Drizzle** — verdoppelte Validierung, Bearbeitungssperre
  und Statusableitung.
- **OAuth 2.1** — nötig für die Gemini-App; deutlich mehr Angriffsfläche, als
  Clients mit statischem Schlüssel brauchen. Zurückgestellt.

## Konsequenzen

- Die Gebührentabellen liegen auch im Backend-Image; geladen werden sie erst bei
  der ersten Prüfung.
- Ein verbundener Agent liest Gesundheitsdaten und gibt sie an den Anbieter
  seines Modells weiter. Das ist eine Entscheidung des Betreibers, der MCP
  einschaltet; der Server selbst bleibt ohne KI und ohne ausgehende Aufrufe.
- Erstattung und Günstigerprüfung bleiben im Client.
- Neue REST-Endpunkte brauchen ein Werkzeug in `apps/backend/src/mcp/tools.ts`.
