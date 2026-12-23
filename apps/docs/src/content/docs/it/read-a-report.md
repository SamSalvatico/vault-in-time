---
title: Leggere un report
description: Verifica il valore alla data scelta e completa i dati mancanti.
---

1. Dopo l’importazione, seleziona **Verifica il valore al** con la data indicata. Puoi anche aprire **Panoramica** e scegliere la data di valutazione.
2. In **Investimenti**, confronta quantità, quotazioni e date con il file del broker. In **Liquidità**, confronta ogni saldo e la sua data con il documento del conto.
3. Se vedi **Subtotale noto**, controlla i dati mancanti. Seleziona **Aggiungi saldo** o **Aggiungi prezzo** accanto al conto o allo strumento. Salva il dato e torna alla stessa data di valutazione. Per modificare un valore già salvato, apri **Liquidità** o **Storico prezzi**.

Nell’[esempio Directa](../import-broker-csv/#prova-un-file-directa-fittizio), 5 unità di ETF a 110 EUR valgono 550 EUR. Un’obbligazione con 1.000 EUR di valore nominale al 98% vale 980 EUR. Con 230 EUR di liquidità, le attività finanziarie monitorate al 2 novembre 2026 valgono **1.760 EUR**.

La valutazione usa l’ultimo saldo o prezzo disponibile alla data scelta o a una data precedente. **Panoramica** segnala quando usa dati precedenti e ne mostra la data. Registra un saldo pari a zero quando il documento indica zero.

Per inserire più saldi o prezzi alla volta, seleziona **Aggiorna valori**. I dati mancanti sono in cima all’elenco. Usa la data indicata sul documento del conto o per la quotazione.

## Monitorare i fondi pensione

1. Apri **Registri** e scegli **Fondi pensione**. Su Android apri prima il selettore del tipo di registro.
2. Seleziona **Aggiungi fondo pensione** e inserisci il nome. Il gestore e le note sono facoltativi.
3. Seleziona **Aggiungi situazione**. Usa la data del prospetto. Inserisci i contributi totali fino a quella data e il valore del fondo in EUR. Includi i versamenti personali, quelli del datore di lavoro e il TFR. Se hai effettuato prelievi, inserisci il totale cumulativo.
4. Per i prospetti successivi, apri **Aggiorna valori** in **Panoramica**. Controlla i totali precedenti e inserisci il nuovo valore del fondo. La registrazione lascia invariati i saldi di liquidità.

Apri il fondo per confrontare contributi e valore nel grafico. Sotto il grafico puoi modificare o eliminare una situazione. Puoi registrare una sola situazione per fondo e data. Se una modifica riduce gli importi cumulativi tra due prospetti, controllala prima di confermarla.

La differenza è il valore del fondo più i prelievi meno i contributi. Con 20.000 EUR versati, 5.000 EUR prelevati e 18.000 EUR residui, la differenza è 3.000 EUR (15%). La percentuale complessiva usa i contributi totali dei fondi aperti. Se i contributi sono zero, la percentuale non compare. I fondi restano separati dai rendimenti degli investimenti, dai profitti e dalle perdite e dalla pianificazione dei versamenti.

**Panoramica** e **Report** hanno due opzioni indipendenti **Includi fondi pensione**. Su Android trovi la sezione Report sotto il riepilogo dei fondi in Panoramica. Entrambe le opzioni sono inizialmente disattivate e restano sul dispositivo. Se attivi l’opzione, il totale include solo il valore residuo. Ogni valutazione usa l’ultima situazione disponibile alla data scelta. Le date precedenti alla prima situazione restano invariate.

Seleziona **Chiudi fondo** e inserisci solo il prelievo finale aggiuntivo. Se lo hai già registrato, inserisci zero. Il saldo diventa zero e il fondo esce dagli aggiornamenti e dai totali dei fondi aperti. Un saldo a zero da solo lascia aperto il fondo. Usa **Riapri fondo** per riprendere gli aggiornamenti o eliminare la situazione di chiusura. La riapertura conserva la situazione finché non la modifichi.

Il backup e la sincronizzazione includono i fondi e il loro storico. Aggiorna entrambi i dispositivi prima di sincronizzare i fondi.
