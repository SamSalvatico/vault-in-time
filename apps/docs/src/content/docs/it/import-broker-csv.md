---
title: Importare un CSV del broker
description: Controlla e importa posizioni iniziali, operazioni o strumenti su desktop.
---

## Carica il file

1. In **Benvenuto**, seleziona **Importa file del broker**. Per le importazioni successive, apri **Impostazioni → Importa CSV → CSV del broker**.
2. Apri **Note di importazione** per leggere le istruzioni di esportazione Directa e le note sui formati salvati. Scegli il file in **File CSV**.
3. In **Formato di importazione**, usa **Portafoglio Directa** se l’app lo rileva. Puoi scegliere un formato salvato o mappare un nuovo formato. Controlla la riga di intestazione e il separatore, poi associa le colonne ai campi.
4. Per posizioni iniziali o operazioni, scegli il **Conto broker**. Se serve, seleziona **Aggiungi conto broker**. Dopo il salvataggio, ritrovi il file caricato. Mantieni **Questo conto detiene liquidità** selezionato se registri la liquidità in quel conto.
5. Per le posizioni iniziali, usa la data a cui si riferiscono le quantità del broker. Lascia vuota la data di apertura per usare la colonna associata. Se la quotazione proviene da un altro giorno, indica la data del prezzo.

## Controlla e salva

1. Seleziona **Anteprima** e controlla le righe che richiedono attenzione. Associa o crea gli strumenti e verifica l’unità di quotazione. Per correggere un errore nel CSV, carica il file corretto. Puoi anche escludere una riga.
2. Per le posizioni iniziali, confronta quantità e costo residuo con il documento del broker. Scegli la quotazione del CSV e applica la scelta per importare il prezzo. Sostituire un prezzo salvato modifica la valutazione di tutti i conti che detengono lo strumento.
3. Salva l’importazione dopo il controllo. Leggi i conteggi e apri **Righe saltate ed elementi da verificare**. Qui trovi i duplicati, le righe escluse e le differenze da controllare.
4. Per riusare una mappatura, salvala con un nome. Seleziona **Verifica il valore al** con la data indicata per aprire **Panoramica**. [Verifica e correggi la valutazione](../read-a-report/).

## Prova un file Directa fittizio

Salva queste righe come `demo-portfolio.csv` e importale in un archivio di prova vuoto.

```csv
Data estrazione : 2026/11/02 16:55:14;;;;;;;
Strumento;Ticker;Isin;Prezzo;Quantita;Valore di carico;Valore attuale;Divisa
Demo World ETF;DEMOETF;XX0000000001;110,00;5;500,00;550,00;EUR
Demo Bond;DEMOBOND;XX0000000002;;1000;970,00;;EUR
```

Crea l’ETF con una quotazione per unità e l’obbligazione con una quotazione percentuale. Applica il prezzo dell’ETF. Dopo il salvataggio, seleziona **Verifica il valore al 02/11/2026**. Aggiungi la quotazione dell’obbligazione del 98% e il saldo di 230 EUR con la stessa data. Il totale è **1.760 EUR**. Importa di nuovo il file per verificare che le posizioni e il prezzo già presenti vengano saltati.
