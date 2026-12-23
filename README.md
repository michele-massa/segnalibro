# Segnalibro con lo sguardo

Lettore per telefono: la fotocamera frontale segue gli occhi, colora le righe lette e, quando guardi altrove, mette il segno dove eri arrivato. Le immagini restano sul telefono.

- `index.html`: pagina, calibrazione, fotocamera.
- `sguardo.js`: motore senza dipendenze (caratteristiche del viso → calibrazione → riga letta → pausa e ripresa).
- `testo.js`: legge il testo mandato da Claude.
- `test/`: prove del motore con un lettore simulato e della lettura del testo. Servono Node 22 o successivo e nessuna installazione:

```bash
node --test
```

La fotocamera funziona solo in https oppure su `localhost`:

```bash
npx http-server -c-1 .
```

## Mandare un testo all'app

L'app legge `testo.txt` dal ramo `dati` quando si apre o quando ci si torna sopra: se è cambiato lo carica, e il testo che c'era prima resta a un tocco con il suo segno. Un paragrafo per riga, separati da una riga vuota.

Il repo è pubblico, quindi il testo va mandato chiuso con una password: `SEGNALIBRO1:` seguito dal base64 di sale (16 byte), iv (12 byte) e testo cifrato con AES-256-GCM; la chiave si ricava dalla password con PBKDF2-SHA256, 600.000 giri. L'app chiede la password la prima volta e la ricorda sul telefono. La password non va mai messa nel repo. Un testo scritto a mano senza password funziona lo stesso, ma lo può leggere chiunque.

Quando cambia `testo.js` va aumentato il numero in `./testo.js?v=…` dentro `index.html`: il browser può tenere in memoria il file vecchio per qualche minuto.

## Come decide la riga

Con una fotocamera frontale il punto guardato in verticale sbaglia di una o più righe anche in buone condizioni; in orizzontale il segnale è molto più netto. Per questo il motore non prende la riga più vicina allo sguardo: conosce l'impaginazione, segue l'avanzamento nella riga e conta i ritorni a capo, usando la verticale solo come indizio che può scivolare nel tempo.

`numFaces: 2` in `index.html` è voluto: con un solo viso MediaPipe ammorbidisce i movimenti nel tempo e cancella i ritorni a capo.
