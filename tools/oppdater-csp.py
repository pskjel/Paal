#!/usr/bin/env python3
"""Oppdaterer Content-Security-Policy i index.html med hash av det innebygde skriptet.

Kjør etter HVER endring i <script>-delen av index.html:
    python3 tools/oppdater-csp.py
Med --sjekk feiler den (exit 1) hvis hashen er utdatert, uten å endre noe.
"""
import base64, hashlib, pathlib, re, sys

f = pathlib.Path(__file__).resolve().parent.parent / 'index.html'
s = f.read_text(encoding='utf-8')
scripts = re.findall(r'<script>(.*?)</script>', s, re.S)
if len(scripts) != 1:
    sys.exit(f'Forventet nøyaktig ett innebygd skript, fant {len(scripts)}')
h = "'sha256-" + base64.b64encode(hashlib.sha256(scripts[0].encode('utf-8')).digest()).decode() + "'"
m = re.search(r"script-src 'sha256-[A-Za-z0-9+/=]+'", s)
if not m:
    sys.exit('Fant ikke script-src i CSP-taggen')
want = 'script-src ' + h
if m.group(0) == want:
    print('CSP er oppdatert.'); sys.exit(0)
if '--sjekk' in sys.argv:
    sys.exit('CSP-hashen er UTDATERT – kjør python3 tools/oppdater-csp.py')
f.write_text(s.replace(m.group(0), want), encoding='utf-8')
print('CSP oppdatert:', h)
