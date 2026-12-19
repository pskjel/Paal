# KampDJ

Kampmusikk for idrettshallen (Mål, Timeout, Pause). Hele appen ligger i én fil: `index.html`.
Publiseres på https://kampdj.no via GitHub Pages (`CNAME`-fila peker dit).

## Lydkilder
- **Plex (standard):** musikk fra klubbens egen Plex-server. Appen er åpen for alle uten innlogging.
  Administrator kobler Plex til hver enhet én gang via `https://kampdj.no/#admin` → «Koble til Plex».
  Plex-serveren må ha **Fjerntilgang** slått på.
  - *Gjør klar til kamp* lagrer sangene på enheten (virker uten nett).
  - *Foreslå dropp automatisk* analyserer lyden og setter starttid.
- **Spotify:** krever innlogging, Premium og at brukeren er lagt til under User Management i Spotify Dashboard.

## Konfigurasjon (øverst i skriptet i `index.html`)
- `DEFAULT_SOURCE` – `'plex'` eller `'spotify'`.
- `PLEX_SHARED_TOKEN` – valgfri token for en egen, begrenset Plex-konto, slik at alle enheter får musikk uten oppsett. Blir offentlig synlig – bruk aldri din egen hovedkonto.
- `OWNER_NAME`, `OWNER_EMAIL`, `TERMS_VERSION` – brukes i brukervilkår og personvernerklæring (endre versjon for å be om ny godkjenning).
- `DEFAULT_CLIENT_ID`, `ALLOWED_USERS` – for Spotify.

## Domene (kampdj.no → GitHub Pages)
DNS hos Gigahost: fire A-poster (`185.199.108.153`–`185.199.111.153`) og `www` CNAME → `pskjel.github.io`.

Snarveier: `Space`/`M` = Mål, `T` = Timeout, `P` = Pause, `S` = stopp med fade, `Esc` = nødstopp.

## Sikkerhet

- `index.html` har en streng Content-Security-Policy. Den tillater bare det innebygde skriptet med en bestemt hash.
  **Etter hver endring i `<script>`-delen må du kjøre** `python3 tools/oppdater-csp.py`, ellers starter ikke appen.
  `python3 tools/oppdater-csp.py --sjekk` sier fra om hashen er utdatert.
- Admin-innloggingen er bare en dør til redigeringsverktøyet i nettleseren. Den gir ingen tilgang til å endre kampdj.no.
  Det som faktisk beskytter siden, er GitHub-kontoen (to-trinns innlogging) og at bare den kan laste opp `kampdj-liste.json`.
- Bytt admin-passord under Admin → «Bytt admin-passord». Lim inn de tre linjene i `index.html` og kjør CSP-verktøyet.
- Del aldri Plex-nøkkelen til eierkontoen. Bruk en egen klubbkonto som bare har tilgang til musikkbiblioteket.

## Skylagring

Sangene kan ligge i Cloudflare R2 bak en Worker med klubbkode, slik at Plex ikke trengs på kamp. Se [`sky/SKY.md`](sky/SKY.md).
Funksjonen er av til `CLOUD_URL` i `index.html` settes. Kjør `python3 tools/oppdater-csp.py` etterpå.

## Planlagt

### 2.0 – Uten Plex (på vent)
Gjøre skyen til eneste lager for sangene, slik at Plex kan fjernes:
- Admin laster opp MP3-filer direkte fra PC-en til skylagringen.
- Dropp-finneren spiller sangene fra skyen i stedet for fra Plex.
- Sangene får egne faste ID-er i stedet for Plex-nummeret. Det trengs en overgang for sangene som allerede ligger oppe som `t/<plexKey>`.
