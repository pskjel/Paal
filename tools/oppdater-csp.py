#!/usr/bin/env python3
"""Bygger Content-Security-Policy i index.html på nytt.

- hash av det innebygde skriptet (script-src)
- adressen i CLOUD_URL (skylagring) legges til connect-src og media-src

Kjør etter HVER endring i <script>-delen av index.html, og når CLOUD_URL endres:
    python3 tools/oppdater-csp.py [sti/til/index.html]
Med --sjekk feiler den (exit 1) hvis CSP-en er utdatert, uten å endre noe.
"""
import base64, hashlib, pathlib, re, sys
from urllib.parse import urlsplit

args = [a for a in sys.argv[1:] if not a.startswith('--')]
f = pathlib.Path(args[0]) if args else pathlib.Path(__file__).resolve().parent.parent / 'index.html'
s = f.read_text(encoding='utf-8')
scripts = re.findall(r'<script>(.*?)</script>', s, re.S)
if len(scripts) != 1:
    sys.exit(f'Forventet nøyaktig ett innebygd skript, fant {len(scripts)}')
h = "'sha256-" + base64.b64encode(hashlib.sha256(scripts[0].encode('utf-8')).digest()).decode() + "'"

m = re.search(r"const CLOUD_URL = '([^']*)';", s)
cloud = ''
if m and m.group(1):
    u = urlsplit(m.group(1))
    if u.scheme not in ('https', 'http') or not u.hostname or u.path not in ('', '/') or u.query or u.username:
        sys.exit('CLOUD_URL må være bare en adresse, f.eks. https://kampdj-musikk.navn.workers.dev')
    if u.scheme == 'http' and u.hostname not in ('127.0.0.1', 'localhost'):
        sys.exit('CLOUD_URL må bruke https://')
    cloud = ' ' + f'{u.scheme}://{u.netloc}'

csp = ("default-src 'none'; "
       f"script-src {h} https://sdk.scdn.co; "
       "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
       "font-src https://fonts.gstatic.com; "
       "img-src 'self' data: blob: https://*.plex.direct:* https://plex.tv https://*.plex.tv https://*.scdn.co https://*.spotifycdn.com; "
       f"media-src 'self' data: blob: https://*.plex.direct:*{cloud}; "
       "connect-src 'self' https://plex.tv https://*.plex.tv https://*.plex.direct:* https://api.spotify.com https://accounts.spotify.com https://*.spotify.com wss://*.spotify.com"
       f"{cloud}; "
       "frame-src https://sdk.scdn.co; "
       "manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; upgrade-insecure-requests")
tag = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]*)">', s)
if not tag:
    sys.exit('Fant ikke CSP-taggen')
if tag.group(1) == csp:
    print('CSP er oppdatert.'); sys.exit(0)
if '--sjekk' in sys.argv:
    sys.exit('CSP-en er UTDATERT – kjør python3 tools/oppdater-csp.py')
f.write_text(s.replace(tag.group(0), f'<meta http-equiv="Content-Security-Policy" content="{csp}">'), encoding='utf-8')
print('CSP oppdatert:', h, ('· sky:' + cloud) if cloud else '')
