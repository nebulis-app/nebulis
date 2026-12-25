/**
 * Human text for an alert, in the language chosen in the alert options.
 *
 * The server has no i18n framework (the web client's locale files are bundled
 * into the SPA), and alerts are a handful of short sentences, so the strings
 * live here, one table per language. Every table has the same keys; the
 * parity test in tests/backend/alertMessages.test.ts keeps it that way.
 */
import type {
  AlertDetails, AlertEvent, AlertLanguage, AsiairTroubleAlertData, CalibrationMissingSet, ClearNightAlertData, GoalCloseAlertData, ImportAlertData,
  PoorNightAlertData, WatchdogAlertData,
} from './types.js';

export interface AlertMessage {
  title: string;
  body: string;
  /** Where a tap on a phone's notification lands, when this message wants somewhere other than the event's usual place. */
  deepLink?: string | null;
  /** Short tags for ntfy (rendered as emoji or labels there). */
  tags: string[];
  /** A link worth opening, when there is one. */
  url: string | null;
  /**
   * The first line of `body`, set when it is the answer a person wants at a glance. A phone shows it under the title, in larger type, and
   * leaves the rest of `body` below; every other channel still gets the whole body.
   */
  lead: string | null;
}

type Vars = Record<string, string | number>;

const STRINGS = {
  en: {
    transitTitleMoon: 'ISS crosses the Moon in {when}',
    transitTitleSun: 'ISS crosses the Sun in {when}',
    transitTime: 'At {time}, for {duration} s.',
    transitInBand: 'You are inside the band, {distance} from the center line.',
    transitDrive: 'The center line is {distance} to the {dir}: the band is {width} wide.',
    transitDay: 'Times from orbit data {hours} h old: they will be worked out again 2 hours before.',
    transitFinal: 'Worked out again with orbit data {hours} h old. Check once more right before.',
    transitSolar: 'Solar filter on the telescope and the finder, always.',
    issTitle: 'ISS in {minutes} min: {site}',
    issBody: 'From {from} at {start}, highest {alt}° {peak} at {top}, then {to} at {end}',
    issShadow: 'It fades into Earth\'s shadow before it sets.',
    issMag: 'Magnitude {mag}',
    issStale: 'Orbit data {days} days old: times may be minutes off.',
    issCompass: 'N,NE,E,SE,S,SW,W,NW',
    issPeakDir: 'in the {dir}',
    importFinishedTitle: '{count} new files from {origin}',
    importFinishedBody: '{objects}',
    importFinishedNoObjects: 'Open the library to see them.',
    importFailedTitle: 'Import failed: {origin}',
    importFailedBody: '{error}',
    originFolder: 'a local folder',
    originTelescope: 'the telescope',
    more: '+{count} more',
    clearTitle: 'Clear tonight: {site}',
    clearAllNight: 'All night, {start} to {end}',
    clearPartial: '{clear} of {dark} clear, best {start} to {end}',
    clearMoon: 'Moon {illum}%, down for {down}',
    clearMoonUp: 'Moon {illum}%, up the whole time',
    clearConditions: 'Seeing {label}, clouds up to {pct}%',
    clearClouds: 'Clouds up to {pct}%',
    clearMoonSets: 'Moon {illum}%, sets {time}',
    clearMoonRises: 'Moon {illum}%, rises {time}',
    clearMoonNone: 'Moon {illum}%, no interference',
    clearDewLikely: 'Dew likely from {time}, low {temp}',
    clearDewPossible: 'Dew possible from {time}, low {temp}',
    clearDewNone: 'No dew expected, low {temp}',
    clearPlan: 'Planned: {objects}',
    clearPlanNone: 'Nothing planned. Tap to plan.',
    dewTitle: 'Dew warning: {site}',
    dewLikely: 'Dew likely from {time}',
    dewPossible: 'Dew possible from {time}',
    dewLow: 'Low {temp}. Start your dew heater.',
    stalledTitle: 'Imaging stopped: {target}',
    stalledBody: 'No new frame for {minutes} minutes. The telescope may have stopped: clouds, lost tracking, or its app was closed.',
    stalledFrames: '{frames} frames tonight',
    storageTitle: 'Storage nearly full: {telescope}',
    storageBody: 'About {minutes} minutes of imaging left on the telescope ({free} GB free). Imaging stops saving frames when it is full.',
    batteryTitle: 'Low battery: {telescope}',
    batteryBody: '{percent}% left and it is not charging. It may stop before the night is over.',
    batteryMinutes: 'About {minutes} minutes at this rate.',
    droppingTitle: 'Frames being thrown away: {target}',
    droppingBody: '{dropped} of {total} frames dropped ({percent}%). Check focus, tracking and cloud.',
    droppingDawnBody: '{dropped} of {total} frames dropped ({percent}%). The sky is getting light, so you can stop the run.',
    cloudsTitle: 'Clouds arriving: {site}',
    cloudsBody: '{percent}% cloud forecast from {time}. The telescope is imaging now.',
    goalReachedTitle: 'Goal reached: {object}',
    goalReachedLine: '{goal} {filter} reached',
    goalReachedLineNoFilter: '{goal} reached',
    goalReachedComplete: 'Every goal on it is reached.',
    goalCloseTitleOne: 'Goal within reach tonight: {object}',
    goalCloseTitleMany: '{count} goals within reach tonight',
    goalCloseLine: '{object}: {left} {filter} left, {up} clear tonight',
    goalCloseLineNoFilter: '{object}: {left} left, {up} clear tonight',
    poorTitle: 'Poor night: {object}',
    calTitle: 'Calibration missing for tonight',
    calTitleOne: 'Calibration missing for {object} tonight',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat darks or bias for the flats',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'for {objects}',
    poorKept: '{date}: {kept}% of {frames} frames kept, against {usual}% on its other nights',
    poorScore: 'Frame score {score}, usually {usual}.',
    thisTelescope: 'the telescope',
    watchdogSoft: 'soft focus',
    watchdogClouds: 'clouds',
    watchdogTrails: 'trailing',
    watchdogSpots: 'dew spots',
    watchdogTitle: '{object}: {problem}',
    watchdogLine: '{count} of the last {window} frames: {problem}',
    watchdogSoftDetail: 'FWHM {value} against {typical} earlier tonight',
    watchdogCloudsDetail: '{value} fewer stars than earlier tonight',
    watchdogTrailsDetail: 'Stars stretched {value}:1',
    watchdogSpotsDetail: '{value} round shadows the other frames lack',
    watchdogSoftAdvice: 'Check the focus.',
    watchdogCloudsAdvice: 'Clouds or haze?',
    watchdogTrailsAdvice: 'Check the guiding and the mount.',
    watchdogSpotsAdvice: 'Dew or frost on the optics? Check the dew heater.',
    watchdogLastFrame: 'Last frame: {frame}',
    watchdogRecoveredTitle: '{object}: back to normal',
    watchdogRecoveredBody: 'The last {window} frames are good again: no more {problem}.',
    asiairGuiding: 'guiding lost',
    asiairAutofocus: 'autofocus failed',
    asiairFocusDrift: 'focus drifting',
    asiairTitle: '{telescope}: {trouble}',
    asiairGuidingStopped: 'Not guiding for {minutes} min while taking light frames ({state}).',
    asiairGuidingLosses: 'The guide star was lost {count} times in the last 10 minutes.',
    asiairGuidingAdvice: 'Clouds, the guide star, or the mount?',
    asiairAutofocusBody: 'The last autofocus did not find focus. Frames may be soft until the next one.',
    asiairDriftBody: 'Autofocus star size {hfd} against {first} at the first autofocus tonight with this filter.',
    asiairDriftAdvice: 'Dew on the optics, or the focuser slipping?',
    asiairTarget: 'Target: {target}',
    asiairRecoveredTitle: '{telescope}: back to normal',
    asiairGuidingBack: 'Guiding again.',
    asiairAutofocusBack: 'An autofocus succeeded again.',
    asiairDriftBack: 'Autofocus star size {hfd}, close to {first} again.',
    seeing1: 'excellent', seeing2: 'good', seeing3: 'average', seeing4: 'poor', seeing5: 'bad',
    updateTitle: 'Nebulis {version} is available',
    updateBody: 'You are on {current}. Open Settings to update.',
    testTitle: 'Nebulis test alert',
    testBody: 'Alerts to this channel work. Choose which ones you get in Settings → Alerts.',
    decimal: '.',
  },
  fr: {
    transitTitleMoon: 'L\'ISS passe devant la Lune dans {when}',
    transitTitleSun: 'L\'ISS passe devant le Soleil dans {when}',
    transitTime: 'À {time}, pendant {duration} s.',
    transitInBand: 'Vous êtes dans la bande, à {distance} de la ligne centrale.',
    transitDrive: 'La ligne centrale est à {distance} au {dir} : la bande fait {width} de large.',
    transitDay: 'Heures tirées de données d\'orbite vieilles de {hours} h : elles seront recalculées 2 heures avant.',
    transitFinal: 'Recalculé avec des données d\'orbite vieilles de {hours} h. Vérifiez encore juste avant.',
    transitSolar: 'Filtre solaire sur le télescope et le chercheur, toujours.',
    issTitle: 'ISS dans {minutes} min : {site}',
    issBody: 'Depuis le {from} à {start}, au plus haut {alt}° {peak} à {top}, puis vers le {to} à {end}',
    issShadow: 'Elle disparaît dans l\'ombre de la Terre avant de se coucher.',
    issMag: 'Magnitude {mag}',
    issStale: 'Données d\'orbite vieilles de {days} jours : les heures peuvent varier de quelques minutes.',
    issCompass: 'N,NE,E,SE,S,SO,O,NO',
    issPeakDir: 'au {dir}',
    importFinishedTitle: '{count} nouveaux fichiers depuis {origin}',
    importFinishedBody: '{objects}',
    importFinishedNoObjects: 'Ouvrez la bibliothèque pour les voir.',
    importFailedTitle: "Échec de l'import : {origin}",
    importFailedBody: '{error}',
    originFolder: 'un dossier local',
    originTelescope: 'le télescope',
    more: 'et {count} autres',
    clearTitle: 'Nuit dégagée ce soir : {site}',
    clearAllNight: 'Toute la nuit, de {start} à {end}',
    clearPartial: '{clear} dégagées sur {dark}, meilleur créneau de {start} à {end}',
    clearMoon: 'Lune à {illum} %, sous l’horizon pendant {down}',
    clearMoonUp: 'Lune à {illum} %, levée pendant tout ce temps',
    clearConditions: 'Seeing {label}, nuages jusqu’à {pct} %',
    clearClouds: 'Nuages jusqu’à {pct} %',
    clearMoonSets: 'Lune à {illum} %, se couche à {time}',
    clearMoonRises: 'Lune à {illum} %, se lève à {time}',
    clearMoonNone: 'Lune à {illum} %, sans gêne',
    clearDewLikely: 'Rosée probable dès {time}, minimum {temp}',
    clearDewPossible: 'Rosée possible dès {time}, minimum {temp}',
    clearDewNone: 'Pas de rosée prévue, minimum {temp}',
    clearPlan: 'Prévu : {objects}',
    clearPlanNone: 'Rien de prévu. Touchez pour planifier.',
    dewTitle: 'Alerte rosée : {site}',
    dewLikely: 'Rosée probable dès {time}',
    dewPossible: 'Rosée possible dès {time}',
    dewLow: 'Minimum {temp}. Allumez votre résistance anti-buée.',
    stalledTitle: 'Imagerie arrêtée : {target}',
    stalledBody: 'Aucune nouvelle image depuis {minutes} minutes. Le télescope s\'est peut-être arrêté : nuages, suivi perdu ou appli fermée.',
    stalledFrames: '{frames} images cette nuit',
    storageTitle: 'Stockage presque plein : {telescope}',
    storageBody: 'Il reste environ {minutes} minutes de prise de vue sur le télescope ({free} Go libres). L\'enregistrement des images s\'arrête quand il est plein.',
    batteryTitle: 'Batterie faible : {telescope}',
    batteryBody: 'Il reste {percent} % et elle ne charge pas. Le télescope peut s\'arrêter avant la fin de la nuit.',
    batteryMinutes: 'Environ {minutes} minutes à ce rythme.',
    droppingTitle: 'Images écartées : {target}',
    droppingBody: '{dropped} images sur {total} écartées ({percent} %). Vérifiez la mise au point, le suivi et les nuages.',
    droppingDawnBody: '{dropped} images sur {total} écartées ({percent} %). Le jour se lève, vous pouvez arrêter la session.',
    cloudsTitle: 'Nuages en approche : {site}',
    cloudsBody: '{percent} % de nuages prévus dès {time}. Le télescope prend des images en ce moment.',
    goalReachedTitle: 'Objectif atteint : {object}',
    goalReachedLine: 'Objectif de {goal} en {filter} atteint',
    goalReachedLineNoFilter: 'Objectif de {goal} atteint',
    goalReachedComplete: 'Tous ses objectifs sont atteints.',
    goalCloseTitleOne: 'Objectif à portée ce soir : {object}',
    goalCloseTitleMany: '{count} objectifs à portée ce soir',
    goalCloseLine: '{object} : encore {left} en {filter}, {up} de ciel dégagé ce soir',
    goalCloseLineNoFilter: '{object} : encore {left}, {up} de ciel dégagé ce soir',
    poorTitle: 'Nuit médiocre : {object}',
    calTitle: 'Calibration manquante pour cette nuit',
    calTitleOne: 'Calibration manquante pour {object} cette nuit',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat-darks ou bias pour les flats',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'pour {objects}',
    poorKept: '{date} : {kept} % des {frames} images gardées, contre {usual} % les autres nuits',
    poorScore: 'Score des images {score}, habituellement {usual}.',
    thisTelescope: 'le télescope',
    watchdogSoft: 'mise au point floue',
    watchdogClouds: 'nuages',
    watchdogTrails: 'étoiles allongées',
    watchdogSpots: 'taches de rosée',
    watchdogTitle: '{object} : {problem}',
    watchdogLine: '{count} des {window} dernières images : {problem}',
    watchdogSoftDetail: 'FWHM {value} contre {typical} plus tôt dans la nuit',
    watchdogCloudsDetail: '{value} d’étoiles en moins que plus tôt dans la nuit',
    watchdogTrailsDetail: 'Étoiles étirées à {value}:1',
    watchdogSpotsDetail: '{value} ombres rondes absentes des autres images',
    watchdogSoftAdvice: 'Vérifiez la mise au point.',
    watchdogCloudsAdvice: 'Nuages ou voile ?',
    watchdogTrailsAdvice: 'Vérifiez le guidage et la monture.',
    watchdogSpotsAdvice: 'Rosée ou givre sur l’optique ? Vérifiez la résistance anti-buée.',
    watchdogLastFrame: 'Dernière image : {frame}',
    watchdogRecoveredTitle: '{object} : retour à la normale',
    watchdogRecoveredBody: 'Les {window} dernières images sont de nouveau bonnes : plus de {problem}.',
    asiairGuiding: 'guidage perdu',
    asiairAutofocus: 'autofocus en échec',
    asiairFocusDrift: 'mise au point qui dérive',
    asiairTitle: '{telescope} : {trouble}',
    asiairGuidingStopped: 'Pas de guidage depuis {minutes} min pendant les poses de lights ({state}).',
    asiairGuidingLosses: 'Étoile guide perdue {count} fois ces 10 dernières minutes.',
    asiairGuidingAdvice: 'Nuages, étoile guide ou monture ?',
    asiairAutofocusBody: 'Le dernier autofocus n’a pas trouvé la mise au point. Les images peuvent être floues jusqu’au prochain.',
    asiairDriftBody: 'Taille des étoiles à l’autofocus : {hfd} contre {first} au premier autofocus de la nuit avec ce filtre.',
    asiairDriftAdvice: 'Buée sur l’optique, ou focuser qui glisse ?',
    asiairTarget: 'Cible : {target}',
    asiairRecoveredTitle: '{telescope} : retour à la normale',
    asiairGuidingBack: 'Le guidage a repris.',
    asiairAutofocusBack: 'Un autofocus a de nouveau réussi.',
    asiairDriftBack: 'Taille des étoiles à l’autofocus : {hfd}, de nouveau proche de {first}.',
    seeing1: 'excellent', seeing2: 'bon', seeing3: 'moyen', seeing4: 'médiocre', seeing5: 'mauvais',
    updateTitle: 'Nebulis {version} est disponible',
    updateBody: 'Version installée : {current}. Ouvrez les paramètres pour mettre à jour.',
    testTitle: 'Alerte de test Nebulis',
    testBody: 'Les alertes vers ce canal fonctionnent. Choisissez lesquelles recevoir dans Paramètres → Alertes.',
    decimal: ',',
  },
  de: {
    transitTitleMoon: 'ISS vor dem Mond in {when}',
    transitTitleSun: 'ISS vor der Sonne in {when}',
    transitTime: 'Um {time}, für {duration} s.',
    transitInBand: 'Sie stehen im Streifen, {distance} von der Zentrallinie.',
    transitDrive: 'Die Zentrallinie liegt {distance} im {dir}: Der Streifen ist {width} breit.',
    transitDay: 'Zeiten aus {hours} h alten Bahndaten: Sie werden 2 Stunden vorher neu berechnet.',
    transitFinal: 'Mit {hours} h alten Bahndaten neu berechnet. Prüfen Sie es kurz vorher noch einmal.',
    transitSolar: 'Sonnenfilter auf Teleskop und Sucher, immer.',
    issTitle: 'ISS in {minutes} min: {site}',
    issBody: 'Ab {from} um {start}, am höchsten {alt}° {peak} um {top}, dann {to} um {end}',
    issShadow: 'Sie verschwindet vor dem Untergang im Erdschatten.',
    issMag: 'Helligkeit {mag} mag',
    issStale: 'Bahndaten {days} Tage alt: Die Zeiten können um Minuten abweichen.',
    issCompass: 'N,NO,O,SO,S,SW,W,NW',
    issPeakDir: 'im {dir}',
    importFinishedTitle: '{count} neue Dateien von {origin}',
    importFinishedBody: '{objects}',
    importFinishedNoObjects: 'Öffnen Sie die Bibliothek, um sie zu sehen.',
    importFailedTitle: 'Import fehlgeschlagen: {origin}',
    importFailedBody: '{error}',
    originFolder: 'einem lokalen Ordner',
    originTelescope: 'dem Teleskop',
    more: '+{count} weitere',
    clearTitle: 'Klare Nacht heute: {site}',
    clearAllNight: 'Die ganze Nacht, {start} bis {end}',
    clearPartial: '{clear} von {dark} klar, am besten {start} bis {end}',
    clearMoon: 'Mond {illum} %, unter dem Horizont für {down}',
    clearMoonUp: 'Mond {illum} %, die ganze Zeit über dem Horizont',
    clearConditions: 'Seeing {label}, Bewölkung bis {pct} %',
    clearClouds: 'Bewölkung bis {pct} %',
    clearMoonSets: 'Mond {illum} %, geht um {time} unter',
    clearMoonRises: 'Mond {illum} %, geht um {time} auf',
    clearMoonNone: 'Mond {illum} %, stört kaum',
    clearDewLikely: 'Tau wahrscheinlich ab {time}, Tiefstwert {temp}',
    clearDewPossible: 'Tau möglich ab {time}, Tiefstwert {temp}',
    clearDewNone: 'Kein Tau erwartet, Tiefstwert {temp}',
    clearPlan: 'Geplant: {objects}',
    clearPlanNone: 'Nichts geplant. Zum Planen tippen.',
    dewTitle: 'Tauwarnung: {site}',
    dewLikely: 'Tau wahrscheinlich ab {time}',
    dewPossible: 'Tau möglich ab {time}',
    dewLow: 'Tiefstwert {temp}. Schalten Sie Ihre Tauheizung ein.',
    stalledTitle: 'Aufnahme gestoppt: {target}',
    stalledBody: 'Seit {minutes} Minuten kein neues Bild. Das Teleskop hat möglicherweise angehalten: Wolken, verlorene Nachführung oder seine App wurde geschlossen.',
    stalledFrames: '{frames} Bilder heute Nacht',
    storageTitle: 'Speicher fast voll: {telescope}',
    storageBody: 'Noch etwa {minutes} Minuten Aufnahme auf dem Teleskop ({free} GB frei). Ist es voll, werden keine Bilder mehr gespeichert.',
    batteryTitle: 'Akku schwach: {telescope}',
    batteryBody: 'Noch {percent} % und er lädt nicht. Das Teleskop könnte vor Ende der Nacht ausgehen.',
    batteryMinutes: 'Etwa {minutes} Minuten bei diesem Verbrauch.',
    droppingTitle: 'Bilder werden verworfen: {target}',
    droppingBody: '{dropped} von {total} Bildern verworfen ({percent} %). Prüfen Sie Fokus, Nachführung und Wolken.',
    droppingDawnBody: '{dropped} von {total} Bildern verworfen ({percent} %). Es wird hell, Sie können die Aufnahme stoppen.',
    cloudsTitle: 'Wolken ziehen auf: {site}',
    cloudsBody: '{percent} % Bewölkung ab {time} vorhergesagt. Das Teleskop nimmt gerade auf.',
    goalReachedTitle: 'Ziel erreicht: {object}',
    goalReachedLine: 'Ziel von {goal} {filter} erreicht',
    goalReachedLineNoFilter: 'Ziel von {goal} erreicht',
    goalReachedComplete: 'Alle Ziele für dieses Objekt sind erreicht.',
    goalCloseTitleOne: 'Ziel heute Nacht erreichbar: {object}',
    goalCloseTitleMany: '{count} Ziele heute Nacht erreichbar',
    goalCloseLine: '{object}: noch {left} {filter}, heute Nacht {up} klar',
    goalCloseLineNoFilter: '{object}: noch {left}, heute Nacht {up} klar',
    poorTitle: 'Schwache Nacht: {object}',
    calTitle: 'Kalibrierung fehlt für heute Nacht',
    calTitleOne: 'Kalibrierung für {object} fehlt heute Nacht',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat-Darks oder Bias für die Flats',
    calGain: 'Gain {v}',
    calOffset: 'Offset {v}',
    calFor: 'für {objects}',
    poorKept: '{date}: {kept} % von {frames} Bildern behalten, in den anderen Nächten {usual} %',
    poorScore: 'Bildbewertung {score}, sonst {usual}.',
    thisTelescope: 'das Teleskop',
    watchdogSoft: 'unscharfer Fokus',
    watchdogClouds: 'Wolken',
    watchdogTrails: 'verzogene Sterne',
    watchdogSpots: 'Taufecken',
    watchdogTitle: '{object}: {problem}',
    watchdogLine: '{count} der letzten {window} Aufnahmen: {problem}',
    watchdogSoftDetail: 'FWHM {value} gegenüber {typical} früher in der Nacht',
    watchdogCloudsDetail: '{value} weniger Sterne als früher in der Nacht',
    watchdogTrailsDetail: 'Sterne gestreckt auf {value}:1',
    watchdogSpotsDetail: '{value} runde Schatten, die den anderen Aufnahmen fehlen',
    watchdogSoftAdvice: 'Prüfen Sie den Fokus.',
    watchdogCloudsAdvice: 'Wolken oder Dunst?',
    watchdogTrailsAdvice: 'Prüfen Sie Nachführung und Montierung.',
    watchdogSpotsAdvice: 'Tau oder Reif auf der Optik? Prüfen Sie die Taukappenheizung.',
    watchdogLastFrame: 'Letzte Aufnahme: {frame}',
    watchdogRecoveredTitle: '{object}: wieder normal',
    watchdogRecoveredBody: 'Die letzten {window} Aufnahmen sind wieder gut. Problem behoben: {problem}.',
    asiairGuiding: 'Guiding verloren',
    asiairAutofocus: 'Autofokus fehlgeschlagen',
    asiairFocusDrift: 'Fokus driftet',
    asiairTitle: '{telescope}: {trouble}',
    asiairGuidingStopped: 'Seit {minutes} min kein Guiding während der Light-Aufnahmen ({state}).',
    asiairGuidingLosses: 'Leitstern in den letzten 10 Minuten {count}-mal verloren.',
    asiairGuidingAdvice: 'Wolken, der Leitstern oder die Montierung?',
    asiairAutofocusBody: 'Der letzte Autofokus hat keinen Fokus gefunden. Aufnahmen können bis zum nächsten unscharf sein.',
    asiairDriftBody: 'Sterngröße beim Autofokus {hfd} gegenüber {first} beim ersten Autofokus der Nacht mit diesem Filter.',
    asiairDriftAdvice: 'Tau auf der Optik, oder rutscht der Fokussierer?',
    asiairTarget: 'Ziel: {target}',
    asiairRecoveredTitle: '{telescope}: wieder normal',
    asiairGuidingBack: 'Guiding läuft wieder.',
    asiairAutofocusBack: 'Ein Autofokus war wieder erfolgreich.',
    asiairDriftBack: 'Sterngröße beim Autofokus {hfd}, wieder nahe {first}.',
    seeing1: 'ausgezeichnet', seeing2: 'gut', seeing3: 'mittel', seeing4: 'schlecht', seeing5: 'sehr schlecht',
    updateTitle: 'Nebulis {version} ist verfügbar',
    updateBody: 'Installiert ist {current}. Öffnen Sie die Einstellungen zum Aktualisieren.',
    testTitle: 'Nebulis-Testalarm',
    testBody: 'Alarme an diesen Kanal funktionieren. Wählen Sie unter Einstellungen → Benachrichtigungen aus, welche Sie erhalten.',
    decimal: ',',
  },
  es: {
    transitTitleMoon: 'La ISS cruza la Luna en {when}',
    transitTitleSun: 'La ISS cruza el Sol en {when}',
    transitTime: 'A las {time}, durante {duration} s.',
    transitInBand: 'Está dentro de la franja, a {distance} de la línea central.',
    transitDrive: 'La línea central está a {distance} al {dir}: la franja mide {width} de ancho.',
    transitDay: 'Horas calculadas con datos de órbita de hace {hours} h: se recalcularán 2 horas antes.',
    transitFinal: 'Recalculado con datos de órbita de hace {hours} h. Compruébelo otra vez justo antes.',
    transitSolar: 'Filtro solar en el telescopio y el buscador, siempre.',
    issTitle: 'ISS en {minutes} min: {site}',
    issBody: 'Desde el {from} a las {start}, máxima altura {alt}° {peak} a las {top}, luego hacia el {to} a las {end}',
    issShadow: 'Se desvanece en la sombra de la Tierra antes de ponerse.',
    issMag: 'Magnitud {mag}',
    issStale: 'Datos de órbita de hace {days} días: las horas pueden variar unos minutos.',
    issCompass: 'N,NE,E,SE,S,SO,O,NO',
    issPeakDir: 'al {dir}',
    importFinishedTitle: '{count} archivos nuevos desde {origin}',
    importFinishedBody: '{objects}',
    importFinishedNoObjects: 'Abre la biblioteca para verlos.',
    importFailedTitle: 'La importación falló: {origin}',
    importFailedBody: '{error}',
    originFolder: 'una carpeta local',
    originTelescope: 'el telescopio',
    more: 'y {count} más',
    clearTitle: 'Noche despejada hoy: {site}',
    clearAllNight: 'Toda la noche, de {start} a {end}',
    clearPartial: '{clear} despejadas de {dark}, mejor de {start} a {end}',
    clearMoon: 'Luna al {illum} %, bajo el horizonte durante {down}',
    clearMoonUp: 'Luna al {illum} %, sobre el horizonte todo el tiempo',
    clearConditions: 'Seeing {label}, nubes hasta {pct} %',
    clearClouds: 'Nubes hasta {pct} %',
    clearMoonSets: 'Luna al {illum} %, se pone a las {time}',
    clearMoonRises: 'Luna al {illum} %, sale a las {time}',
    clearMoonNone: 'Luna al {illum} %, sin interferencia',
    clearDewLikely: 'Rocío probable desde las {time}, mínima {temp}',
    clearDewPossible: 'Rocío posible desde las {time}, mínima {temp}',
    clearDewNone: 'Sin rocío previsto, mínima {temp}',
    clearPlan: 'Planificado: {objects}',
    clearPlanNone: 'Nada planificado. Toca para planificar.',
    dewTitle: 'Aviso de rocío: {site}',
    dewLikely: 'Rocío probable desde las {time}',
    dewPossible: 'Rocío posible desde las {time}',
    dewLow: 'Mínima de {temp}. Enciende tu calefactor anticondensación.',
    stalledTitle: 'Captura detenida: {target}',
    stalledBody: 'Sin fotogramas nuevos desde hace {minutes} minutos. Puede que el telescopio se haya detenido: nubes, seguimiento perdido o su app cerrada.',
    stalledFrames: '{frames} fotogramas esta noche',
    storageTitle: 'Almacenamiento casi lleno: {telescope}',
    storageBody: 'Quedan unos {minutes} minutos de captura en el telescopio ({free} GB libres). Cuando se llena, deja de guardar fotogramas.',
    batteryTitle: 'Batería baja: {telescope}',
    batteryBody: 'Queda un {percent} % y no se está cargando. Puede apagarse antes de que acabe la noche.',
    batteryMinutes: 'Unos {minutes} minutos a este ritmo.',
    droppingTitle: 'Fotogramas descartados: {target}',
    droppingBody: '{dropped} de {total} fotogramas descartados ({percent} %). Revisa el enfoque, el seguimiento y las nubes.',
    droppingDawnBody: '{dropped} de {total} fotogramas descartados ({percent} %). Está amaneciendo, puedes detener la captura.',
    cloudsTitle: 'Llegan nubes: {site}',
    cloudsBody: 'Nubosidad del {percent} % prevista desde las {time}. El telescopio está capturando ahora.',
    goalReachedTitle: 'Objetivo alcanzado: {object}',
    goalReachedLine: 'Objetivo de {goal} en {filter} alcanzado',
    goalReachedLineNoFilter: 'Objetivo de {goal} alcanzado',
    goalReachedComplete: 'Todos sus objetivos están alcanzados.',
    goalCloseTitleOne: 'Objetivo al alcance esta noche: {object}',
    goalCloseTitleMany: '{count} objetivos al alcance esta noche',
    goalCloseLine: '{object}: faltan {left} en {filter}, {up} despejadas esta noche',
    goalCloseLineNoFilter: '{object}: faltan {left}, {up} despejadas esta noche',
    poorTitle: 'Mala noche: {object}',
    calTitle: 'Falta calibración para esta noche',
    calTitleOne: 'Falta calibración para {object} esta noche',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat darks o bias para los flats',
    calGain: 'ganancia {v}',
    calOffset: 'offset {v}',
    calFor: 'para {objects}',
    poorKept: '{date}: se conserva el {kept} % de {frames} fotogramas, frente al {usual} % de sus otras noches',
    poorScore: 'Puntuación de los fotogramas {score}, normalmente {usual}.',
    thisTelescope: 'el telescopio',
    watchdogSoft: 'enfoque blando',
    watchdogClouds: 'nubes',
    watchdogTrails: 'estrellas alargadas',
    watchdogSpots: 'manchas de rocío',
    watchdogTitle: '{object}: {problem}',
    watchdogLine: '{count} de las últimas {window} tomas: {problem}',
    watchdogSoftDetail: 'FWHM {value} frente a {typical} antes esta noche',
    watchdogCloudsDetail: '{value} menos estrellas que antes esta noche',
    watchdogTrailsDetail: 'Estrellas estiradas {value}:1',
    watchdogSpotsDetail: '{value} sombras redondas que las otras tomas no tienen',
    watchdogSoftAdvice: 'Revisa el enfoque.',
    watchdogCloudsAdvice: '¿Nubes o bruma?',
    watchdogTrailsAdvice: 'Revisa el guiado y la montura.',
    watchdogSpotsAdvice: '¿Rocío o escarcha en la óptica? Revisa el calefactor anticondensación.',
    watchdogLastFrame: 'Última toma: {frame}',
    watchdogRecoveredTitle: '{object}: todo normal de nuevo',
    watchdogRecoveredBody: 'Las últimas {window} tomas vuelven a ser buenas: ya no hay {problem}.',
    asiairGuiding: 'guiado perdido',
    asiairAutofocus: 'autoenfoque fallido',
    asiairFocusDrift: 'enfoque a la deriva',
    asiairTitle: '{telescope}: {trouble}',
    asiairGuidingStopped: 'Sin guiado desde hace {minutes} min mientras se toman lights ({state}).',
    asiairGuidingLosses: 'Estrella guía perdida {count} veces en los últimos 10 minutos.',
    asiairGuidingAdvice: '¿Nubes, la estrella guía o la montura?',
    asiairAutofocusBody: 'El último autoenfoque no encontró el foco. Las tomas pueden salir blandas hasta el siguiente.',
    asiairDriftBody: 'Tamaño de estrella en el autoenfoque {hfd} frente a {first} en el primer autoenfoque de la noche con este filtro.',
    asiairDriftAdvice: '¿Rocío en la óptica, o el enfocador se desliza?',
    asiairTarget: 'Objetivo: {target}',
    asiairRecoveredTitle: '{telescope}: todo normal de nuevo',
    asiairGuidingBack: 'El guiado se ha reanudado.',
    asiairAutofocusBack: 'Un autoenfoque ha vuelto a funcionar.',
    asiairDriftBack: 'Tamaño de estrella en el autoenfoque {hfd}, de nuevo cerca de {first}.',
    seeing1: 'excelente', seeing2: 'bueno', seeing3: 'medio', seeing4: 'malo', seeing5: 'muy malo',
    updateTitle: 'Nebulis {version} está disponible',
    updateBody: 'Versión instalada: {current}. Abre Configuración para actualizar.',
    testTitle: 'Alerta de prueba de Nebulis',
    testBody: 'Las alertas a este canal funcionan. Elige cuáles recibir en Configuración → Alertas.',
    decimal: ',',
  },
  nl: {
    transitTitleMoon: 'ISS vóór de maan over {when}',
    transitTitleSun: 'ISS vóór de zon over {when}',
    transitTime: 'Om {time}, gedurende {duration} s.',
    transitInBand: 'U staat binnen de strook, {distance} van de centrale lijn.',
    transitDrive: 'De centrale lijn ligt {distance} naar het {dir}: de strook is {width} breed.',
    transitDay: 'Tijden uit baangegevens van {hours} uur oud: ze worden 2 uur vooraf opnieuw berekend.',
    transitFinal: 'Opnieuw berekend met baangegevens van {hours} uur oud. Controleer het vlak vooraf nog eens.',
    transitSolar: 'Zonnefilter op de telescoop en de zoeker, altijd.',
    issTitle: 'ISS over {minutes} min: {site}',
    issBody: 'Vanuit het {from} om {start}, op zijn hoogst {alt}° {peak} om {top}, dan naar het {to} om {end}',
    issShadow: 'Hij verdwijnt in de schaduw van de aarde voordat hij ondergaat.',
    issMag: 'Magnitude {mag}',
    issStale: 'Baangegevens {days} dagen oud: de tijden kunnen minuten afwijken.',
    issCompass: 'N,NO,O,ZO,Z,ZW,W,NW',
    issPeakDir: 'in het {dir}',
    importFinishedTitle: '{count} nieuwe bestanden van {origin}',
    importFinishedBody: '{objects}',
    importFinishedNoObjects: 'Open de bibliotheek om ze te bekijken.',
    importFailedTitle: 'Import mislukt: {origin}',
    importFailedBody: '{error}',
    originFolder: 'een lokale map',
    originTelescope: 'de telescoop',
    more: '+{count} meer',
    clearTitle: 'Heldere nacht vanavond: {site}',
    clearAllNight: 'De hele nacht, {start} tot {end}',
    clearPartial: '{clear} van {dark} helder, het best van {start} tot {end}',
    clearMoon: 'Maan {illum}%, onder de horizon gedurende {down}',
    clearMoonUp: 'Maan {illum}%, de hele tijd boven de horizon',
    clearConditions: 'Seeing {label}, bewolking tot {pct}%',
    clearClouds: 'Bewolking tot {pct}%',
    clearMoonSets: 'Maan {illum}%, gaat onder om {time}',
    clearMoonRises: 'Maan {illum}%, komt op om {time}',
    clearMoonNone: 'Maan {illum}%, geen hinder',
    clearDewLikely: 'Dauw waarschijnlijk vanaf {time}, laagste {temp}',
    clearDewPossible: 'Dauw mogelijk vanaf {time}, laagste {temp}',
    clearDewNone: 'Geen dauw verwacht, laagste {temp}',
    clearPlan: 'Gepland: {objects}',
    clearPlanNone: 'Niets gepland. Tik om te plannen.',
    dewTitle: 'Dauwwaarschuwing: {site}',
    dewLikely: 'Dauw waarschijnlijk vanaf {time}',
    dewPossible: 'Dauw mogelijk vanaf {time}',
    dewLow: 'Laagste temperatuur {temp}. Zet je dauwverwarming aan.',
    stalledTitle: 'Opname gestopt: {target}',
    stalledBody: 'Al {minutes} minuten geen nieuwe opname. De telescoop is mogelijk gestopt: wolken, verloren tracking of zijn app is gesloten.',
    stalledFrames: '{frames} opnamen vannacht',
    storageTitle: 'Opslag bijna vol: {telescope}',
    storageBody: 'Nog ongeveer {minutes} minuten opnemen op de telescoop ({free} GB vrij). Als hij vol is, worden geen beelden meer opgeslagen.',
    batteryTitle: 'Accu bijna leeg: {telescope}',
    batteryBody: 'Nog {percent}% en hij laadt niet op. De telescoop kan stoppen voordat de nacht voorbij is.',
    batteryMinutes: 'Ongeveer {minutes} minuten bij dit verbruik.',
    droppingTitle: 'Beelden worden verworpen: {target}',
    droppingBody: '{dropped} van {total} beelden verworpen ({percent}%). Controleer focus, tracking en wolken.',
    droppingDawnBody: '{dropped} van {total} beelden verworpen ({percent}%). Het wordt licht, je kunt de opname stoppen.',
    cloudsTitle: 'Wolken trekken op: {site}',
    cloudsBody: '{percent}% bewolking voorspeld vanaf {time}. De telescoop neemt nu op.',
    goalReachedTitle: 'Doel bereikt: {object}',
    goalReachedLine: 'Doel van {goal} {filter} bereikt',
    goalReachedLineNoFilter: 'Doel van {goal} bereikt',
    goalReachedComplete: 'Alle doelen voor dit object zijn bereikt.',
    goalCloseTitleOne: 'Doel vannacht binnen bereik: {object}',
    goalCloseTitleMany: '{count} doelen vannacht binnen bereik',
    goalCloseLine: '{object}: nog {left} {filter}, vannacht {up} helder',
    goalCloseLineNoFilter: '{object}: nog {left}, vannacht {up} helder',
    poorTitle: 'Slechte nacht: {object}',
    calTitle: 'Kalibratie ontbreekt voor vannacht',
    calTitleOne: 'Kalibratie ontbreekt vannacht voor {object}',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat-darks of bias voor de flats',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'voor {objects}',
    poorKept: '{date}: {kept}% van {frames} beelden behouden, tegen {usual}% op de andere nachten',
    poorScore: 'Beeldscore {score}, normaal {usual}.',
    thisTelescope: 'de telescoop',
    watchdogSoft: 'onscherpe focus',
    watchdogClouds: 'bewolking',
    watchdogTrails: 'uitgerekte sterren',
    watchdogSpots: 'dauwvlekken',
    watchdogTitle: '{object}: {problem}',
    watchdogLine: '{count} van de laatste {window} opnames: {problem}',
    watchdogSoftDetail: 'FWHM {value} tegen {typical} eerder vannacht',
    watchdogCloudsDetail: '{value} minder sterren dan eerder vannacht',
    watchdogTrailsDetail: 'Sterren uitgerekt tot {value}:1',
    watchdogSpotsDetail: '{value} ronde schaduwen die de andere opnames niet hebben',
    watchdogSoftAdvice: 'Controleer de focus.',
    watchdogCloudsAdvice: 'Wolken of nevel?',
    watchdogTrailsAdvice: 'Controleer de guiding en de montering.',
    watchdogSpotsAdvice: 'Dauw of rijp op de optiek? Controleer je dauwverwarming.',
    watchdogLastFrame: 'Laatste opname: {frame}',
    watchdogRecoveredTitle: '{object}: weer normaal',
    watchdogRecoveredBody: 'De laatste {window} opnames zijn weer goed: geen {problem} meer.',
    asiairGuiding: 'guiding kwijt',
    asiairAutofocus: 'autofocus mislukt',
    asiairFocusDrift: 'focus verloopt',
    asiairTitle: '{telescope}: {trouble}',
    asiairGuidingStopped: 'Al {minutes} min geen guiding tijdens light-opnamen ({state}).',
    asiairGuidingLosses: 'Gidsster de laatste 10 minuten {count} keer kwijt.',
    asiairGuidingAdvice: 'Wolken, de gidsster of de montering?',
    asiairAutofocusBody: 'De laatste autofocus vond geen focus. Opnamen kunnen tot de volgende onscherp zijn.',
    asiairDriftBody: 'Stergrootte bij autofocus {hfd} tegen {first} bij de eerste autofocus van de nacht met dit filter.',
    asiairDriftAdvice: 'Dauw op de optiek, of slipt de focuser?',
    asiairTarget: 'Doel: {target}',
    asiairRecoveredTitle: '{telescope}: weer normaal',
    asiairGuidingBack: 'Guiding loopt weer.',
    asiairAutofocusBack: 'Een autofocus is weer gelukt.',
    asiairDriftBack: 'Stergrootte bij autofocus {hfd}, weer dicht bij {first}.',
    seeing1: 'uitstekend', seeing2: 'goed', seeing3: 'gemiddeld', seeing4: 'slecht', seeing5: 'zeer slecht',
    updateTitle: 'Nebulis {version} is beschikbaar',
    updateBody: 'Geïnstalleerd: {current}. Open Instellingen om bij te werken.',
    testTitle: 'Nebulis-testmelding',
    testBody: 'Meldingen naar dit kanaal werken. Kies in Instellingen → Meldingen welke je krijgt.',
    decimal: ',',
  },
  it: {
    transitTitleMoon: 'La ISS passa davanti alla Luna tra {when}',
    transitTitleSun: 'La ISS passa davanti al Sole tra {when}',
    transitTime: 'Alle {time}, per {duration} s.',
    transitInBand: 'Sei dentro la fascia, a {distance} dalla linea centrale.',
    transitDrive: 'La linea centrale è a {distance} verso {dir}: la fascia è larga {width}.',
    transitDay: 'Orari da dati orbitali vecchi di {hours} h: verranno ricalcolati 2 ore prima.',
    transitFinal: 'Ricalcolato con dati orbitali vecchi di {hours} h. Ricontrolla subito prima.',
    transitSolar: 'Filtro solare sul telescopio e sul cercatore, sempre.',
    issTitle: 'ISS tra {minutes} min: {site}',
    issBody: 'Da {from} alle {start}, massimo {alt}° {peak} alle {top}, poi verso {to} alle {end}',
    issShadow: 'Scompare nell\'ombra della Terra prima di tramontare.',
    issMag: 'Magnitudine {mag}',
    issStale: 'Dati orbitali vecchi di {days} giorni: gli orari possono sbagliare di qualche minuto.',
    issCompass: 'N,NE,E,SE,S,SO,O,NO',
    issPeakDir: 'a {dir}',
    importFinishedTitle: '{count} nuovi file da {origin}',
    importFinishedBody: '{objects}',
    importFinishedNoObjects: 'Apri la libreria per vederli.',
    importFailedTitle: 'Importazione non riuscita: {origin}',
    importFailedBody: '{error}',
    originFolder: 'una cartella locale',
    originTelescope: 'il telescopio',
    more: 'e altri {count}',
    clearTitle: 'Sereno stanotte: {site}',
    clearAllNight: 'Tutta la notte, dalle {start} alle {end}',
    clearPartial: '{clear} di sereno su {dark}, meglio dalle {start} alle {end}',
    clearMoon: 'Luna al {illum}%, sotto l\'orizzonte per {down}',
    clearMoonUp: 'Luna al {illum}%, sopra l\'orizzonte per tutto il tempo',
    clearConditions: 'Seeing {label}, nuvole fino al {pct}%',
    clearClouds: 'Nuvole fino al {pct}%',
    clearMoonSets: 'Luna al {illum}%, tramonta alle {time}',
    clearMoonRises: 'Luna al {illum}%, sorge alle {time}',
    clearMoonNone: 'Luna al {illum}%, nessun disturbo',
    clearDewLikely: 'Rugiada probabile dalle {time}, minima {temp}',
    clearDewPossible: 'Rugiada possibile dalle {time}, minima {temp}',
    clearDewNone: 'Nessuna rugiada prevista, minima {temp}',
    clearPlan: 'In programma: {objects}',
    clearPlanNone: 'Niente in programma. Tocca per pianificare.',
    dewTitle: 'Avviso rugiada: {site}',
    dewLikely: 'Rugiada probabile dalle {time}',
    dewPossible: 'Rugiada possibile dalle {time}',
    dewLow: 'Minima {temp}. Accendi la fascia anticondensa.',
    stalledTitle: 'Riprese interrotte: {target}',
    stalledBody: 'Nessun nuovo frame da {minutes} minuti. Il telescopio potrebbe essersi fermato: nuvole, inseguimento perso o app chiusa.',
    stalledFrames: '{frames} frame stanotte',
    storageTitle: 'Memoria quasi piena: {telescope}',
    storageBody: 'Restano circa {minutes} minuti di riprese sul telescopio ({free} GB liberi). Quando è piena, i frame non vengono più salvati.',
    batteryTitle: 'Batteria scarica: {telescope}',
    batteryBody: 'Resta il {percent}% e non è in carica. Potrebbe spegnersi prima della fine della notte.',
    batteryMinutes: 'Circa {minutes} minuti a questo ritmo.',
    droppingTitle: 'Frame scartati: {target}',
    droppingBody: '{dropped} frame su {total} scartati ({percent}%). Controlla messa a fuoco, inseguimento e nuvole.',
    droppingDawnBody: '{dropped} frame su {total} scartati ({percent}%). Sta facendo giorno, puoi fermare la sessione.',
    cloudsTitle: 'Nuvole in arrivo: {site}',
    cloudsBody: '{percent}% di nuvole previste dalle {time}. Il telescopio sta riprendendo ora.',
    goalReachedTitle: 'Obiettivo raggiunto: {object}',
    goalReachedLine: 'Obiettivo di {goal} in {filter} raggiunto',
    goalReachedLineNoFilter: 'Obiettivo di {goal} raggiunto',
    goalReachedComplete: 'Tutti i suoi obiettivi sono raggiunti.',
    goalCloseTitleOne: 'Obiettivo a portata stanotte: {object}',
    goalCloseTitleMany: '{count} obiettivi a portata stanotte',
    goalCloseLine: '{object}: mancano {left} in {filter}, {up} di sereno stanotte',
    goalCloseLineNoFilter: '{object}: mancano {left}, {up} di sereno stanotte',
    poorTitle: 'Notte scadente: {object}',
    calTitle: 'Calibrazione mancante per stanotte',
    calTitleOne: 'Calibrazione mancante per {object} stanotte',
    calDark: 'Dark',
    calFlat: 'Flat',
    calFlatCal: 'Flat dark o bias per i flat',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'per {objects}',
    poorKept: '{date}: tenuto il {kept}% di {frames} frame, contro il {usual}% nelle altre notti',
    poorScore: 'Punteggio dei frame {score}, di solito {usual}.',
    thisTelescope: 'il telescopio',
    watchdogSoft: 'fuoco morbido',
    watchdogClouds: 'nuvole',
    watchdogTrails: 'stelle mosse',
    watchdogSpots: 'macchie di rugiada',
    watchdogTitle: '{object}: {problem}',
    watchdogLine: '{count} degli ultimi {window} frame: {problem}',
    watchdogSoftDetail: 'FWHM {value} contro {typical} prima stanotte',
    watchdogCloudsDetail: '{value} stelle in meno rispetto a prima stanotte',
    watchdogTrailsDetail: 'Stelle allungate {value}:1',
    watchdogSpotsDetail: '{value} ombre rotonde assenti negli altri frame',
    watchdogSoftAdvice: 'Controlla la messa a fuoco.',
    watchdogCloudsAdvice: 'Nuvole o foschia?',
    watchdogTrailsAdvice: 'Controlla la guida e la montatura.',
    watchdogSpotsAdvice: 'Rugiada o brina sull\'ottica? Controlla la fascia anticondensa.',
    watchdogLastFrame: 'Ultimo frame: {frame}',
    watchdogRecoveredTitle: '{object}: tutto di nuovo normale',
    watchdogRecoveredBody: 'Gli ultimi {window} frame sono di nuovo buoni: niente più {problem}.',
    asiairGuiding: 'guida persa',
    asiairAutofocus: 'autofocus fallito',
    asiairFocusDrift: 'fuoco in deriva',
    asiairTitle: '{telescope}: {trouble}',
    asiairGuidingStopped: 'Nessuna guida da {minutes} min durante la ripresa dei light ({state}).',
    asiairGuidingLosses: 'La stella di guida è stata persa {count} volte negli ultimi 10 minuti.',
    asiairGuidingAdvice: 'Nuvole, la stella di guida o la montatura?',
    asiairAutofocusBody: 'L\'ultimo autofocus non ha trovato il fuoco. I frame potrebbero essere morbidi fino al prossimo.',
    asiairDriftBody: 'Dimensione stellare all\'autofocus {hfd} contro {first} al primo autofocus di stanotte con questo filtro.',
    asiairDriftAdvice: 'Condensa sulle ottiche, o il focheggiatore che slitta?',
    asiairTarget: 'Soggetto: {target}',
    asiairRecoveredTitle: '{telescope}: di nuovo normale',
    asiairGuidingBack: 'La guida è ripresa.',
    asiairAutofocusBack: 'Un autofocus è di nuovo riuscito.',
    asiairDriftBack: 'Dimensione stellare all\'autofocus {hfd}, di nuovo vicina a {first}.',
    seeing1: 'eccellente', seeing2: 'buono', seeing3: 'medio', seeing4: 'scarso', seeing5: 'pessimo',
    updateTitle: 'Nebulis {version} è disponibile',
    updateBody: 'Hai la versione {current}. Apri Impostazioni per aggiornare.',
    testTitle: 'Avviso di prova di Nebulis',
    testBody: 'Gli avvisi verso questo canale funzionano. Scegli quali ricevere in Impostazioni → Avvisi.',
    decimal: ',',
  },
  pl: {
    transitTitleMoon: 'ISS przejdzie na tle Księżyca za {when}',
    transitTitleSun: 'ISS przejdzie na tle Słońca za {when}',
    transitTime: 'O {time}, przez {duration} s.',
    transitInBand: 'Jesteś w pasie widoczności, {distance} od linii środkowej.',
    transitDrive: 'Linia środkowa jest {distance} w kierunku {dir}: pas ma szerokość {width}.',
    transitDay: 'Czasy z danych orbity sprzed {hours} h: zostaną przeliczone 2 godziny wcześniej.',
    transitFinal: 'Przeliczone z danymi orbity sprzed {hours} h. Sprawdź jeszcze raz tuż przed.',
    transitSolar: 'Zawsze filtr słoneczny na teleskopie i szukaczu.',
    issTitle: 'ISS za {minutes} min: {site}',
    issBody: 'Od {from} o {start}, najwyżej {alt}° {peak} o {top}, potem {to} o {end}',
    issShadow: 'Znika w cieniu Ziemi, zanim zajdzie.',
    issMag: 'Jasność {mag} mag',
    issStale: 'Dane orbity sprzed {days} dni: czasy mogą się różnić o kilka minut.',
    issCompass: 'N,NE,E,SE,S,SW,W,NW',
    issPeakDir: 'na kierunku {dir}',
    importFinishedTitle: 'Nowe pliki: {count}, źródło: {origin}',
    importFinishedBody: '{objects}',
    importFinishedNoObjects: 'Otwórz bibliotekę, aby je zobaczyć.',
    importFailedTitle: 'Import nie powiódł się: {origin}',
    importFailedBody: '{error}',
    originFolder: 'folder lokalny',
    originTelescope: 'teleskop',
    more: '+{count} więcej',
    clearTitle: 'Pogodna noc: {site}',
    clearAllNight: 'Całą noc, od {start} do {end}',
    clearPartial: '{clear} z {dark} pogodnie, najlepiej od {start} do {end}',
    clearMoon: 'Księżyc {illum}%, pod horyzontem przez {down}',
    clearMoonUp: 'Księżyc {illum}%, nad horyzontem przez cały czas',
    clearConditions: 'Seeing {label}, zachmurzenie do {pct}%',
    clearClouds: 'Zachmurzenie do {pct}%',
    clearMoonSets: 'Księżyc {illum}%, zachodzi o {time}',
    clearMoonRises: 'Księżyc {illum}%, wschodzi o {time}',
    clearMoonNone: 'Księżyc {illum}%, nie przeszkadza',
    clearDewLikely: 'Rosa prawdopodobna od {time}, minimum {temp}',
    clearDewPossible: 'Rosa możliwa od {time}, minimum {temp}',
    clearDewNone: 'Bez rosy, minimum {temp}',
    clearPlan: 'Zaplanowane: {objects}',
    clearPlanNone: 'Nic nie zaplanowano. Dotknij, aby zaplanować.',
    dewTitle: 'Ostrzeżenie przed rosą: {site}',
    dewLikely: 'Rosa prawdopodobna od {time}',
    dewPossible: 'Rosa możliwa od {time}',
    dewLow: 'Minimum {temp}. Włącz grzałkę.',
    stalledTitle: 'Zdjęcia zatrzymane: {target}',
    stalledBody: 'Brak nowej klatki od {minutes} min. Teleskop mógł się zatrzymać: chmury, utrata śledzenia albo zamknięta aplikacja.',
    stalledFrames: 'Klatki tej nocy: {frames}',
    storageTitle: 'Pamięć prawie pełna: {telescope}',
    storageBody: 'Zostało około {minutes} min zdjęć na teleskopie ({free} GB wolne). Gdy pamięć się zapełni, klatki przestaną być zapisywane.',
    batteryTitle: 'Słaba bateria: {telescope}',
    batteryBody: 'Zostało {percent}% i bateria się nie ładuje. Może się wyłączyć przed końcem nocy.',
    batteryMinutes: 'Około {minutes} min przy tym zużyciu.',
    droppingTitle: 'Klatki są odrzucane: {target}',
    droppingBody: 'Odrzucono {dropped} z {total} klatek ({percent}%). Sprawdź ostrość, śledzenie i chmury.',
    droppingDawnBody: 'Odrzucono {dropped} z {total} klatek ({percent}%). Robi się jasno, możesz zatrzymać sesję.',
    cloudsTitle: 'Nadchodzą chmury: {site}',
    cloudsBody: 'Prognoza zachmurzenia {percent}% od {time}. Teleskop właśnie fotografuje.',
    goalReachedTitle: 'Cel osiągnięty: {object}',
    goalReachedLine: 'Osiągnięto {goal} {filter}',
    goalReachedLineNoFilter: 'Osiągnięto {goal}',
    goalReachedComplete: 'Wszystkie cele dla tego obiektu są osiągnięte.',
    goalCloseTitleOne: 'Cel w zasięgu tej nocy: {object}',
    goalCloseTitleMany: 'Cele w zasięgu tej nocy: {count}',
    goalCloseLine: '{object}: brakuje {left} {filter}, {up} pogodnie tej nocy',
    goalCloseLineNoFilter: '{object}: brakuje {left}, {up} pogodnie tej nocy',
    poorTitle: 'Słaba noc: {object}',
    calTitle: 'Brak kalibracji na tę noc',
    calTitleOne: 'Brak kalibracji dla {object} na tę noc',
    calDark: 'Darki',
    calFlat: 'Flaty',
    calFlatCal: 'Flat darki lub bias do flatów',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'dla: {objects}',
    poorKept: '{date}: zachowano {kept}% z {frames} klatek, wobec {usual}% w inne noce',
    poorScore: 'Ocena klatek {score}, zwykle {usual}.',
    thisTelescope: 'teleskop',
    watchdogSoft: 'nieostre gwiazdy',
    watchdogClouds: 'chmury',
    watchdogTrails: 'smugi gwiazd',
    watchdogSpots: 'plamy rosy',
    watchdogTitle: '{object}: {problem}',
    watchdogLine: '{count} z ostatnich {window} klatek: {problem}',
    watchdogSoftDetail: 'FWHM {value} wobec {typical} wcześniej tej nocy',
    watchdogCloudsDetail: 'O {value} mniej gwiazd niż wcześniej tej nocy',
    watchdogTrailsDetail: 'Gwiazdy wydłużone {value}:1',
    watchdogSpotsDetail: 'Okrągłe cienie ({value}), których nie ma na innych klatkach',
    watchdogSoftAdvice: 'Sprawdź ostrość.',
    watchdogCloudsAdvice: 'Chmury albo mgiełka?',
    watchdogTrailsAdvice: 'Sprawdź prowadzenie i montaż.',
    watchdogSpotsAdvice: 'Rosa lub szron na optyce? Sprawdź grzałkę.',
    watchdogLastFrame: 'Ostatnia klatka: {frame}',
    watchdogRecoveredTitle: '{object}: wszystko w normie',
    watchdogRecoveredBody: 'Ostatnie {window} klatek znów jest dobrych: problem ustąpił ({problem}).',
    asiairGuiding: 'utrata prowadzenia',
    asiairAutofocus: 'autofokus nieudany',
    asiairFocusDrift: 'ostrość się przesuwa',
    asiairTitle: '{telescope}: {trouble}',
    asiairGuidingStopped: 'Brak prowadzenia od {minutes} min podczas zbierania klatek light ({state}).',
    asiairGuidingLosses: 'Gwiazda prowadząca zgubiona {count} razy w ostatnich 10 minutach.',
    asiairGuidingAdvice: 'Chmury, gwiazda prowadząca czy montaż?',
    asiairAutofocusBody: 'Ostatni autofokus nie znalazł ostrości. Klatki mogą być nieostre do następnego.',
    asiairDriftBody: 'Rozmiar gwiazdy przy autofokusie {hfd} wobec {first} przy pierwszym autofokusie tej nocy z tym filtrem.',
    asiairDriftAdvice: 'Rosa na optyce czy ślizgający się wyciąg?',
    asiairTarget: 'Cel: {target}',
    asiairRecoveredTitle: '{telescope}: wszystko w normie',
    asiairGuidingBack: 'Prowadzenie wznowione.',
    asiairAutofocusBack: 'Autofokus znów się udał.',
    asiairDriftBack: 'Rozmiar gwiazdy przy autofokusie {hfd}, znów blisko {first}.',
    seeing1: 'doskonały', seeing2: 'dobry', seeing3: 'przeciętny', seeing4: 'słaby', seeing5: 'zły',
    updateTitle: 'Dostępny jest Nebulis {version}',
    updateBody: 'Masz wersję {current}. Otwórz Ustawienia, aby zaktualizować.',
    testTitle: 'Testowy alert Nebulis',
    testBody: 'Alerty na ten kanał działają. Wybierz, które chcesz otrzymywać, w Ustawienia → Alerty.',
    decimal: ',',
  },
  pt: {
    transitTitleMoon: 'A ISS cruza a Lua em {when}',
    transitTitleSun: 'A ISS cruza o Sol em {when}',
    transitTime: 'Às {time}, por {duration} s.',
    transitInBand: 'Você está dentro da faixa, a {distance} da linha central.',
    transitDrive: 'A linha central fica a {distance} na direção {dir}: a faixa tem {width} de largura.',
    transitDay: 'Horários calculados com dados de órbita de {hours} h atrás: serão recalculados 2 horas antes.',
    transitFinal: 'Recalculado com dados de órbita de {hours} h atrás. Confira mais uma vez logo antes.',
    transitSolar: 'Filtro solar no telescópio e na buscadora, sempre.',
    issTitle: 'ISS em {minutes} min: {site}',
    issBody: 'De {from} às {start}, no ponto mais alto {alt}° {peak} às {top}, depois {to} às {end}',
    issShadow: 'Ela some na sombra da Terra antes de se pôr.',
    issMag: 'Magnitude {mag}',
    issStale: 'Dados de órbita de {days} dias atrás: os horários podem variar alguns minutos.',
    issCompass: 'N,NE,L,SE,S,SO,O,NO',
    issPeakDir: 'a {dir}',
    importFinishedTitle: '{count} arquivos novos de {origin}',
    importFinishedBody: '{objects}',
    importFinishedNoObjects: 'Abra a biblioteca para vê-los.',
    importFailedTitle: 'Falha na importação: {origin}',
    importFailedBody: '{error}',
    originFolder: 'uma pasta local',
    originTelescope: 'o telescópio',
    more: '+{count} a mais',
    clearTitle: 'Céu limpo esta noite: {site}',
    clearAllNight: 'A noite toda, das {start} às {end}',
    clearPartial: '{clear} de {dark} de céu limpo, melhor das {start} às {end}',
    clearMoon: 'Lua {illum}%, abaixo do horizonte por {down}',
    clearMoonUp: 'Lua {illum}%, acima do horizonte o tempo todo',
    clearConditions: 'Seeing {label}, nuvens até {pct}%',
    clearClouds: 'Nuvens até {pct}%',
    clearMoonSets: 'Lua {illum}%, se põe às {time}',
    clearMoonRises: 'Lua {illum}%, nasce às {time}',
    clearMoonNone: 'Lua {illum}%, sem interferência',
    clearDewLikely: 'Orvalho provável a partir das {time}, mínima {temp}',
    clearDewPossible: 'Orvalho possível a partir das {time}, mínima {temp}',
    clearDewNone: 'Sem orvalho previsto, mínima {temp}',
    clearPlan: 'Planejado: {objects}',
    clearPlanNone: 'Nada planejado. Toque para planejar.',
    dewTitle: 'Alerta de orvalho: {site}',
    dewLikely: 'Orvalho provável a partir das {time}',
    dewPossible: 'Orvalho possível a partir das {time}',
    dewLow: 'Mínima {temp}. Ligue o aquecedor anti-orvalho.',
    stalledTitle: 'Captura parada: {target}',
    stalledBody: 'Nenhum quadro novo há {minutes} minutos. O telescópio pode ter parado: nuvens, perda de rastreamento ou o app foi fechado.',
    stalledFrames: '{frames} quadros esta noite',
    storageTitle: 'Armazenamento quase cheio: {telescope}',
    storageBody: 'Restam cerca de {minutes} minutos de captura no telescópio ({free} GB livres). Quando encher, os quadros deixam de ser salvos.',
    batteryTitle: 'Bateria fraca: {telescope}',
    batteryBody: 'Restam {percent}% e não está carregando. Pode desligar antes do fim da noite.',
    batteryMinutes: 'Cerca de {minutes} minutos neste ritmo.',
    droppingTitle: 'Quadros sendo descartados: {target}',
    droppingBody: '{dropped} de {total} quadros descartados ({percent}%). Verifique o foco, o rastreamento e as nuvens.',
    droppingDawnBody: '{dropped} de {total} quadros descartados ({percent}%). Está amanhecendo, você pode parar a sessão.',
    cloudsTitle: 'Nuvens chegando: {site}',
    cloudsBody: 'Previsão de {percent}% de nuvens a partir das {time}. O telescópio está capturando agora.',
    goalReachedTitle: 'Meta atingida: {object}',
    goalReachedLine: '{goal} {filter} atingido',
    goalReachedLineNoFilter: '{goal} atingido',
    goalReachedComplete: 'Todas as metas deste objeto foram atingidas.',
    goalCloseTitleOne: 'Meta ao alcance esta noite: {object}',
    goalCloseTitleMany: '{count} metas ao alcance esta noite',
    goalCloseLine: '{object}: faltam {left} {filter}, {up} de céu limpo esta noite',
    goalCloseLineNoFilter: '{object}: faltam {left}, {up} de céu limpo esta noite',
    poorTitle: 'Noite ruim: {object}',
    calTitle: 'Calibração faltando para esta noite',
    calTitleOne: 'Calibração faltando para {object} esta noite',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat darks ou bias para os flats',
    calGain: 'ganho {v}',
    calOffset: 'offset {v}',
    calFor: 'para {objects}',
    poorKept: '{date}: {kept}% de {frames} quadros mantidos, contra {usual}% nas outras noites',
    poorScore: 'Nota dos quadros {score}, normalmente {usual}.',
    thisTelescope: 'o telescópio',
    watchdogSoft: 'foco suave',
    watchdogClouds: 'nuvens',
    watchdogTrails: 'estrelas arrastadas',
    watchdogSpots: 'manchas de orvalho',
    watchdogTitle: '{object}: {problem}',
    watchdogLine: '{count} dos últimos {window} quadros: {problem}',
    watchdogSoftDetail: 'FWHM {value} contra {typical} mais cedo esta noite',
    watchdogCloudsDetail: '{value} estrelas a menos que mais cedo esta noite',
    watchdogTrailsDetail: 'Estrelas alongadas {value}:1',
    watchdogSpotsDetail: '{value} sombras redondas que os outros quadros não têm',
    watchdogSoftAdvice: 'Verifique o foco.',
    watchdogCloudsAdvice: 'Nuvens ou névoa?',
    watchdogTrailsAdvice: 'Verifique a guiagem e a montagem.',
    watchdogSpotsAdvice: 'Orvalho ou geada na óptica? Verifique o aquecedor anti-orvalho.',
    watchdogLastFrame: 'Último quadro: {frame}',
    watchdogRecoveredTitle: '{object}: tudo normal de novo',
    watchdogRecoveredBody: 'Os últimos {window} quadros estão bons de novo: sem {problem}.',
    asiairGuiding: 'guiagem perdida',
    asiairAutofocus: 'autofoco falhou',
    asiairFocusDrift: 'foco se deslocando',
    asiairTitle: '{telescope}: {trouble}',
    asiairGuidingStopped: 'Sem guiagem há {minutes} min durante a captura de quadros light ({state}).',
    asiairGuidingLosses: 'A estrela-guia foi perdida {count} vezes nos últimos 10 minutos.',
    asiairGuidingAdvice: 'Nuvens, a estrela-guia ou a montagem?',
    asiairAutofocusBody: 'O último autofoco não encontrou o foco. Os quadros podem ficar suaves até o próximo.',
    asiairDriftBody: 'Tamanho das estrelas no autofoco {hfd} contra {first} no primeiro autofoco desta noite com este filtro.',
    asiairDriftAdvice: 'Orvalho na óptica ou o focalizador escorregando?',
    asiairTarget: 'Alvo: {target}',
    asiairRecoveredTitle: '{telescope}: tudo normal de novo',
    asiairGuidingBack: 'Guiando de novo.',
    asiairAutofocusBack: 'Um autofoco funcionou de novo.',
    asiairDriftBack: 'Tamanho das estrelas no autofoco {hfd}, perto de {first} de novo.',
    seeing1: 'excelente', seeing2: 'bom', seeing3: 'médio', seeing4: 'fraco', seeing5: 'ruim',
    updateTitle: 'Nebulis {version} está disponível',
    updateBody: 'Você está na versão {current}. Abra Configurações para atualizar.',
    testTitle: 'Alerta de teste do Nebulis',
    testBody: 'Os alertas para este canal funcionam. Escolha quais receber em Configurações → Alertas.',
    decimal: ',',
  },
} satisfies Record<AlertLanguage, Record<string, string>>;

export type AlertStringKey = keyof (typeof STRINGS)['en'];
export const _alertStringsForTests = STRINGS;

function fill(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** "5 h", "4.5 h" / "4,5 h". */
export function formatHours(hours: number, lang: AlertLanguage): string {
  const rounded = Math.round(hours * 2) / 2;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', STRINGS[lang].decimal);
  return `${text} h`;
}

/** 24-hour local time, the same for every language: "22:30". */
export function formatClock(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .format(new Date(iso));
  } catch {
    return new Date(iso).toISOString().slice(11, 16);
  }
}

const MAX_LISTED_OBJECTS = 5;

function importOrigin(d: ImportAlertData, s: (typeof STRINGS)[AlertLanguage]): string {
  if (d.source === 'folder') return s.originFolder;
  return d.telescopeName ?? s.originTelescope;
}

/** The error text usually opens with the device name ("S50: The S50 refused..."), which the title now carries. */
function withoutOrigin(error: string, origin: string): string {
  const prefix = `${origin}:`;
  return error.startsWith(prefix) ? error.slice(prefix.length).trimStart() : error;
}

function objectList(d: ImportAlertData, s: (typeof STRINGS)[AlertLanguage]): string {
  const names = d.objects.map(o => o.name);
  const shown = names.slice(0, MAX_LISTED_OBJECTS).join(', ');
  const rest = names.length - MAX_LISTED_OBJECTS;
  return rest > 0 ? `${shown} ${fill(s.more, { count: rest })}` : shown;
}

/** "November 27" / "27 novembre": a night is named by its evening, in the alert's language. */
export function formatNight(night: string, lang: AlertLanguage): string {
  const at = Date.parse(`${night}T12:00:00Z`);
  if (!Number.isFinite(at)) return night;
  try {
    return new Intl.DateTimeFormat(lang, { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(new Date(at));
  } catch {
    return night;
  }
}

/** Time left on a goal, rounded up to the half hour: "0 h left" would read as done. */
function hoursLeft(sec: number, lang: AlertLanguage): string {
  return formatHours(Math.max(0.5, Math.ceil((sec / 3600) * 2) / 2), lang);
}

/** One line per goal that fits tonight, the first few only, so a phone's lock screen is not filled by a long list. */
function goalCloseBody(d: GoalCloseAlertData, lang: AlertLanguage): string {
  const s = STRINGS[lang];
  const lines = d.goals.slice(0, MAX_LISTED_OBJECTS).map(g => {
    const vars = { object: g.objectName, left: hoursLeft(g.goalSec - g.exposureSec, lang), up: formatHours(g.clearHours, lang), filter: g.filter ?? '' };
    return fill(g.filter === null ? s.goalCloseLineNoFilter : s.goalCloseLine, vars);
  });
  const rest = d.goals.length - MAX_LISTED_OBJECTS;
  if (rest > 0) lines.push(fill(s.more, { count: rest }));
  return lines.join('\n');
}

function poorNightBody(d: PoorNightAlertData, lang: AlertLanguage): string {
  const s = STRINGS[lang];
  return [
    fill(s.poorKept, { date: formatNight(d.night, lang), kept: d.keptPercent, frames: d.frames, usual: d.usualKeptPercent }),
    fill(s.poorScore, { score: d.score, usual: d.usualScore }),
  ].join('\n');
}

/** Under this much of the dark is "all night": the half-hour rounding of the hours would call it the same. */
const ALL_NIGHT_SLACK_HOURS = 0.25;
/** A Moon this thin does not matter to imaging, so it is not worth a timing. */
const THIN_MOON_PERCENT = 10;
const MAX_PLANNED_OBJECTS = 3;

/** What the alert may add to the three basic lines, and how to show a temperature. */
export interface AlertFormatOptions {
  details?: Partial<AlertDetails>;
  temperatureUnit?: 'celsius' | 'fahrenheit';
  distanceUnit?: 'mi' | 'km';
}

/** "17.5 mi" or "28.2 km": the same text in every language. */
export function formatDistance(km: number, unit: 'mi' | 'km'): string {
  return `${(unit === 'mi' ? km / 1.609344 : km).toFixed(1)} ${unit}`;
}

export function formatTemperature(celsius: number, unit: 'celsius' | 'fahrenheit'): string {
  return unit === 'fahrenheit' ? `${Math.round((celsius * 9) / 5 + 32)}°F` : `${Math.round(celsius)}°C`;
}

/** When the Moon matters: its phase and when it leaves or arrives, which is what a night's planning turns on. */
function moonLine(d: ClearNightAlertData, lang: AlertLanguage): string {
  const s = STRINGS[lang];
  if (d.moonIllumination <= THIN_MOON_PERCENT) return fill(s.clearMoonNone, { illum: d.moonIllumination });
  const crossings = [{ kind: 'sets', at: d.moonSet }, { kind: 'rises', at: d.moonRise }]
    .filter((c): c is { kind: string; at: string } => c.at !== null)
    .sort((a, b) => a.at.localeCompare(b.at));
  const first = crossings[0];
  if (first) {
    return fill(first.kind === 'sets' ? s.clearMoonSets : s.clearMoonRises, { illum: d.moonIllumination, time: formatClock(first.at, d.timeZone) });
  }
  return d.moonDownHours > 0
    ? fill(s.clearMoon, { illum: d.moonIllumination, down: formatHours(d.moonDownHours, lang) })
    : fill(s.clearMoonUp, { illum: d.moonIllumination });
}

function dewLine(d: ClearNightAlertData, lang: AlertLanguage, unit: 'celsius' | 'fahrenheit'): string | null {
  const dew = d.dew;
  if (!dew || dew.lowTempC === null) return null;
  const s = STRINGS[lang];
  const temp = formatTemperature(dew.lowTempC, unit);
  if (dew.level === 'none' || !dew.from) return fill(s.clearDewNone, { temp });
  return fill(dew.level === 'likely' ? s.clearDewLikely : s.clearDewPossible, { time: formatClock(dew.from, d.timeZone), temp });
}

function planLine(d: ClearNightAlertData, lang: AlertLanguage): string | null {
  const plan = d.plan;
  if (!plan) return null;
  const s = STRINGS[lang];
  if (plan.objects.length === 0) return s.clearPlanNone;
  const shown = plan.objects.slice(0, MAX_PLANNED_OBJECTS).join(', ');
  const rest = plan.objects.length - MAX_PLANNED_OBJECTS;
  return fill(s.clearPlan, { objects: rest > 0 ? `${shown} ${fill(s.more, { count: rest })}` : shown });
}

/**
 * The lines a phone's lock screen shows, most important first so that anything cut off is the least important: what to expect, then (when
 * chosen) what is planned and the dew, then the Moon, then seeing and clouds.
 */
function clearNightBody(d: ClearNightAlertData, lang: AlertLanguage, options: AlertFormatOptions): string {
  const s = STRINGS[lang];
  const times = { start: formatClock(d.longestStart, d.timeZone), end: formatClock(d.longestEnd, d.timeZone) };
  const allNight = d.clearHours >= d.darkHours - ALL_NIGHT_SLACK_HOURS;
  const lines: (string | null)[] = [
    allNight
      ? fill(s.clearAllNight, times)
      : fill(s.clearPartial, { clear: formatHours(d.clearHours, lang), dark: formatHours(d.darkHours, lang), ...times }),
    options.details?.plan ? planLine(d, lang) : null,
    options.details?.dew ? dewLine(d, lang, options.temperatureUnit ?? 'celsius') : null,
    moonLine(d, lang),
  ];
  if (d.seeing !== null) {
    const key = `seeing${Math.min(5, Math.max(1, Math.round(d.seeing)))}` as AlertStringKey;
    lines.push(fill(s.clearConditions, { label: s[key], pct: d.maxCloudCover }));
  } else {
    lines.push(fill(s.clearClouds, { pct: d.maxCloudCover }));
  }
  return lines.filter((l): l is string => l !== null).join('\n');
}

const WATCHDOG_KEYS = {
  soft: { name: 'watchdogSoft', detail: 'watchdogSoftDetail', advice: 'watchdogSoftAdvice', tag: 'eyeglasses' },
  clouds: { name: 'watchdogClouds', detail: 'watchdogCloudsDetail', advice: 'watchdogCloudsAdvice', tag: 'cloud' },
  trails: { name: 'watchdogTrails', detail: 'watchdogTrailsDetail', advice: 'watchdogTrailsAdvice', tag: 'shooting_star' },
  spots: { name: 'watchdogSpots', detail: 'watchdogSpotsDetail', advice: 'watchdogSpotsAdvice', tag: 'droplet' },
} as const;

/** A watchdog measure with its unit: 3.4″, 3.4 px, 45 %, 1.6, 3. */
function watchdogValue(value: number, unit: WatchdogAlertData['unit']): string {
  switch (unit) {
    case 'arcsec': return `${value.toFixed(1)}″`;
    case 'px': return `${value.toFixed(1)} px`;
    case 'percent': return `${Math.round(value)} %`;
    case 'ratio': return value.toFixed(1);
    default: return String(Math.round(value));
  }
}

function watchdogMessage(d: WatchdogAlertData, s: (typeof STRINGS)[AlertLanguage]): AlertMessage {
  const keys = WATCHDOG_KEYS[d.problem];
  const problem = s[keys.name];
  if (d.kind === 'recovered') {
    return {
      title: fill(s.watchdogRecoveredTitle, { object: d.objectName }),
      body: fill(s.watchdogRecoveredBody, { window: d.window, problem }),
      tags: ['white_check_mark'],
      url: null,
      lead: null,
    };
  }
  const lines = [fill(s.watchdogLine, { count: d.count, window: d.window, problem })];
  if (d.value !== null) {
    lines.push(fill(s[keys.detail], {
      value: watchdogValue(d.value, d.unit),
      typical: d.typical !== null ? watchdogValue(d.typical, d.unit) : '?',
    }));
  }
  lines.push(s[keys.advice]);
  lines.push(fill(s.watchdogLastFrame, { frame: d.lastFrame }));
  // The count is the point: a phone shows it under the title.
  return { title: fill(s.watchdogTitle, { object: d.objectName, problem }), body: lines.join('\n'), tags: [keys.tag], url: null, lead: lines[0] ?? null };
}

const ASIAIR_TROUBLE_KEYS = {
  guiding: { name: 'asiairGuiding', back: 'asiairGuidingBack', tag: 'dart' },
  autofocus: { name: 'asiairAutofocus', back: 'asiairAutofocusBack', tag: 'eyeglasses' },
  focusDrift: { name: 'asiairFocusDrift', back: 'asiairDriftBack', tag: 'eyeglasses' },
} as const;

function asiairTroubleMessage(d: AsiairTroubleAlertData, s: (typeof STRINGS)[AlertLanguage]): AlertMessage {
  const keys = ASIAIR_TROUBLE_KEYS[d.trouble];
  const trouble = s[keys.name];
  const hfd = (v: number | null) => (v === null ? '?' : v.toFixed(2));
  const target = d.target ? fill(s.asiairTarget, { target: d.target }) : null;
  if (d.kind === 'recovered') {
    const body = [fill(s[keys.back], { hfd: hfd(d.hfd), first: hfd(d.firstHfd) }), target].filter((l): l is string => l !== null).join('\n');
    return { title: fill(s.asiairRecoveredTitle, { telescope: d.telescopeName, trouble }), body, tags: ['white_check_mark'], url: null, lead: null };
  }
  const lines: string[] = [];
  if (d.trouble === 'guiding') {
    if (d.minutes !== null) lines.push(fill(s.asiairGuidingStopped, { minutes: d.minutes, state: d.guiderState ?? '?' }));
    if (d.losses !== null) lines.push(fill(s.asiairGuidingLosses, { count: d.losses }));
    lines.push(s.asiairGuidingAdvice);
  } else if (d.trouble === 'autofocus') {
    lines.push(s.asiairAutofocusBody);
  } else {
    lines.push(fill(s.asiairDriftBody, { hfd: hfd(d.hfd), first: hfd(d.firstHfd) }), s.asiairDriftAdvice);
  }
  if (target) lines.push(target);
  return { title: fill(s.asiairTitle, { telescope: d.telescopeName, trouble }), body: lines.join('\n'), tags: [keys.tag], url: null, lead: lines[0] ?? null };
}

/** One of eight compass points for an azimuth, from a comma list in the message language (N first, clockwise). */
export function compassPoint(azimuth: number, points: string): string {
  const names = points.split(',');
  return names[Math.round((((azimuth % 360) + 360) % 360) / 45) % 8] ?? '';
}

/** Seconds and tenths of an instant ("56.0"), for a transit that lasts a second or two. The same in every time zone:
 *  they all differ from UTC by whole minutes. */
function formatSeconds(iso: string): string {
  return ((((Date.parse(iso) / 1000) % 60) + 60) % 60).toFixed(1).padStart(4, '0');
}

export function formatAlert(event: AlertEvent, lang: AlertLanguage, options: AlertFormatOptions = {}): AlertMessage {
  const s = STRINGS[lang];
  switch (event.type) {
    case 'import.finished': {
      const d = event.data;
      const vars = { count: d.newFiles, origin: importOrigin(d, s), objects: objectList(d, s) };
      return {
        title: fill(s.importFinishedTitle, vars),
        body: fill(d.objects.length > 0 ? s.importFinishedBody : s.importFinishedNoObjects, vars),
        tags: ['inbox_tray'],
        url: null,
        lead: null,
      };
    }
    case 'import.failed': {
      const origin = importOrigin(event.data, s);
      return {
        title: fill(s.importFailedTitle, { origin }),
        body: fill(s.importFailedBody, { error: withoutOrigin(event.data.error ?? '?', origin) }),
        tags: ['warning'],
        url: null,
        lead: null,
      };
    }
    case 'night.clear': {
      const body = clearNightBody(event.data, lang, options);
      return {
        title: fill(s.clearTitle, { site: event.data.siteName }), body, tags: ['milky_way'], url: null, lead: body.split('\n')[0] ?? null,
        // With the plan line on, a tap opens the planner, so the line's "tap to plan" is true.
        deepLink: options.details?.plan ? 'nebulis://planner' : null,
      };
    }
    case 'night.dew': {
      const d = event.data;
      const lines = [fill(d.level === 'likely' ? s.dewLikely : s.dewPossible, { time: formatClock(d.from, d.timeZone) })];
      if (d.lowTempC !== null) lines.push(fill(s.dewLow, { temp: formatTemperature(d.lowTempC, options.temperatureUnit ?? 'celsius') }));
      // The first line is the point of the warning, so a phone shows it under the title.
      return { title: fill(s.dewTitle, { site: d.siteName }), body: lines.join('\n'), tags: ['droplet'], url: null, lead: lines[0] ?? null };
    }
    case 'imaging.stalled': {
      const d = event.data;
      const lines = [fill(s.stalledBody, { minutes: d.minutes })];
      if (d.frames > 0) lines.push(fill(s.stalledFrames, { frames: d.frames }));
      return { title: fill(s.stalledTitle, { target: d.target }), body: lines.join('\n'), tags: ['warning'], url: null, lead: lines[0] ?? null };
    }
    case 'storage.low': {
      const d = event.data;
      const body = fill(s.storageBody, { minutes: d.minutes, free: d.freeGb.toFixed(1) });
      return { title: fill(s.storageTitle, { telescope: d.telescopeName }), body, tags: ['warning'], url: null, lead: body };
    }
    case 'battery.low': {
      const d = event.data;
      const lines = [fill(s.batteryBody, { percent: Math.round(d.percent) })];
      if (d.minutesLeft !== null) lines.push(fill(s.batteryMinutes, { minutes: d.minutesLeft }));
      return { title: fill(s.batteryTitle, { telescope: d.telescopeName }), body: lines.join('\n'), tags: ['battery'], url: null, lead: lines[0] ?? null };
    }
    case 'frames.dropping': {
      const d = event.data;
      const body = fill(d.dawn ? s.droppingDawnBody : s.droppingBody, { dropped: d.dropped, total: d.total, percent: d.percent });
      return { title: fill(s.droppingTitle, { target: d.target ?? s.thisTelescope }), body, tags: ['warning'], url: null, lead: body };
    }
    case 'clouds.arriving': {
      const d = event.data;
      const body = fill(s.cloudsBody, { percent: Math.round(d.percent), time: formatClock(d.from, d.timeZone) });
      return { title: fill(s.cloudsTitle, { site: d.siteName }), body, tags: ['cloud'], url: null, lead: body };
    }
    case 'night.watchdog':
      return watchdogMessage(event.data, s);
    case 'asiair.trouble':
      return asiairTroubleMessage(event.data, s);
    case 'goal.reached': {
      const d = event.data;
      const lines = d.filters.map(f => fill(f.filter === null ? s.goalReachedLineNoFilter : s.goalReachedLine, {
        goal: formatHours(f.goalSec / 3600, lang), filter: f.filter ?? '',
      }));
      if (d.complete) lines.push(s.goalReachedComplete);
      return { title: fill(s.goalReachedTitle, { object: d.objectName }), body: lines.join('\n'), tags: ['trophy'], url: null, lead: lines[0] ?? null };
    }
    case 'goal.close': {
      const d = event.data;
      const title = d.goals.length === 1
        ? fill(s.goalCloseTitleOne, { object: d.goals[0]!.objectName })
        : fill(s.goalCloseTitleMany, { count: d.goals.length });
      return { title, body: goalCloseBody(d, lang), tags: ['dart'], url: null, lead: null };
    }
    case 'calibration.missing': {
      const d = event.data;
      const lines = d.sets.map(set => calibrationSetLine(set, s));
      const objects = [...new Set(d.sets.flatMap(set => set.objects))];
      const title = objects.length === 1 ? fill(s.calTitleOne, { object: objects[0]! }) : s.calTitle;
      return { title, body: lines.join('\n'), tags: ['warning'], url: null, lead: lines[0] ?? null };
    }
    case 'night.poor': {
      const body = poorNightBody(event.data, lang);
      return { title: fill(s.poorTitle, { object: event.data.objectName }), body, tags: ['chart_with_downwards_trend'], url: null, lead: body.split('\n')[0] ?? null };
    }
    case 'iss.pass': {
      const d = event.data;
      const dir = (az: number) => compassPoint(az, s.issCompass);
      const lines = [fill(s.issBody, {
        from: dir(d.startAz), start: formatClock(d.start, d.timeZone),
        alt: Math.round(d.maxAlt), peak: fill(s.issPeakDir, { dir: dir(d.peakAz) }), top: formatClock(d.peak, d.timeZone),
        to: dir(d.endAz), end: formatClock(d.end, d.timeZone),
      })];
      if (d.magnitude !== null) lines.push(fill(s.issMag, { mag: d.magnitude.toFixed(1) }));
      if (d.endsInShadow) lines.push(s.issShadow);
      if (d.staleDays !== null) lines.push(fill(s.issStale, { days: d.staleDays }));
      return { title: fill(s.issTitle, { minutes: d.leadMinutes, site: d.siteName }), body: lines.join('\n'), tags: ['satellite'], url: null, lead: lines[0] ?? null };
    }
    case 'iss.transit': {
      const d = event.data;
      const minutes = Math.max(1, Math.round((Date.parse(d.time) - Date.parse(event.occurredAt)) / 60_000));
      const when = minutes >= 120 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
      const title = fill(d.body === 'moon' ? s.transitTitleMoon : s.transitTitleSun, { when });
      const lines = [
        fill(s.transitTime, { time: `${formatClock(d.time, d.timeZone)}:${formatSeconds(d.time)}`, duration: d.durationSec.toFixed(1) }),
        d.siteInBand
          ? fill(s.transitInBand, { distance: formatDistance(d.distanceKm, options.distanceUnit ?? 'km') })
          : fill(s.transitDrive, {
            distance: formatDistance(d.distanceKm, options.distanceUnit ?? 'km'), dir: compassPoint(d.bearingDeg, s.issCompass),
            width: formatDistance(2 * d.bandHalfWidthKm, options.distanceUnit ?? 'km'),
          }),
        fill(d.stage === 'day' ? s.transitDay : s.transitFinal, { hours: Math.round(d.tleAgeHours) }),
      ];
      if (d.body === 'sun') lines.push(s.transitSolar);
      return { title, body: lines.join('\n'), tags: ['satellite'], url: null, lead: lines[0] ?? null };
    }
    case 'update.available':
      return {
        title: fill(s.updateTitle, { version: event.data.latestVersion }),
        body: fill(s.updateBody, { current: event.data.currentVersion }),
        tags: ['arrow_up'],
        url: event.data.notesUrl,
        lead: null,
      };
    case 'test':
      return { title: s.testTitle, body: s.testBody, tags: ['bell'], url: null, lead: null };
  }
}

/** One set to shoot: "Darks: 300 s, gain 100, offset 50, −10 °C, ZWO ASI2600MM Pro (for NGC 7000, IC 5070)". */
function calibrationSetLine(set: CalibrationMissingSet, s: (typeof STRINGS)['en']): string {
  const parts: string[] = [];
  if (set.kind === 'flat') {
    if (set.filter) parts.push(set.filter);
    if (set.cameraAngleDeg !== null) parts.push(`${Math.round(set.cameraAngleDeg)}°`);
    if (set.telescope) parts.push(set.telescope);
  } else {
    if (set.exposureSec !== null) parts.push(`${set.exposureSec} s`);
    if (set.gain !== null) parts.push(fill(s.calGain, { v: set.gain }));
    if (set.offset !== null) parts.push(fill(s.calOffset, { v: set.offset }));
    if (set.kind === 'dark' && set.sensorTempC !== null) parts.push(`${Math.round(set.sensorTempC)} °C`);
  }
  if (set.camera) parts.push(set.camera);
  if (set.binning !== null && set.binning !== 1) parts.push(`bin ${set.binning}`);
  const kind = set.kind === 'dark' ? s.calDark : set.kind === 'flat' ? s.calFlat : s.calFlatCal;
  return `${kind}: ${parts.join(', ')} (${fill(s.calFor, { objects: set.objects.join(', ') })})`;
}
