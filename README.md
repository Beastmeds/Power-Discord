# PowerBot Discord

Kurze Anleitung, wie du den konvertierten PowerBot als Discord-Bot startest.

1) Token setzen
- Kopiere `.env.example` zu `.env` und trage `DISCORD_TOKEN` und `OWNER_IDS` ein.

2) Abhängigkeiten installieren
```powershell
npm install
```

3) Bot starten
```powershell
npm start
```

Entwicklungsmodus (automatischer Neustart mit `nodemon`):
```powershell
npm run dev
```

Hinweis: Dies ist ein initialer Port mit Kernfunktionen (ping, register, say, ban, unban, linkapp, support). Viele weitere Befehle können schrittweise aus der ursprünglichen PowerBot-Datei ergänzt werden.

Local Webserver
 - Der Bot startet bei `npm start` auch einen kleinen Express-Server (standard Port `3000` oder `PORT` in `.env`).
 - Healthcheck: `GET http://localhost:3000/` → zeigt `PowerBot: OK`.
 - Invite-URL (generiert/redirect): `GET http://localhost:3000/invite` → leitet zur OAuth2-Invite-URL weiter (benötigt `CLIENT_ID` in `.env`).
 - OAuth Redirect: setze in der Developer-Console `Redirect URI` auf `http://localhost:3000/oauth/callback` und die Dev-Console wird den Redirect akzeptieren. Die Callback-Route zeigt den empfangenen `code` an und tauscht ihn automatisch gegen ein Token (wenn `CLIENT_SECRET` in `.env` gesetzt ist).

So nutzt du die Invite-Route:
1) Setze `CLIENT_ID` und `REDIRECT_URI` in `.env`.
2) Wenn in der Developer-Console **Require Code Grant** deaktiviert ist, öffne im Browser `http://localhost:3000/invite` → wähle deinen Ziel-Server aus und klicke `Authorize`.
3) Wenn **Require Code Grant** aktiviert ist (die Meldung "Integration requires code grant." erscheint), nutze stattdessen `http://localhost:3000/invite-code` → dieser leitet zur OAuth-URL mit `response_type=code` weiter und unser `/oauth/callback` tauscht den Code automatisch gegen Tokens (vorausgesetzt `CLIENT_SECRET` ist in `.env` gesetzt).

