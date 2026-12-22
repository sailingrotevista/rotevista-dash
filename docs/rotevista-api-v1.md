# Rotevista Dash API v1

## Architettura

Signal K alimenta i normalizzatori di Dash. I motori Wind e AIS producono i risultati operativi. Il servizio API acquisisce una copia dei risultati una volta al secondo e la espone in lettura. Non avvia motori, non crea osservazioni e non scrive sullo stato condiviso.

L'API v1 espone **dati live** anche quando la GUI è in simulazione o modalità mista. La modalità della GUI è disponibile in `config.dashboardMode`. Per il frame della sessione della GUI resta disponibile `/rotevista-dashboard`.

## HTTP

Le rotte GET sono registrate sullo stesso livello degli endpoint storici, sotto `/rotevista/api/v1`. Non sono rotte di comando. La loro accessibilità dipende dalla configurazione HTTP e di rete del server, come per le rotte Dash esistenti. Verificare i permessi sull'installazione prima di esporre il server fuori dalla rete fidata. Le rotte del router standard Signal K sotto `/plugins/<id>` sono un'alternativa con autenticazione propria del server, ma non sono registrate da questa versione.

| Percorso | Risposta |
| --- | --- |
| `/state` | Stato live completo, versione e istante del frame |
| `/navigation` | Misure di navigazione, stato del movimento e VMG derivata |
| `/environment` | Vento misurato e derivato, profondità sotto trasduttore |
| `/ais` | Target elaborati, diagnostica, aree e minaccia principale |
| `/ais/tracks` | Tracce disponibili con filtri opzionali `id`, `from`, `to`, `limit` |
| `/history` | Storico aggregato del canale richiesto |
| `/alerts` | Stato live degli avvisi condivisi |
| `/config` | Sottoinsieme pubblico della configurazione |
| `/health` | Disponibilità dei servizi |

Esempi

    GET /rotevista/api/v1/navigation
    GET /rotevista/api/v1/history?channel=depth&limit=100
    GET /rotevista/api/v1/ais/tracks?id=urn:mrn:imo:mmsi:123456789&limit=30

Una misura può apparire così

```json
{
  "value": 2.4,
  "unit": "m/s",
  "timestamp": 1790000000000,
  "source": "gps.GP",
  "valid": true,
  "expiresAt": 1790000015000,
  "status": "VALID",
  "kind": "measured"
}
```

Le risposte dei singoli servizi contengono `version`, `sampledAt` e la proprietà del servizio. `/state` contiene direttamente i servizi. Le misure usano metri, m/s e radianti. La posizione è WGS84 con latitudine e longitudine in gradi. I tempi sono millisecondi Unix UTC. Il timestamp della misura resta quello originale. Una misura scaduta ha valore null e validità falsa. I metadati aggiuntivi del normalizzatore, quando presenti, restano disponibili.

Le misure native del vento sono in `environment.wind`. I risultati ricostruiti da Wind sono in `environment.derivedWind`, con ingressi e scadenza quando disponibili. Un timestamp null indica che non è disponibile una provenienza temporale completa. La direzione che richiede una variazione magnetica esterna al normalizzatore può avere metadati incompleti. Il ripiego del vento segue le regole già usate da Dash, compresa l'eventuale assenza della velocità della barca. La profondità è riferita al trasduttore. Non viene convertita in profondità dalla superficie.

I target mantengono i campi del motore AIS, inclusi `isProjected`, `contactLost`, `reportedAis` e `predictionStability` quando presenti. Le unità dei campi AIS esistenti restano quelle del motore, tra cui nodi per SOG, gradi per COG, metri per distanza e CPA, minuti per TCPA. `tcpa: -1` indica assenza di un incontro futuro valido. I campi di stima sono da interpretare insieme agli indicatori del target. `mmsi` è valorizzato solo quando riconoscibile nell'identificativo. La risposta include al massimo 500 target, con `targetCount` e `truncated` per segnalare il limite.

## Storici

`channel` accetta `stw`, `sog`, `depth`, `tws`, `vmg`, `aws`, `twd`. `from` e `to` sono estremi inclusivi in millisecondi Unix. `limit` è compreso tra 1 e 1000, con valore predefinito 200. Sono restituiti i punti più recenti nell'intervallo. Parametri non validi producono HTTP 400.

I punti sono gli aggregati dei grafici esistenti. Le velocità storiche sono in nodi, la profondità in metri e TWD in radianti. I campi `time`, `val`, eventuali `min`, `max` e `gapBefore` mantengono la semantica del grafico. La griglia temporale usa 60 intervalli sulla durata configurata del grafico. La conservazione segue `historyRetentionMs`, pari al maggiore tra il doppio della durata configurata e il minimo del canale, più il margine di potatura. TWS ha un minimo di 30 minuti e TWD di 120 minuti, oltre al margine. Non è garantita la presenza di dati durante interruzioni o prima dell'avvio.

Le tracce AIS sono quelle conservate dal motore di movimento, fino a 100 punti per target esposto. `limit` su `/ais/tracks` vale per ciascuna traccia e può essere da 1 a 100. La durata dipende dalla configurazione AIS e dalla compattazione del tracker. Non è disponibile uno storico pubblico sincronizzato della posizione propria. Gli aggregati dei grafici non sono campioni sincronizzati adatti al futuro risolutore di ancoraggio.

## Interfaccia interna

Il plugin consumer deve essere eseguito nello stesso processo Node di Signal K. Dash registra un oggetto immutabile nella posizione globale identificata da `Symbol.for('sailingrotevista.dash.api.v1')`. Non vengono importati file privati e non viene richiesta una dipendenza npm da Dash. Il meccanismo è un contratto di Rotevista, indipendente dalle strutture interne del server Signal K.

L'oggetto espone `version`, `getState()`, `getNavigation()`, `getEnvironment()`, `getAis()`, `getTracks()` e `subscribe(listener)`. I getter restituiscono copie indipendenti. La sottoscrizione notifica `update` e `stopped`, senza contenere dati modificabili. L'unsubscribe restituito è richiamabile più volte. Gli eventi sono notifiche di aggiornamento del frame, non nuove osservazioni dei sensori.

Esempio minimo per Anchor Watch

```js
let unsubscribe = () => {};
function connect() {
    const api = globalThis[Symbol.for('sailingrotevista.dash.api.v1')];
    if (!api || api.version !== 1) return false;
    const consume = () => {
        const state = api.getState();
        if (!state || !state.navigation.position.valid) return;
        // Usa timestamp e source della posizione senza creare un nuovo fix.
        const fix = state.navigation.position;
        void fix;
    };
    unsubscribe();
    unsubscribe = api.subscribe(event => {
        if (event.type === 'update') consume();
        if (event.type === 'stopped') unsubscribe();
    });
    consume();
    return true;
}
function stop() { unsubscribe(); }
```

Il consumer richiama `connect()` quando Dash è disponibile e dopo un arresto o riavvio. Prima del primo frame il getter restituisce null. Dopo lo stop il registro viene rimosso e i vecchi getter non restituiscono più lo stato. Il consumer deve cancellare il proprio timer di riconnessione allo stop. Il servizio non conserva dati su disco.

## Compatibilità e disponibilità

Restano registrati `/rotevista-ais`, `/rotevista-history`, `/rotevista-config`, `/rotevista-live-input`, `/rotevista-dashboard`, `/rotevista-alert-session`, `/rotevista-alert-actions`, `/rotevista-propulsion-mode`, `/rotevista-dashboard-mode` e `/rotevista-tile`. I comandi conservano le protezioni esistenti. La GUI usa la nuova lettura AIS in produzione e ripiega sull'endpoint precedente quando la nuova rotta non esiste. Le altre letture della GUI restano sui percorsi precedenti.

`/health` distingue disponibilità, assenza, scadenza, inizializzazione AIS ed errore. Se il frame non viene aggiornato per oltre cinque secondi l'API risponde 503. Le misure hanno scadenze proprie. Il contratto v1 è additivo. Modifiche incompatibili richiederanno una nuova versione del percorso e dell'interfaccia interna.

Riferimento per le rotte standard del server [Signal K Plugin API](https://demo.signalk.org/documentation/Developing/REST_APIs/Plugin_API.html).
