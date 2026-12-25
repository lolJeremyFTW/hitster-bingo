# Hitster Bingo — Kampvuur Editie ⛺🎶

Digitale Hitster voor aan tafel: één laptop is de DJ, iedereen speelt mee op z'n
eigen telefoon. Twee spelvormen:

- **Klassieke Hitster (tijdlijn)** — luister naar een fragment, leg de kaart
  blind op de juiste plek in je tijdlijn, roep HITSTER om andermans kaart te
  stelen. Eerste met 10 kaarten wint.
- **Hitster Bingo** — bingokaarten op je telefoon bij je fysieke Hitster-kaarten
  of een Spotify-afspeellijst.

## Hoe het speelt (klassiek)

De **host runt de tafel**: die importeert de afspeellijst, trekt élke kaart (ook
voor andermans beurt), speelt de fragmenten af, draait de kaart om en start de
volgende beurt. De andere telefoons zijn puur speelbord: kaart plaatsen, stelen
door in de tijdlijn te tikken, meekijken. Kaarten tonen alleen het jaartal —
tik op een kaart voor titel en artiest.

Dit is een bewuste keuze, geen beperking: de afspeellijst leeft in de browser
van de host, en iOS Safari speelt de Spotify Web Playback SDK niet betrouwbaar
af. Wil je het geluid uit een telefoon of speaker laten komen, kies die dan als
speaker via **Spotify Connect** (speakerkeuze in het klassieke scherm).

## Opzetten

1. **Supabase** (alleen voor kamers met meerdere telefoons): maak een project,
   draai `001_hitster.sql`, `002_kamers_dicht.sql` en `003_geheim_per_speler.sql`
   uit `supabase/migrations` op die volgorde in de SQL Editor en zet het schema `hitster` bij *Settings → API → Exposed
   schemas*. Zet de URL en de publishable key in `VITE_SUPABASE_URL` en
   `VITE_SUPABASE_PUBLISHABLE_KEY` (lokaal in `.env.local`, live bij Vercel).
   Zonder deze twee werkt alles op één toestel; de lobby meldt dan dat kamers
   niet kunnen.
2. **Spotify**: er zit een Client ID ingebakken, dus inloggen is één klik. De
   bijbehorende app staat in Development Mode — voeg elk Spotify-account dat
   moet kunnen inloggen toe onder *User Management* in het
   [developer dashboard](https://developer.spotify.com/dashboard). Eigen app
   gebruiken kan ook: klap in de Afspeellijst Studio "Eigen Spotify-app
   gebruiken" open. Afspelen in de browser vereist **Spotify Premium** (geen
   "mobile only"-abonnement).
3. **Afspeellijst**: Studio → Login met Spotify → plak een playlist-link of
   importeer alle officiële Hitster-edities in één keer. Jaartallen worden
   automatisch geverifieerd bij MusicBrainz (Spotify geeft remaster-jaren);
   corrigeer ze desnoods met de hand per nummer — dat wordt onthouden voor alle
   lijsten.

## Ontwikkelen

```bash
npm install
npm run dev        # draait op http://127.0.0.1:5173
```

Open de app op **127.0.0.1**, niet op `localhost` — Spotify weigert `localhost`
als redirect URI. Voor Spotify-login tijdens lokaal ontwikkelen moet
`http://127.0.0.1:5173` als redirect URI in het dashboard staan.

`npm test` draait de tests (Node 22.18 of nieuwer), `npm run build` bouwt (met
typecheck), `npm run lint` draait oxlint. Elke push
naar `main` deployt automatisch via Vercel.

## Goed om te weten

- Sinds 27-11-2024 geeft Spotify geen `preview_url` meer aan apps in
  Development Mode; audio loopt daarom via de Web Playback SDK of Spotify
  Connect, en elk nummer heeft een `spotifyUri` nodig om af te spelen.
- Spotify's eigen (editorial/algoritmische) playlists geven 404 voor
  dev-mode apps — kopieer zo'n lijst eerst naar een eigen playlist.
- Een telefoon die midden in het spel ververst, stapt automatisch terug in de
  kamer als dezelfde speler; opnieuw meedoen met dezelfde naam kan ook, maar
  alleen op het toestel en in de browser waarmee je eerder meedeed. Op een ander
  toestel kies je een andere naam; dat geldt ook voor de host.
- In een bingokamer draait de host de discobal en onthult hij het nummer; kleur
  en onthulling staan bij iedereen. Speel je met fysieke Hitster-kaarten, trek
  dan geen nummer in de app: na het vastzetten van je antwoord kies je zelf
  "Goed" of "Fout".
- Wie de kamercode heeft kan meespelen en de spelstand van die kamer lezen. Er
  zijn geen accounts, dus zet geen persoonsgegevens in een naam.
