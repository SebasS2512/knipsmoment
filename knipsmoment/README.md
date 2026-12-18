# Knipsmoment — Hochzeits-Einwegkamera (Web-App)

React + Vite + TypeScript PWA.

## Entwicklung

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # Type-Check + Produktions-Build
```

## Native App (Capacitor)

Die App läuft zusätzlich als native Android-App (Prüfungsanforderung).
Der Auslöser nutzt nativ das `@capacitor/camera`-Plugin, im Browser den
`<input capture>`-Fallback.

```bash
npm run build                 # Web-Assets bauen
npx cap sync android          # nach jedem Build in das Android-Projekt kopieren
npx cap open android          # Android Studio öffnen (Emulator/Gerät starten)
# oder ohne Android Studio:
cd android; .\gradlew assembleDebug   # APK: android/app/build/outputs/apk/debug/
```

Voraussetzungen: Android Studio + SDK; `android/local.properties` zeigt auf das SDK.

## Firebase

Projekt: `knipsmoment` · Config in `.env.local` (Vorlage: `.env.example`).

- Firestore-Rules + Indexe sind deployed (`npx firebase-tools deploy --only firestore`).
- **Storage muss einmalig in der Console aktiviert werden:**
  https://console.firebase.google.com/project/knipsmoment/storage → „Get Started".
  Danach: `npx firebase-tools deploy --only storage`
- Für Schritt 5 in der Console **Auth → E-Mail/Passwort** aktivieren.

## Hinweise

- Auslöser öffnet die Geräte-Kamera über `<input type="file" capture="environment">`,
  „AUS GALERIE" den Datei-Picker — beides verbraucht ein Bild.

### Deployment
- Firebase Hosting ist in `firebase.json` konfiguriert (public: `dist`,
  SPA-Rewrite). `npm run build`, dann
  `npx firebase-tools deploy --only hosting --project knipsmoment`.
- Danach QR-URLs prüfen: Slug-Links müssen auf die Hosting-Domain zeigen
  (`https://knipsmoment.web.app/l/{slug}` — die QR-Generierung nutzt
  `window.location.origin`).

## Arbeitsweise
- Nach jeder Änderung: `npm run build` (Type-Check) und im Dev-Server
  (`npm run dev`, Port 5173) mobil (375px) UND Desktop prüfen.
- Rules-Änderungen: `npx firebase-tools deploy --only firestore,storage`