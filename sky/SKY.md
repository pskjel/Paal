# KampDJ skylagring (Cloudflare R2 og Worker)

Sangene ligger i en **privat** lagringsbøtte hos Cloudflare (R2). En liten Worker står foran bøtta som en dørvakt:

```
Telefon (kampdj.no) ──HTTPS──► Worker ──► R2 (lydfilene)
                     klubbkode
```

- **Lesing:** telefoner taster klubbkoden én gang og får en økt som varer i 24 timer. Økten fornyes automatisk med den lagrede koden.
- **Skriving:** bare admin kan laste opp og slette, med en egen opplastingsnøkkel.
- **Begrensninger:**
  - Bøtta er aldri åpen for offentligheten.
  - Nettlesere får bare bruke tjenesten fra kampdj.no.
  - Klubbkoden kan gjettes maks 10 ganger i minuttet per IP-adresse.
- **Kostnad:** 0 kr innenfor gratisnivået, som gir 10 GB lagring og 100 000 forespørsler per dag. Cloudflare kan likevel be om betalingskort for å slå på R2.

## Oppsett, én gang (ca. 15 minutter)

Du trenger [Node.js LTS](https://nodejs.org) og en gratis konto på [cloudflare.com](https://dash.cloudflare.com/sign-up).

1. **Slå på R2** i Cloudflare-dashbordet: R2 Object Storage → Enable.
2. **Åpne en terminal** i mappa `sky` i dette repoet. På Windows: høyreklikk i mappa → «Åpne i terminal».
3. **Installer og logg inn.** Nettleseren åpnes for innlogging:
   ```
   npm install
   npx wrangler login
   ```
4. **Lag bøtta:**
   ```
   npx wrangler r2 bucket create kampdj-musikk
   ```
5. **Lag to tilfeldige nøkler.** Kjør kommandoen to ganger og ta vare på resultatene i en passordbehandler:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
6. **Legg inn de tre hemmelighetene.** Hver kommando spør om verdien, så den havner aldri i en fil:
   ```
   npx wrangler secret put SIGNING_KEY   # nøkkel nr. 1 fra steg 5
   npx wrangler secret put UPLOAD_KEY    # nøkkel nr. 2 fra steg 5
   npx wrangler secret put CLUB_CODE     # klubbkoden foreldrene skal bruke
   ```
   Klubbkoden må være minst 4 tegn, og store og små bokstaver regnes som like. En 4-sifret PIN holder i en testfase. Til vanlig bruk bør den være lengre, for eksempel 3–4 ord som `blå-hall-målgaloppen`, siden en kort kode kan gjettes.
7. **Publiser:**
   ```
   npx wrangler deploy
   ```
   Til slutt skrives en adresse ut, for eksempel `https://kampdj-musikk.dittnavn.workers.dev`.

8. **Send adressen til Claude**, eller gjør det selv:
   1. Sett `const CLOUD_URL = '<adressen>';` i `index.html`.
   2. Kjør `python3 tools/oppdater-csp.py`. Den legger adressen inn i CSP-en.
   3. Last opp `index.html` til GitHub.

   Adressen er ikke hemmelig.

## Laste opp sangene

1. Gå til kampdj.no, logg inn som admin og koble til Plex.
2. Under «Sanger, spillelister og innstillinger» → **Skylagring**: lim inn `UPLOAD_KEY`.
3. Trykk **Sjekk skyen**, deretter **Last opp manglende sanger**.
   - Sangene hentes fra Plex og lastes rett opp til skyen.
   - Kjør dette igjen hver gang du legger til sanger og publiserer listen.

## Ta i bruk

- Del klubbkoden med foreldre og funksjonærer. Første gang de åpner kampdj.no, taster de koden.
- «Last ned sangene» lagrer musikken på telefonen før kampen, slik at den virker uten nett.
- Telefoner som spiller fra skyen trenger ikke Plex. Har du koblet kamptelefonen til Plex med eierkontoen din, kan du koble den fra: Admin → Oppsett → Koble fra.

## Når noe må endres

| Situasjon | Gjør dette |
|---|---|
| Klubbkoden er spredt for langt | `npx wrangler secret put CLUB_CODE`, og `SIGNING_KEY` også hvis alle må logges ut med en gang |
| Opplastingsnøkkelen er lekket | `npx wrangler secret put UPLOAD_KEY` |
| Fjerne en sang fra skyen | Cloudflare-dashbordet → R2 → kampdj-musikk → slett `t/<nummer>` |
| Se bruk og feil | Cloudflare-dashbordet → Workers → kampdj-musikk → Metrics / Logs |

## Teknisk

- `worker.js` – dørvakten.
  - `POST /session` gir en økt.
  - `GET /t/<plexKey>?s=<økt>` gir lydfilen, med støtte for Range.
  - `/admin/*` krever `Authorization: Bearer <UPLOAD_KEY>`.
- `wrangler.toml` – navn, bøtte, tillatte opprinnelser (`ALLOWED_ORIGINS`) og rate-limiting.
- Filene lagres som `t/<plexKey>` med riktig lydtype. Workeren godtar bare `audio/*` (maks 95 MB per fil).
- Lokal test: lag `sky/.dev.vars` med de tre hemmelighetene og `ALLOWED_ORIGINS`, og kjør `npx wrangler dev`.
