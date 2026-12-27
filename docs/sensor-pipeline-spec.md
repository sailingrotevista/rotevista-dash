# Acquisizione, selezione e derivazione dei sensori

Stato: migrazione della posizione GPS propria collegata il 26 ottobre 2026. SensorDerivedData alimenta WindEngine, quindi AIS, motion tracker e frame condivisi; SOG, AWS, STW, TWS ricevuto e profondità seguono lo stesso flusso. AWA, TWA, TWD, COG e prua vera/magnetica seguono ora lo stesso flusso. Assetto e altri ingressi non migrati mantengono il percorso precedente. VMG è calcolata in SensorDerivedData.

## Confini dei moduli

Le quattro fasi sono raccolte nella cartella `sensors/` e orchestrate da `SensorPipeline.js`; la logica GPS è in [sensorNormalizer/GpsNormalizer.js](../sensors/02_select/sensorNormalizer/GpsNormalizer.js), coordinata da SensorNormalizer; i test restano nella cartella comune `test/`.

```text
Signal K (tutte le sorgenti disponibili, frequenza originale)
  → SignalKReceiver
  → SensorPipeline a 1 Hz
      → SignalKPositionPriority + SensorNormalizer
      → VesselPositionResolver
      → SensorDerivedData
  → WindEngine (GPS e scalari normalizzati) → AIS / motion tracker / frame → GUI
```

- [SignalKReceiver](../sensors/01_receive/SignalKReceiver.js): adattatore di ingresso. Acquisisce AWS, STW, TWS ricevuto, profondità e posizione propria con contesto opzionale della stessa sorgente: SOG, COG vero, metodo GNSS, integrità, HDOP e satelliti, alla frequenza originale. Inoltra percorso, valore, identità e metadati della sorgente, timestamp originale e istante di ricezione. Non conserva uno storico, non sceglie sorgenti, non media e non attribuisce “adesso” a un timestamp mancante. Le posizioni degli altri target sono escluse.
- [SensorNormalizer](../sensors/02_select/SensorNormalizer.js): conserva lo storico breve per sorgente, valida coordinate e tempi, valuta continuità/cadenza, sceglie una sorgente con lock/failover e produce al massimo uno snapshot ogni secondo. Prima della selezione GPS, SensorPipeline verifica per ogni candidata fresca se la configurazione Signal K permette di ricavarne il CCRP con dimensioni, offset e prua sincronizzata quando necessari. Se esistono candidate con CCRP verificato, priorità e isteresi si applicano solo a queste. Altrimenti resta selezionabile il miglior fix GPS raw, etichettato `antenna` o `unverified`; non viene spacciato per centro barca. Tutte le scelte sono locali al server e in RAM.
- [VesselPositionResolver](../sensors/03_resolve_position/VesselPositionResolver.js): verifica ogni candidata e ricava il CCRP, la prua e l'ingombro. [GpsTrajectoryGuard](../sensors/03_resolve_position/GpsTrajectoryGuard.js) controlla la traiettoria del CCRP per sorgente prima della selezione per priorità. SensorPipeline conserva il fix originale in `rawValue`, il CCRP precedente al filtro in `vesselReference.rawCenter` e usa il CCRP stabilizzato come posizione operativa. Una sorgente già corretta al CCRP resta un centro valido anche senza dimensioni: prua e ingombro rimangono indisponibili. Se nessuna sorgente consente un CCRP verificato, un fix antenna valido resta disponibile per la navigazione con `status: PROVISIONAL_REFERENCE`; `vesselReference.valid` resta falso. Un salto sospetto resta invece in attesa. I campi generici `sensors.gps.fromBow/fromCenter` non vengono attribuiti automaticamente a ogni antenna. `GpsCenterStabilizer` applica una EMA al solo centro verificato, usando soltanto la SOG GNSS della sorgente selezionata; la prua viene ricalcolata dal centro stabilizzato.
- [GpsTrajectoryGuard](../sensors/03_resolve_position/GpsTrajectoryGuard.js): mantiene per ogni sorgente fino a 20 secondi di CCRP accettati. Un punto lontano dalla traiettoria resta sospeso e non entra nella selezione né nella EMA; il ritorno alla traiettoria precedente lo scarta, mentre tre fix consecutivi coerenti confermano una nuova traiettoria. Il controllo raw dei salti in GpsNormalizer resta un primo filtro indipendente. Durante la conferma la posizione operativa può risultare temporaneamente non disponibile; i timestamp dei fix non vengono rinnovati.
- [SensorDerivedData](../sensors/04_derive/SensorDerivedData.js): copia lo snapshot preparato da SensorPipeline e produce VMG separatamente in derived.vmg. Gli altri calcoli e ripieghi Wind non sono ancora trasferiti. Il modulo non invia messaggi Signal K; SensorPipeline trasferisce la posizione operativa allo store Wind.

La connessione di ingresso è in `index.js`; il timer esistente a 1 Hz chiama SensorPipeline. Gli errori del ciclo invalidano la posizione operativa, senza interrompere gli altri sensori. Sottoscrizione propria idempotente e rimossa a stop del plugin. Nessun riavvio o modifica alle configurazioni di Signal K per attivare test automatici.

## Controllo della configurazione GNSS

`GnssConfigurationCheck` espone in `vesselReference.configurationCheck` identità
duplicate o mancanti, offset fuori scafo, dimensioni mancanti, copie `.ccrp`
incompatibili con la modalità Signal K e discrepanze tra centri sincronizzati.
Con `No correction`, espone un avviso: Dash calcola il proprio CCRP, ma Signal K
continua a pubblicare la posizione grezza dell'antenna per gli altri consumer.
`status: unverified` significa che non è stata trovata un'incoerenza: la posizione
fisica delle antenne e la correzione in place non sono dimostrabili dal solo
flusso. Il controllo è diagnostico e non disattiva gli allarmi di sicurezza.

## Contratto in ingresso

```js
{
  path: 'navigation.position',
  value: { latitude, longitude },
  source: 'identità della sorgente',
  sourceInfo: { /* metadati Signal K, se ricevuti */ },
  timestamp: 'timestamp della misura come ricevuto, oppure null',
  receivedAt: 1234567890000
}
```

Preferire `$source`; in sua assenza ricostruire un riferimento da `source.label` e `src` o `talker`, se presenti. Non unire sorgenti sconosciute sotto un identificativo inventato: il Normalizer rifiuta i campioni privi di identità.

L’adattatore chiede `sourcePolicy='all'` tramite il sesto argomento della [subscription manager ufficiale](https://github.com/SignalK/signalk-server/blob/master/src/subscriptionmanager.ts), senza limitare a 1 Hz gli ingressi. Su versioni precedenti del server le priorità a monte possono comunque impedire di ricevere tutte le sorgenti; verificare sull’installazione sulla versione installata.

## Regole GPS — 27 ottobre 2026

Validità fisica, freschezza e selezione restano in GpsNormalizer. SensorDerivedData inoltra lo snapshot senza ricalcolare la politica. L’uscita a 1 Hz non rinnova timestamp, coordinate o identità dell’osservazione.

### Validità del fix

- Coordinate finite, latitudine entro ±90°, longitudine entro ±180°; zero è un valore valido.
- Identità sorgente e timestamp obbligatori, non futuro. Un report già vecchio di almeno 4 minuti all’arrivo non viene acquisito come nuova osservazione utilizzabile.
- Ordinamento separato per sorgente; duplicati e replay non aggiungono osservazioni. Un null allo stesso timestamp revoca il fix e non può essere annullato da un replay.
- Salti della stessa sorgente: tolleranza 25 m ridotta da HDOP recente, più spazio percorribile a 15 kn, per intervalli non oltre 30 secondi. Un salto isolato è rifiutato; cinque fix anomali consecutivi entro 12 secondi e 10 m fra loro confermano una nuova posizione. I rifiuti restano nello storico di affidabilità.
- No GPS, No Fix, Error, integrità Unsafe o meno di quattro satelliti recenti della stessa sorgente escludono il candidato. La mancata disponibilità di qualità opzionale non equivale a qualità zero.

### Freschezza e scadenza dinamica

```text
validityMs = min(240000, max(15000, 50 / referenceSpeedMps * 1000))
referenceSpeedMps zero o assente: validityMs = 240000
expiresAt = timestamp originale del fix + validityMs
STALE quando now >= expiresAt
```

La scadenza temporale non è un controllo sulla correttezza delle coordinate. I 50 m sono un riferimento di spostamento possibile, non una certificazione di accuratezza; il minimo di 15 secondi può corrispondere a più di 50 m alle alte velocità.

Si usa la stessa velocità propria prudenziale per tutte le sorgenti: provvisoriamente il massimo delle ultime SOG valide per sorgente, ricevute con timestamp non futuro e vecchie di meno di 15 secondi. Null e valori invalidi non diventano zero. In assenza di SOG recente si usa il limite massimo di 4 minuti, senza dichiarare la barca ferma. Il riferimento sarà sostituibile con l’uscita del futuro normalizzatore della velocità. La finestra è rivalutata ai tick usando il riferimento corrente.

### Tre punteggi

| Componente | Peso | Formula del fattore 0..1 |
| --- | ---: | --- |
| Freschezza | 50 | max(0, min(1, 1 − età / validityMs)) |
| Affidabilità osservata (coherence nel codice) | 30 | fix accettati / osservazioni ordinate ricevute |
| Qualità GNSS dichiarata | 20 | media pesata degli indicatori disponibili della stessa sorgente |

Score = 100 × somma(fattore × peso) / somma dei pesi disponibili. Sorgenti stale/invalide escluse prima del confronto. Tipo GNSS/AIS, frequenza, regolarità e ritardo non assegnano punti separati; tipo e metriche temporali restano diagnostici. Dispersione e confronto con velocità non sono più componenti dello score e non vengono calcolati nel ciclo di selezione; le funzioni sperimentali in gpsQuality rimangono testabili separatamente.

Indicatori GNSS validi per 30 secondi. Metodo e HDOP: peso interno 4; integrità: 2; satelliti: 1. Metodo: GNSS fix 0,6; DGNSS 0,8; precise GNSS/RTK float 0,9; RTK fixed 1; estimated 0,2; manual/simulator 0,1. Integrità safe 1, caution 0,3. HDOP: 1/max(1,HDOP), se positivo. Satelliti: min(1,n/12). Gli indicatori non riconosciuti o assenti sono esclusi.

### Storico e isteresi

Parametri in testa a GpsNormalizer: finestra 15 minuti, massimo 1800 elementi per buffer e sorgente, massimo 16 sorgenti, rimozione sorgenti inattive dopo 30 minuti. Ad altissima frequenza il tetto numerico può ridurre la copertura effettiva; la diagnostica espone conteggi e durata. Gli errori recenti restano fino all’uscita dallo storico o dal limite numerico. Lo stesso timestamp revocato con null sostituisce l’osservazione.

- Prima scelta: migliore candidata utilizzabile, poi timestamp più recente e identità per spareggio deterministico. Nessuna preferenza fissa GPS/AIS a parità di qualità.
- Corrente utilizzabile: vantaggio di almeno 15 punti mantenuto per almeno 5 secondi, almeno 3 fix distinti della candidata estesi su almeno 5 secondi.
- Corrente stale o invalida: failover alla migliore utilizzabile al tick successivo senza attendere la promozione.
- Nessuna riserva: posizione null e stato STALE/INVALID/UNAVAILABLE.
- Nessuna regola aggiuntiva al 50% della validità. I tick ripetuti non maturano fix per promozioni o motion tracker.

### Contratto in uscita e consumatori

Lo snapshot contiene sampledAt e measurements['navigation.position']: value, valid, status, source/sourceType, sourceScore, timestamp originale, receivedAt, ageMs, validityMs, expiresAt, referenceSpeedMps, observationId, isNewObservation, sourceChanged e selectionReason.

- La freschezza progressiva serve allo score interno. I consumatori applicano expiresAt, senza ricostruire la politica di velocità. Alla scadenza il dato non deve restare utilizzabile durante un’interruzione degli aggiornamenti.
- WindEngine rifiuta navigation.position anche dentro processIncomingDelta: applyNormalizedPosition è il solo ingresso operativo GPS. WindEngine conserva la misura e il timestamp, applica la scadenza assoluta e fornisce la stessa scadenza ad AIS e OwnMotionState. Il tracker non riceve una nuova osservazione rileggendo lo stesso fix.
- I frame live/mixed espongono positionMeasurement. La GUI traduce timestamp e scadenza dall’orologio del server a quello locale usando la stessa differenza; null invalida subito. Prua, SOG e gli altri sensori mantengono le proprie scadenze.
- Modalità mista: posizione sintetica mai inventata; il limite GPS è quello del Normalizer, non un ulteriore limite fisso di 30 secondi. Server precedenti senza metadati conservano il ripiego legacy.
- GUI/debug e consumatori senza expiresAt mantengono compatibilità con il limite fisso precedente; la simulazione pura mantiene i propri fix sintetici.
- Nessuna media fra sorgenti diverse. Il filtro del CCRP usa alpha 0,15 fino a 1 kn e 0,65 da 3 kn, scalato per il tempo fra fix; senza SOG contemporanea usa la risposta rapida. Un fix ripetuto non aggiorna la media. Il filtro riparte dal nuovo CCRP dopo un cambio sorgente, un intervallo oltre 10 secondi o una separazione oltre 50 m. Il cambio sorgente può quindi introdurre una discontinuità, segnalata da `sourceChanged`; non si applica un trasferimento morbido fra antenne.

### Verifiche

[Test della scadenza dinamica](../test/gpsFreshness.test.js): cadenza AIS di tre minuti, estremi 15 s/4 minuti, riferimento comune, velocità assente, failover, tre componenti, memoria limitata, passaggio della scadenza a Wind/tracker/GUI e orologi client differenti.

[Test del flusso](../test/sensorPipeline.test.js) e [migrazione](../test/normalizedPosition.test.js): ricezione, ordinamento, reset, replay, lock, promozione con nuovi fix e blocco degli ingressi GPS diretti. La disponibilità delle sorgenti e il comportamento in navigazione restano da verificare sui dispositivi. Nessuna pubblicazione o riavvio del Cerbo effettuati da questi test.

## Prima migrazione SOG — 27 ottobre 2026

`SignalKReceiver` acquisisce già navigation.speedOverGround di tutte le sorgenti a frequenza nativa. SensorNormalizer inoltra la SOG sia al contesto GPS sia al nuovo [SogNormalizer](../sensors/02_select/sensorNormalizer/SogNormalizer.js). Snapshot comune a 1 Hz e passaggio invariato in SensorDerivedData.

### Controlli e selezione

- Dato ricevuto in m/s, numerico finito fra 0 e 25,72 (limite precedente, circa 50 kn); zero è misurato, null/assenza non diventano zero. Provenienza e timestamp obbligatori, non futuro né già scaduto.
- Ordinamento per sorgente; duplicati/replay non maturano frequenza, lock o nuove osservazioni. Null allo stesso timestamp revoca il valore; un replay non lo ripristina. Un nuovo valore invalido rende non utilizzabile quella sorgente, senza scegliere un valore inventato.
- Scadenza SOG invariata a 5 secondi. Nessuna estensione automatica dal timeout GPS, nessuna stima dagli spostamenti, media, filtro di accelerazione o confronto con altre misure in questa fase.
- Due componenti, pesi configurabili iniziali pari a 50: frequenza e freschezza. Frequenza = min(1,1000/intervallo mediano in ms dei fix distinti validi); beneficio saturato a 1 Hz. Freschezza = max(0,min(1,1−età/5000)). Media pesata normalizzata su 100 delle componenti disponibili; con un solo fix frequenza non disponibile e non inventata.
- Storico degli istanti: 60 secondi, massimo 120 fix per sorgente, massimo 16 sorgenti, eliminazione dopo 30 minuti senza ricezione. Sono parametri in testa a SogNormalizer.
- Lock della sorgente corrente utilizzabile. Promozione: almeno 15 punti di vantaggio per 5 secondi, almeno 3 nuovi fix della candidata estesi su almeno 5 secondi. Se la corrente scade/è invalida, failover immediato al tick successivo alla migliore valida. Spareggio iniziale: timestamp più recente, poi identità deterministica; a parità non forzare cambio del lock.
- Nessuna preferenza automatica per la sorgente scelta dal GPS. Diagnostica tramite getSogSourceDiagnostics: score, frequenza, freschezza, intervallo tipico, età e selezione.

### Distribuzione

WindEngine.applyNormalizedSog riceve il valore da DerivedData tramite index, conserva timestamp e scadenza, espone null se inutilizzabile. Non ripete i controlli fisici del Normalizer: applica il risultato e rispetta expiresAt durante un’interruzione. I calcoli Wind consumano questa stessa SOG risolta, senza un secondo timeout indipendente. WindEngine.processIncomingDelta rifiuta il path SOG; la sottoscrizione legacy del plugin lo esclude e ignora eventuali consegne accidentali. Errori del ramo sensori invalidano sia GPS sia SOG.

AIS legge la SOG propria esclusivamente dallo store Wind alimentato da DerivedData: nessun ripiego su getSelfPath. La selezione SOG dei target AIS esterni non cambia. I frame live/mixed portano normalizedSog e sogMeasurement; la GUI li applica autorevolmente anche quando una riserva ha timestamp meno recente e blocca gli ingressi SOG diretti da websocket dopo l’aggancio alla sessione normalizzata. La simulazione pura resta sintetica; i server precedenti senza flag mantengono il percorso GUI legacy.

Tutti i calcoli Wind, storico SOG, vettori e tracker usano quindi il valore selezionato, mantenendo le attuali scadenze. Il futuro riferimento di SOG calcolata dal GPS e la selezione più potente non sono implementati qui.

Verifiche: [SOG e lock](../test/sogNormalizer.test.js), [storico SOG](../test/windSogValidity.test.js), [integrazione plugin](../test/sensorPipeline.test.js). Nessuna pubblicazione, modifica della modalità del Cerbo o riavvio per queste prove.

## Prima migrazione AWS — 27 ottobre 2026

`environment.wind.speedApparent` segue il medesimo ingresso operativo di GPS e SOG:
SignalKReceiver (tutte le sorgenti, cadenza originale) → SensorNormalizer →
[AwsNormalizer](../sensors/02_select/sensorNormalizer/AwsNormalizer.js) → snapshot comune a
1 Hz → SensorDerivedData → WindEngine / frame live e mixed / GUI.

- Valori ricevuti in m/s: numeri finiti fra 0 e 51,44, come il precedente limite AWS.
  Zero è misurato; null, assenza e valori invalidi non diventano bonaccia.
- Scadenza a 5 secondi dal timestamp originale. Riletture e tick a 1 Hz non
  rinnovano il dato. Timestamp mancante, futuro, scaduto e replay sono rifiutati.
- Selezione indipendente da SOG/GPS: frequenza 50 e freschezza 50, con le stesse
  formule e regole di lock/failover della SOG sopra descritte. Storico degli
  istanti 60 secondi / 120 campioni / 16 sorgenti, rimozione dopo 30 minuti.
- La logica comune di selezione è in
  [ReceivedValueNormalizer](../sensors/02_select/sensorNormalizer/ReceivedValueNormalizer.js);
  SogNormalizer e AwsNormalizer dichiarano separatamente percorso, limiti e
  configurazione. Nessuna media fra sorgenti, correzione o filtro delle raffiche
  nel normalizer. L'uscita è l'ultimo valore della sorgente selezionata.
- `applyNormalizedAws` è l'unico ingresso AWS in WindEngine: il percorso delta
  diretto e la vecchia sottoscrizione sono esclusi. Il motore conserva la scadenza
  assoluta e la rispetta anche se il produttore si interrompe; AWS risolta alimenta
  anche TWA/TWS di ripiego e la ponderazione dello storico TWD.
- I frame espongono `normalizedAws` e `awsMeasurement`, inclusa sorgente,
  timestamp, età, validità, score e scadenza. In live/mixed la GUI segue la scelta
  server anche se una riserva ha un timestamp precedente; traduce il tempo in
  quello locale senza attribuire freschezza al polling. Il websocket AWS diretto
  non sovrascrive questo ingresso dopo l'aggancio alla sessione normalizzata.
- La simulazione pura resta sintetica; server precedenti senza flag mantengono
  la compatibilità GUI. Il dev bridge usa la misura normalizzata fornita dal
  plugin installato: per provare il selettore nuovo sui sensori reali occorre
  installare questa versione sul server.
- Storico AWS/TWS e filtro delle raffiche sostenute rimangono in WindEngine,
  con campionamento a 1 Hz e formule invariate. Nessun nuovo timestamp AIS.

Verifiche automatiche: [AWS](../test/awsNormalizer.test.js),
[flusso plugin](../test/sensorPipeline.test.js),
[raffiche](../test/windGust.test.js),
[campionamento](../test/windSampling.test.js). La selezione e la variabilità delle
sorgenti di vento reali restano da osservare dopo l'installazione della beta.


## STW, TWS ricevuto e profondità — 27 ottobre 2026

Tre normalizer di categoria riutilizzano ReceivedValueNormalizer, il selettore
comune a SOG e AWS rinominato per includere misure scalari non di velocità.
La configurazione comune di score/lock/memoria è in testa a quel modulo; ogni
categoria dichiara percorso, unità implicita Signal K, limiti e scadenza.

| Categoria | Path | Intervallo valido | Scadenza |
| --- | --- | --- | --- |
| STW | navigation.speedThroughWater | 0–25,72 m/s | 5 s |
| TWS ricevuto | environment.wind.speedTrue | 0–51,44 m/s | 5 s |
| Profondità | environment.depth.belowTransducer | −2–500 m | 5 s |

Valgono gli stessi score frequenza/freschezza 50/50, lock, promozione
15 punti / 5 secondi / 3 osservazioni reali e failover immediato delle altre
misure scalari. Uno snapshot comune a 1 Hz conserva valori e timestamp originali;
null, replay e polling non producono zero né nuova freschezza. In particolare
zero profondità è valido, così come STW/TWS zero. I limiti sono quelli già usati
in Wind: non vengono aggiunti filtri fisici, medie fra sorgenti o correzioni.
La profondità resta riferita al trasduttore: nessuna fusione con depthBelowKeel o
con valori riferiti alla superficie.

Index inoltra esclusivamente le misure da SensorDerivedData tramite
applyNormalizedStw/Tws/Depth. Le sottoscrizioni legacy e processIncomingDelta
non alimentano più questi path. Anche il contesto vento del tracker AIS legge
il TWS ricevuto dal nuovo ingresso, senza un ripiego alla cache Signal K.
I consumatori rispettano expiresAt senza rinnovarlo al campionamento.

I frame live/mixed aggiungono normalizedStw/Tws/Depth e
stwMeasurement/twsMeasurement/depthMeasurement. La GUI accetta la scelta
autorevole anche con riserva più vecchia, converte il timestamp rispetto
all'orologio server ed esclude i delta websocket dei canali normalizzati.
Simulazione pura e compatibilità con server precedenti restano separate.

TWS calcolato: il normalizer tratta solo il valore ricevuto. Priorità TWS nativo
valido, ripiego vettoriale e formula VMG restano negli attuali resolver Wind e
frontend; lo spostamento dei calcoli in SensorDerivedData è un passo successivo.
VMG non è oggi un ingresso strumentale: deriva da velocità utilizzabile e TWA.
Il minimo della profondità nello storico e il filtro delle raffiche TWS/AWS
rimangono invariati in WindEngine. Le altre misure principali ancora da migrare
sono angolari (AWA, TWA, TWD, heading e COG) e l'assetto.

Verifiche: [scalari e distribuzione](../test/scalarSensors.test.js),
[flusso plugin](../test/sensorPipeline.test.js),
[TWS nativo e ripiego](../test/windTwsValidity.test.js),
[VMG](../test/windVmgValidity.test.js),
[profondità](../test/windDepthValidity.test.js). La prova con i sensori reali
richiede l'installazione della versione aggiornata, senza riavvii durante i test.


## Angoli ricevuti e VMG derivata — 27 ottobre 2026

[AngleNormalizer](../sensors/02_select/sensorNormalizer/AngleNormalizer.js) applica la stessa
selezione frequenza/freschezza, lock, isteresi e failover di ReceivedValueNormalizer
indipendentemente per ogni path in
[angularSensorPaths.json](../shared/angularSensorPaths.json):

- environment.wind.angleApparent (AWA)
- environment.wind.angleTrueWater (TWA nativo)
- environment.wind.directionTrue (TWD nativo)
- navigation.courseOverGroundTrue (COG)
- navigation.headingTrue e navigation.headingMagnetic

Limiti precedenti conservati: radianti finiti fra −2π e +2π, zero valido,
scadenza 5 secondi dal timestamp originale. Nessuna media fra sorgenti, nessun
filtro di rotazione, correzione o dato ricostruito nel normalizer. Anche 359°→1°
resta una scelta fra misure reali, senza media aritmetica a 180°. Lo snapshot a
1 Hz non rinnova i timestamp né crea nuovi fix. DerivedData conserva i segni
ricevuti; Wind applica la precedente rappresentazione canonica 0..2π.

Index trasferisce gli angoli con applyNormalizedAngle e invalida anche questi
canali in caso di errore del ramo. Il percorso delta Wind e la sottoscrizione
legacy li escludono. La selezione della prua vera e magnetica è indipendente:
la risoluzione successiva conserva la priorità magnetica + WMM, poi prua vera,
poi COG con SOG valida >0,77 m/s. Il COG di ripiego non viene scritto come
misura ricevuta di prua. Il contesto vento e la navigazione propria di AIS
consumano gli ingressi selezionati e le relative scadenze.

Frame live/mixed: normalizedAngles e angleMeasurements indicizzato per path.
La GUI usa il medesimo ingresso autorevole degli scalari, ammettendo una riserva
con timestamp precedente ed escludendo sovrascritture dal websocket. In
simulazione pura normalizedAngles=false e angleMeasurements=null. Il dev bridge
usa le misure del plugin installato; i nuovi selettori richiedono l'installazione
sul server per la verifica con sorgenti reali.

### Primo calcolo trasferito: VMG

SensorDerivedData produce derived.vmg tramite
[derivedData/vmg.js](../sensors/04_derive/derivedData/vmg.js). Le misure ricevute rimangono
separate in measurements, senza inventare un input strumentale VMG.

- Velocità: STW valida, con il precedente ripiego SOG quando STW manca o quando
  STW <0,25 m/s e SOG >0,77 m/s.
- Angolo: TWA ricevuto valido; se manca, si usa il precedente calcolo vettoriale
  AWS/AWA/velocità solo per ottenere l'angolo necessario alla VMG. Un vettore con
  modulo ≤0,05 m/s non determina un angolo valido.
- Formula invariata: abs(velocità × cos(TWA)), in m/s; anche in poppa resta positiva.
  Mancanza/scadenza degli ingressi dà null; zero misurato resta valido.
- Metadati: source=DERIVED, calculation, inputs con sorgenti e tempi originali,
  timestamp minimo e expiresAt minimo fra le dipendenze realmente utilizzate.
  Un polling o un tick senza nuovi ingressi non rinnova la scadenza/observationId.

WindEngine riceve applyDerivedVmg, verifica la scadenza e popola lo storico:
non calcola più la VMG. I frame espongono derivedVmg e vmgMeasurement. La GUI
live/mixed usa il valore server e traduce la scadenza sull'orologio locale;
il vecchio calcolo frontend rimane solo per compatibilità con server precedenti
o simulazione locale non condivisa. La simulazione condivisa pura richiama la
stessa funzione di derivazione, con ingressi sintetici marcati SIMULATION.

Restano da trasferire gli altri calcoli Wind (vento risolto, prua WMM e leeway).
Assetto non migrato. Nessuna modifica a soglie collisione, medie, raffiche o
conservazione degli storici.

Verifiche: [angoli](../test/angleNormalizer.test.js),
[VMG derivata e client con orologi diversi](../test/derivedVmg.test.js),
[flusso plugin](../test/sensorPipeline.test.js). Test automatici separati dalla
verifica con sensori reali dopo l'installazione.
