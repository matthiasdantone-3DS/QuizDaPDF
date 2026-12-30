# Quiz da PDF

**Sito online:** https://matthiasdantone-3ds.github.io/QuizDaPDF/

App web che legge un PDF di appunti o di un libro e crea da sola domande a quiz per ripassare.

- Tutto funziona nel browser: il PDF non viene inviato a nessun server.
- Il testo del PDF viene letto con [pdf.js](https://mozilla.github.io/pdf.js/) caricato da CDN.
- Le domande nascono solo da frasi presenti nel PDF:
  - **Completa la frase**: una parola della frase viene tolta e servono tre scelte (la parola giusta più due parole sbagliate prese da altre parti del testo).
  - **Vero o falso**: una frase vera del testo oppure la stessa frase con una parola cambiata.
- Il documento viene diviso in capitoli o sezioni usando i titoli trovati nel testo. Se non ci sono titoli, il testo viene diviso in parti.
- Quiz a schermate, con una domanda per schermata, punteggio finale, ripasso degli errori e possibilità di rifare solo le domande sbagliate.
- Se il PDF è una scansione senza testo, l'app lo dice chiaramente.
- Nessuna chiave o segreto nel codice del browser.

## Come si usa

Apri il sito pubblicato con GitHub Pages, scegli un PDF (o trascinalo nella zona di caricamento), controlla la sezione e il numero di domande, poi premi **Inizia il quiz**.

In alternativa puoi aprire `index.html` con un semplice server statico, per esempio:

```bash
python3 -m http.server 8000
```

## File

| File | Contenuto |
| --- | --- |
| `index.html` | Struttura della pagina (caricamento, impostazioni, quiz, risultato) |
| `styles.css` | Stile responsive per telefono e computer |
| `app.js` | Motore per estrarre il testo, creare le domande e gestire l'interfaccia |
| `README.md` | Questo file |

## Limiti

- Servono PDF con testo selezionabile. Le scansioni senza testo (o senza OCR) non possono produrre domande.
- La lettura del PDF richiede connessione a internet per scaricare pdf.js dalla CDN.
- Le domande sono generate in modo automatico: la qualità dipende dalla chiarezza del testo del PDF.
