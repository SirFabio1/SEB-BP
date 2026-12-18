# SEB-BP

Firefox-Add-on, das gegenüber einer Moodle-Instanz den Handshake des Safe Exam
Browsers nachbaut. Firefox mit Manifest V2, ausschließlich für Firefox.

Freizeitprojekt. Unfertig. Kein offizieller SEB, kein Fork davon.

---


**Es tut so, als wäre es der Safe Exam Browser — ist es aber nicht.**

Moodle prüft bei einem geschützten Quiz im Grunde nur drei Dinge: ob im
User-Agent `SEB` steht, ob der ConfigKey zur Konfiguration passt und ob der
Request-Hash stimmt. Das Add-on erfüllt genau diese Prüfungen. Alles, was
danach kommt, findet nicht statt. Für Moodle sieht es aus wie ein zugelassener
SEB, auf dem Rechner läuft aber ein ganz normaler Firefox mit einem Add-on.

Der Nachbau reicht genau so weit, wie Moodle hinschaut. Nicht weiter.

---

## Was tatsächlich nachgebaut wird

Nur die Prüfkette, an der der Zugang hängt:

- **User-Agent** — Firefox wird auf `... SEB/3.10.3.960` umgeschrieben, damit
  `is_using_seb()` in `quizaccess_seb` anschlägt.
- **ConfigKey** — die Konfiguration aus dem Popup wird mit dem PHP-Serializer
  von Moodle (`property_list::to_json()`) kanonisiert, inklusive
  Backslash-Platzhalter, ISO-Datum und `ksort`-Tiebreak, und dann als
  `sha256($FULLME . $key)` gegen den Erwartungswert gebildet.
- **Request-Hash** — `X-SafeExamBrowser-RequestHash` pro Request.
- **Browser-Exam-Key (BEK)** — Ableitung aus ConfigKey, `examKeySalt` und dem
  Integrity-Salt des jeweiligen BEK-Profils, damit
  `validate_browser_exam_keys()` durchläuft.
- **Konfigurationsabruf** — `config.php?cmid=...` wird gezogen, wenn Moodle
  `autoreconfigureseb` setzt.
- **`sebs://`-Links** — werden abgefangen, damit der "SEB starten"-Knopf nicht
  ins Leere führt.

Der BEK-Katalog liegt eingebettet im Add-on (`bek/`) und stammt aus den
veröffentlichten BEK-Profilen von OEB, mit SHA-256-Verifikation beim Einbau.

---


Alles, was den SEB als Prüfungsumgebung ausmacht, fehlt:

- Kein Kiosk-Modus, kein eigener Fensterrahmen, keine Sperre des Systems
- Keine Tastensperren (Alt+Tab, Win, F-Tasten, Kontextmenü)
- Kein Prozessschutz, keine Überwachung laufender Anwendungen
- Keine Bildschirm-/Monitor-Erkennung, kein WLAN-Check
- Keine Zwischenablage-Sperre
- Keine Vollbildsperre — Vollbild ist normales Browser-Vollbild (F11) und
  jederzeit verlassbar
- Keine Zertifikatsprüfung, keine Signaturprüfung der Konfiguration
- Keine Versionsgleichheit mit dem echten SEB
- Kein echtes Laden von `.seb`-Dateien, nur der JSON-Nachbau der Properties

Ein zweiter Tab, ein Fenster daneben oder ein Blick in die DevTools ist
jederzeit möglich.

---

## Die Oberfläche weicht vom Original ab

Das Popup und die Taskbar sehen nicht aus wie der SEB. Sie sind ein eigener
Nachbau im Design von OEB, nicht des Originals:

- **Popup** — eigenes Farbschema (`#137568` / `#f4f6f7`), 520 px breit,
  Toggle-Switches. Der SEB hat kein Popup, er hat einen Startdialog.
- **Taskbar** — ein HTML-`iframe` über dem Seiteninhalt, keine native
  Titelleiste. Die Höhe hängt an einer CSS-Variable (`--seb-taskbar-height`),
  die Position ist fest verdrahtet.
- **Uhr** — läuft im iframe per JavaScript, nicht in der Betriebssystemleiste.
- **Symbole** — nachgezeichnet, keine Original-Assets.
- **Schrift und Abstände** — frei gewählt, nicht aus dem SEB übernommen.
- **Farben und Rundungen** — an OEB angelehnt, nicht an den SEB.


---

## Status

Die Prüfkette läuft: Der Handshake wird gebaut, der Zugang zu geschützten
Quizzen funktioniert im Grundfall. `invalidkeys` ist behoben.

Unfertig bleibt trotzdem genug:

- [ ] Selbsttest, der den scheiternden Prüfschritt benennt
- [ ] Golden Vectors für den Serializer als Testfälle
- [ ] Taskbar-Höhe und -Position anpassbar machen
- [ ] Fehlerbehandlung beim BEK-Abgleich
- [ ] Rückmeldung im Popup, welcher Schritt gerade läuft

Solange die Liste nicht leer ist: als Baustelle behandeln, nicht als Werkzeug.

---

## Installation (temporär)

1. `about:debugging#/runtime/this-firefox` öffnen
2. "Temporäres Add-on laden"
3. `manifest.json` aus dem Projektordner auswählen
4. Popup über das Symbol öffnen, Konfiguration und BEK-Version eintragen,
   speichern
5. Quizseite neu laden

Temporär geladene Add-ons verschwinden beim Neustart von Firefox wieder.

## Installation (dauerhaft, nur Developer Edition / Nightly)

1. `about:config` → `xpinstall.signatures.required` auf `false`
2. `about:addons` → Zahnrad → "Add-on aus Datei installieren"
3. Das gepackte `.xpi` auswählen

In der normalen Release-Version bleibt nur der temporäre Weg, weil das Add-on
nicht signiert ist.

---

## Fehlersuche

**Popup leer oder ungestylt**
`popup.html` muss mit `<!DOCTYPE html>` beginnen und die vier Script-Tags
enthalten. `popup.css` darf keinen Fremdinhalt haben. Dateien als UTF-8 ohne
BOM speichern, sonst kommen Umlaute als `PrÃ¤fung` an.

**`bek.json` bricht beim Build ab**
Die Datei ist abgeschnitten. Vollständig von der Quelle neu laden und die
SHA-256-Prüfsumme vergleichen lassen.

**`node` wird nicht erkannt**
Node fehlt. `winget install OpenJS.NodeJS.LTS`, Terminal neu öffnen, Build aus
dem Projektordner heraus starten (nicht aus `tool/`).

**`Value "sebs://*/*" must either ...`**
Eigene Schemata gehören nicht in `permissions`. Das Manifest filtert auf
`<all_urls>` und prüft das Protokoll im Handler.

### Bereits behoben

**`invalidkeys` beim Betreten des Quiz**
Moodle konnte den Request nicht validieren. Die Ursache lag in der eigenen
Kette, nicht in Moodle. Wichtig für später: User-Agent, ConfigKey,
`examKeySalt` und BEK-Version müssen zusammenpassen — ein einziger
Auseinanderlauf reicht, und Moodle antwortet wieder mit `invalidkeys`.

---

## Herkunft und Abgrenzung zu OEB

Die Idee, die Kanonisierung und der BEK-Katalog stammen aus
[63kitsune/OEB](https://github.com/63kitsune/OEB). Ohne dieses Projekt gäbe es
dieses hier nicht.

Unterschiede:

| | OEB | dieses Add-on |
|---|---|---|
| Umfang | groß, viele Funktionen | minimal, nur die Prüfkette |
| Reife | gepflegt | unfertig |
| Oberfläche | eigenes Design | OEB nachempfunden |
| Kanonisierung | eigene Umsetzung | Moodle-genau (`property_list::to_json()`) |
| Ziel | eigenständiges Werkzeug | Nachbau des Handshakes |

Es ist kein Fork. Es ist ein Nachbau mit anderem Zuschnitt.

---

## Rechtliches

Keine Lizenzdatei. Alle Rechte vorbehalten.

Safe Exam Browser ist ein Projekt der ETH Zürich. Dieses Add-on steht in
keiner Verbindung dazu und wird von dort nicht betreut.
