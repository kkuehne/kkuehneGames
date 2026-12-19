# kkuehneGames

Sammlung kleiner Spiele und Experimente — jedes Projekt in einem eigenen Ordner.

| Ordner | Was drin ist |
| --- | --- |
| [`hoehlenabenteuer/`](hoehlenabenteuer/) | Koop-Browserspiel für zwei Spieler im LAN. Zwei Helden, eine Höhle, ein Schatz. |
| [`arena3d/`](arena3d/) | 3D-Multiplayer-Arena im LAN. Third-Person-Shooter mit Three.js und Socket.io. |
| [`arena-ts/`](arena-ts/) | Dieselbe Idee als TypeScript-Monorepo: Colyseus, Vite, Three.js, shared Config. |

## Aufbau

Jedes Projekt ist eigenständig: eigener Ordner, eigene `package.json`, eigene
Anleitung in der jeweiligen `README.md`. Es gibt keine gemeinsamen Abhängigkeiten
und keinen Build-Schritt auf oberster Ebene.

```
kkuehneGames/
├── hoehlenabenteuer/
│   ├── server.js
│   ├── smoke-test.js
│   ├── package.json
│   ├── README.md
│   └── public/
│       ├── index.html
│       ├── game.js
│       └── style.css
├── arena3d/
│   ├── server.js
│   ├── smoke-test.js
│   ├── package.json
│   ├── README.md
│   └── public/
│       ├── index.html
│       ├── game.js
│       └── style.css
├── arena-ts/
│   ├── shared/
│   ├── server/
│   ├── client/
│   ├── scripts/
│   └── README.md
└── README.md
```

## Ein Projekt starten

```bash
cd hoehlenabenteuer
npm start
```

Die Details stehen jeweils in der Projekt-README.

## Neues Projekt anlegen

1. Ordner mit sprechendem Namen erstellen
2. Eigene `package.json` und `README.md` hinein
3. Ordner hier in der Tabelle ergänzen
4. Nichts auf oberster Ebene nötig — kein gemeinsames Build