/**
 * Human text for an alert, in the language chosen in the alert options.
 *
 * The server has no i18n framework (the web client's locale files are bundled
 * into the SPA), and alerts are a handful of short sentences, so the strings
 * live here, one table per language. Every table has the same keys; the
 * parity test in tests/backend/alertDelivery.test.ts keeps it that way.
 */
import { localDateKey } from '../timezone.js';
import type {
  AlertDetails, AlertEvent, AlertLanguage, AsiairTroubleAlertData, CalibrationExpiringSet, CalibrationMissingAlertData, CalibrationMissingSet, ClearNightAlertData, GoalCloseAlertData,
  GoalReachedAlertData, ImportAlertData, IssTransitAlertData, WatchdogAlertData,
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
}

type Strings = Record<keyof (typeof STRINGS)['en'], string>;
type Vars = Record<string, string | number>;

const STRINGS = {
  en: {
    issStale: 'Orbit data {days} days old: times may be minutes off.',
    issCompass: 'N,NE,E,SE,S,SW,W,NW',
    issPeakDir: 'in the {dir}',
    importFinishedNoObjects: 'Open the library to see them.',
    originFolder: 'a local folder',
    originTelescope: 'the telescope',
    more: '+{count} more',
    clearMoon: 'Moon {illum}%, down for {down}',
    clearMoonUp: 'Moon {illum}%, up the whole time',
    clearMoonSets: 'Moon {illum}%, sets {time}',
    clearMoonRises: 'Moon {illum}%, rises {time}',
    clearMoonNone: 'Moon {illum}%, no interference',
    clearDewLikely: 'Dew likely from {time}, low {temp}',
    clearDewPossible: 'Dew possible from {time}, low {temp}',
    clearDewNone: 'No dew expected, low {temp}',
    clearPlan: 'Planned: {objects}',
    clearPlanNone: 'Nothing planned. Tap to plan.',
    dewLikely: 'Dew likely from {time}',
    dewPossible: 'Dew possible from {time}',
    goalReachedLine: '{goal} {filter} reached',
    goalReachedLineNoFilter: '{goal} reached',
    goalCloseTitleMany: '{count} goals within reach tonight',
    goalCloseLine: '{object}: {left} {filter} left, {up} clear tonight',
    goalCloseLineNoFilter: '{object}: {left} left, {up} clear tonight',
    calTitle: 'Calibration missing for tonight',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat darks or bias for the flats',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'for {objects}',
    expTitle: 'Darks or bias to shoot again',
    expTitleOne: '{kind} to shoot again',
    expBias: 'Bias',
    expSoon: 'expire in {days} days ({date})',
    expTomorrow: 'expire tomorrow',
    expToday: 'expired today',
    expYesterday: 'expired yesterday',
    expAgo: 'expired {days} days ago',
    expFiles: '{n} files',
    watchdogSoftAdvice: 'Check the focus.',
    seeing1: 'excellent', seeing2: 'good', seeing3: 'average', seeing4: 'poor', seeing5: 'bad',
    updateTitle: 'Nebulis {version} is available',
    transitMoonTomorrow: 'ISS crosses the Moon tomorrow',
    transitMoonToday: 'ISS crosses the Moon today',
    transitMoonAt: 'ISS crosses the Moon at {time}',
    transitSunTomorrow: 'ISS crosses the Sun tomorrow',
    transitSunToday: 'ISS crosses the Sun today',
    transitSunAt: 'ISS crosses the Sun at {time}',
    transitSolar: 'Use a solar filter.',
    transitDayBody: '{time} for {duration} s, {where}. Exact time comes 2 h before.',
    transitFinalBody: 'Lasts {duration} s, {where}.',
    transitBest: 'best seen {distance} {dir} of you',
    transitHere: 'you are in the right place',
    issTitle: 'ISS visible at {start}',
    issBody: 'Look {from}. Highest at {top}, {alt}° up {peak}.',
    filesOne: '{count} new file',
    filesFew: '{count} new files',
    filesMany: '{count} new files',
    importOneTitle: '{object}: {files}',
    importOneBody: 'From {origin}.',
    importManyTitle: '{count} objects added',
    importManyBody: '{objects}. {files} from {origin}.',
    importNoObjectTitle: '{files} from {origin}',
    importFailedTitle: 'Couldn\'t import from {origin}',
    clearTitle: 'Clear from {start} to {end}',
    clearSeeing: '{Label} seeing.',
    dewLow: 'Low of {temp}.',
    dewHeater: 'Turn on your dew heater.',
    dewHeaterOff: '{telescope}\'s dew heater is off.',
    stalledTitle: '{target} stopped at {time}',
    stalledTitleNoTime: '{target} stopped',
    stalledFrames: '{frames} frames tonight.',
    stalledBody: 'Could be clouds, lost tracking, or its app was closed.',
    storageTitle: '{telescope} is full at about {time}',
    storageTitleNoTime: '{telescope} is almost full',
    storageBody: '{free} GB left. After that, frames are not saved.',
    batteryTitle: '{telescope} battery at {percent}%',
    batteryBody: 'Not charging.',
    batteryUntil: 'Lasts until about {time}.',
    droppingTitle: 'Losing {percent}% of {target}\'s frames',
    droppingBody: '{dropped} of {total} dropped. Check focus, tracking and clouds.',
    droppingDawnTitle: 'It\'s getting light. Stop {target}?',
    droppingDawnBody: '{dropped} of {total} frames dropped. Nothing is wrong with the telescope.',
    cloudsTitle: 'Clouds expected at {time}',
    cloudsBody: '{percent}% cover forecast. {telescope} is still imaging {target}.',
    cloudsBodyNoTarget: '{percent}% cover forecast. {telescope} is still imaging.',
    goalReachedTitle: '{object} reached its {goal} goal',
    goalReachedTitleFilter: '{object} reached its {goal} {filter} goal',
    goalReachedTitleMany: '{object} reached {count} goals',
    goalReachedComplete: 'Every goal for {object} is done.',
    goalReachedOpen: 'Its other goals are still open.',
    goalCloseTitleOne: 'Finish {object} tonight?',
    goalCloseBody: '{left} left to shoot, and {up} of clear sky while it is up.',
    goalCloseBodyFilter: '{left} of {filter} left to shoot, and {up} of clear sky while it is up.',
    poorTitle: '{object} had a poor night',
    poorBody: '{kept}% of {frames} frames kept on {date}, usually {usual}%.',
    calNoDark: 'No matching darks for tonight',
    calNoFlat: 'No matching flats for tonight',
    calNoFlatCal: 'No flat darks or bias for tonight',
    calShoot: 'Shoot {settings}, for {objects}.',
    calShootOn: 'Shoot {settings} on the {camera}, for {objects}.',
    watchdogSoftTitle: '{object} is out of focus',
    watchdogSoftBody: '{count} of the last {window} frames are soft.',
    watchdogSoftMeasured: '{count} of the last {window} frames are soft: stars {value}, up from {typical}.',
    watchdogCloudsTitle: 'Clouds over {object}',
    watchdogCloudsBody: '{count} of the last {window} frames show clouds.',
    watchdogCloudsMeasured: '{count} of the last {window} frames show clouds: {value}% fewer stars.',
    watchdogTrailsTitle: '{object}\'s stars are trailing',
    watchdogTrailsBody: '{count} of the last {window} frames show it. Check the guiding and the mount.',
    watchdogSpotsTitle: 'Dew spots on {object}',
    watchdogSpotsBody: '{count} of the last {window} frames show them. Check the dew heater.',
    watchdogSoftBack: '{object} is sharp again',
    watchdogCloudsBack: 'The sky over {object} is clear again',
    watchdogTrailsBack: '{object}\'s stars are round again',
    watchdogSpotsBack: 'The dew spots on {object} are gone',
    watchdogBackBody: 'The last {window} frames are good.',
    asiairGuidingTitle: 'Guiding lost on {name}',
    asiairAutofocusTitle: 'Autofocus failed on {name}',
    asiairFocusDriftTitle: 'Focus is drifting on {name}',
    asiairGuidingBack: 'Guiding again on {name}',
    asiairAutofocusBack: 'Autofocus works again on {name}',
    asiairFocusDriftBack: 'Focus is back on {name}',
    asiairGuidingStopped: 'No guiding for {minutes} min, still taking frames.',
    asiairGuidingLosses: 'Guide star lost {count} times in 10 min.',
    asiairGuidingAdvice: 'Check for clouds, the guide star and the mount.',
    asiairAutofocusBody: 'Frames may be soft until the next one works.',
    asiairFocusDriftBody: 'Star size {hfd}, was {first} at the first autofocus. Check for dew and a slipping focuser.',
    updateBody: 'Your server runs {current}.',
    testTitle: 'Alerts are working',
    testBodyPhone: 'This phone will get the alerts you choose in Settings.',
    testBodyChannel: 'This channel will get the alerts you choose in Settings.',
    decimal: '.',
  },
  fr: {
    issStale: 'Données d\'orbite vieilles de {days} jours : les heures peuvent varier de quelques minutes.',
    issCompass: 'N,NE,E,SE,S,SO,O,NO',
    issPeakDir: 'au {dir}',
    importFinishedNoObjects: 'Ouvrez la bibliothèque pour les voir.',
    originFolder: 'un dossier local',
    originTelescope: 'le télescope',
    more: 'et {count} autres',
    clearMoon: 'Lune à {illum} %, sous l’horizon pendant {down}',
    clearMoonUp: 'Lune à {illum} %, levée pendant tout ce temps',
    clearMoonSets: 'Lune à {illum} %, se couche à {time}',
    clearMoonRises: 'Lune à {illum} %, se lève à {time}',
    clearMoonNone: 'Lune à {illum} %, sans gêne',
    clearDewLikely: 'Rosée probable dès {time}, minimum {temp}',
    clearDewPossible: 'Rosée possible dès {time}, minimum {temp}',
    clearDewNone: 'Pas de rosée prévue, minimum {temp}',
    clearPlan: 'Prévu : {objects}',
    clearPlanNone: 'Rien de prévu. Touchez pour planifier.',
    dewLikely: 'Rosée probable dès {time}',
    dewPossible: 'Rosée possible dès {time}',
    goalReachedLine: 'Objectif de {goal} en {filter} atteint',
    goalReachedLineNoFilter: 'Objectif de {goal} atteint',
    goalCloseTitleMany: '{count} objectifs à portée ce soir',
    goalCloseLine: '{object} : encore {left} en {filter}, {up} de ciel dégagé ce soir',
    goalCloseLineNoFilter: '{object} : encore {left}, {up} de ciel dégagé ce soir',
    calTitle: 'Calibration manquante pour cette nuit',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat-darks ou bias pour les flats',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'pour {objects}',
    expTitle: 'Darks ou bias à refaire',
    expTitleOne: '{kind} à refaire',
    expBias: 'Bias',
    expSoon: 'expirent dans {days} jours ({date})',
    expTomorrow: 'expirent demain',
    expToday: 'expirés aujourd\'hui',
    expYesterday: 'expirés hier',
    expAgo: 'expirés depuis {days} jours',
    expFiles: '{n} fichiers',
    watchdogSoftAdvice: 'Vérifiez la mise au point.',
    seeing1: 'excellent', seeing2: 'bon', seeing3: 'moyen', seeing4: 'médiocre', seeing5: 'mauvais',
    updateTitle: 'Nebulis {version} est disponible',
    transitMoonTomorrow: 'L\'ISS passe devant la Lune demain',
    transitMoonToday: 'L\'ISS passe devant la Lune aujourd\'hui',
    transitMoonAt: 'L\'ISS passe devant la Lune à {time}',
    transitSunTomorrow: 'L\'ISS passe devant le Soleil demain',
    transitSunToday: 'L\'ISS passe devant le Soleil aujourd\'hui',
    transitSunAt: 'L\'ISS passe devant le Soleil à {time}',
    transitSolar: 'Utilisez un filtre solaire.',
    transitDayBody: '{time} pendant {duration} s, {where}. L\'heure exacte arrive 2 h avant.',
    transitFinalBody: 'Dure {duration} s, {where}.',
    transitBest: 'idéalement à {distance} {dir} de vous',
    transitHere: 'vous êtes au bon endroit',
    issTitle: 'ISS visible à {start}',
    issBody: 'Regardez vers {from}. Au plus haut à {top}, {alt}° {peak}.',
    filesOne: '{count} nouveau fichier',
    filesFew: '{count} nouveaux fichiers',
    filesMany: '{count} nouveaux fichiers',
    importOneTitle: '{object} : {files}',
    importOneBody: 'Depuis {origin}.',
    importManyTitle: '{count} objets ajoutés',
    importManyBody: '{objects}. {files} depuis {origin}.',
    importNoObjectTitle: '{files} depuis {origin}',
    importFailedTitle: 'Import impossible depuis {origin}',
    clearTitle: 'Ciel dégagé de {start} à {end}',
    clearSeeing: 'Seeing {label}.',
    dewLow: 'Minimum {temp}.',
    dewHeater: 'Allumez votre résistance anti-buée.',
    dewHeaterOff: '{telescope} : résistance anti-buée éteinte.',
    stalledTitle: '{target} : arrêt à {time}',
    stalledTitleNoTime: '{target} : imagerie arrêtée',
    stalledFrames: '{frames} images cette nuit.',
    stalledBody: 'Nuages, suivi perdu ou appli fermée ?',
    storageTitle: '{telescope} : plein vers {time}',
    storageTitleNoTime: '{telescope} : presque plein',
    storageBody: '{free} Go libres. Ensuite, les images ne sont plus enregistrées.',
    batteryTitle: '{telescope} : batterie à {percent} %',
    batteryBody: 'Pas en charge.',
    batteryUntil: 'Tient jusqu\'à {time} environ.',
    droppingTitle: '{target} : {percent} % des images écartées',
    droppingBody: '{dropped} sur {total}. Vérifiez la mise au point, le suivi et les nuages.',
    droppingDawnTitle: 'Le jour se lève. Arrêter {target} ?',
    droppingDawnBody: '{dropped} images sur {total} écartées. Le télescope n\'a pas de problème.',
    cloudsTitle: 'Nuages prévus à {time}',
    cloudsBody: 'Couverture prévue : {percent} %. {telescope} photographie encore {target}.',
    cloudsBodyNoTarget: 'Couverture prévue : {percent} %. {telescope} photographie encore.',
    goalReachedTitle: '{object} : objectif de {goal} atteint',
    goalReachedTitleFilter: '{object} : objectif de {goal} en {filter} atteint',
    goalReachedTitleMany: '{object} : {count} objectifs atteints',
    goalReachedComplete: 'Tous les objectifs de {object} sont atteints.',
    goalReachedOpen: 'Ses autres objectifs restent à atteindre.',
    goalCloseTitleOne: 'Terminer {object} ce soir ?',
    goalCloseBody: 'Encore {left} à photographier, et {up} de ciel dégagé pendant sa visibilité.',
    goalCloseBodyFilter: 'Encore {left} en {filter} à photographier, et {up} de ciel dégagé pendant sa visibilité.',
    poorTitle: '{object} : nuit médiocre',
    poorBody: '{kept} % des {frames} images gardées le {date}, {usual} % d\'habitude.',
    calNoDark: 'Pas de darks adaptés pour cette nuit',
    calNoFlat: 'Pas de flats adaptés pour cette nuit',
    calNoFlatCal: 'Ni flat-darks ni bias pour cette nuit',
    calShoot: 'À faire : {settings}, pour {objects}.',
    calShootOn: 'À faire : {settings} avec la {camera}, pour {objects}.',
    watchdogSoftTitle: '{object} : images floues',
    watchdogSoftBody: '{count} des {window} dernières images sont floues.',
    watchdogSoftMeasured: '{count} des {window} dernières images sont floues : étoiles de {value}, contre {typical}.',
    watchdogCloudsTitle: '{object} : nuages',
    watchdogCloudsBody: '{count} des {window} dernières images montrent des nuages.',
    watchdogCloudsMeasured: '{count} des {window} dernières images montrent des nuages : {value} % d\'étoiles en moins.',
    watchdogTrailsTitle: '{object} : étoiles allongées',
    watchdogTrailsBody: 'Visible sur {count} des {window} dernières images. Vérifiez le guidage et la monture.',
    watchdogSpotsTitle: '{object} : taches de rosée',
    watchdogSpotsBody: 'Visibles sur {count} des {window} dernières images. Vérifiez la résistance anti-buée.',
    watchdogSoftBack: '{object} : images de nouveau nettes',
    watchdogCloudsBack: '{object} : ciel de nouveau dégagé',
    watchdogTrailsBack: '{object} : étoiles de nouveau rondes',
    watchdogSpotsBack: '{object} : plus de taches de rosée',
    watchdogBackBody: 'Les {window} dernières images sont bonnes.',
    asiairGuidingTitle: '{name} : guidage perdu',
    asiairAutofocusTitle: '{name} : échec de l\'autofocus',
    asiairFocusDriftTitle: '{name} : la mise au point dérive',
    asiairGuidingBack: '{name} : guidage repris',
    asiairAutofocusBack: '{name} : l\'autofocus refonctionne',
    asiairFocusDriftBack: '{name} : mise au point rétablie',
    asiairGuidingStopped: 'Pas de guidage depuis {minutes} min, les poses continuent.',
    asiairGuidingLosses: 'Étoile guide perdue {count} fois en 10 min.',
    asiairGuidingAdvice: 'Vérifiez les nuages, l\'étoile guide et la monture.',
    asiairAutofocusBody: 'Les images peuvent être floues jusqu\'au prochain réussi.',
    asiairFocusDriftBody: 'Taille des étoiles {hfd}, contre {first} au premier autofocus. Vérifiez la buée et le focuser.',
    updateBody: 'Votre serveur utilise la version {current}.',
    testTitle: 'Les alertes fonctionnent',
    testBodyPhone: 'Ce téléphone recevra les alertes choisies dans les paramètres.',
    testBodyChannel: 'Ce canal recevra les alertes choisies dans les paramètres.',
    decimal: ',',
  },
  de: {
    issStale: 'Bahndaten {days} Tage alt: Die Zeiten können um Minuten abweichen.',
    issCompass: 'N,NO,O,SO,S,SW,W,NW',
    issPeakDir: 'im {dir}',
    importFinishedNoObjects: 'Öffnen Sie die Bibliothek, um sie zu sehen.',
    originFolder: 'einem lokalen Ordner',
    originTelescope: 'dem Teleskop',
    more: '+{count} weitere',
    clearMoon: 'Mond {illum} %, unter dem Horizont für {down}',
    clearMoonUp: 'Mond {illum} %, die ganze Zeit über dem Horizont',
    clearMoonSets: 'Mond {illum} %, geht um {time} unter',
    clearMoonRises: 'Mond {illum} %, geht um {time} auf',
    clearMoonNone: 'Mond {illum} %, stört kaum',
    clearDewLikely: 'Tau wahrscheinlich ab {time}, Tiefstwert {temp}',
    clearDewPossible: 'Tau möglich ab {time}, Tiefstwert {temp}',
    clearDewNone: 'Kein Tau erwartet, Tiefstwert {temp}',
    clearPlan: 'Geplant: {objects}',
    clearPlanNone: 'Nichts geplant. Zum Planen tippen.',
    dewLikely: 'Tau wahrscheinlich ab {time}',
    dewPossible: 'Tau möglich ab {time}',
    goalReachedLine: 'Ziel von {goal} {filter} erreicht',
    goalReachedLineNoFilter: 'Ziel von {goal} erreicht',
    goalCloseTitleMany: '{count} Ziele heute Nacht erreichbar',
    goalCloseLine: '{object}: noch {left} {filter}, heute Nacht {up} klar',
    goalCloseLineNoFilter: '{object}: noch {left}, heute Nacht {up} klar',
    calTitle: 'Kalibrierung fehlt für heute Nacht',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat-Darks oder Bias für die Flats',
    calGain: 'Gain {v}',
    calOffset: 'Offset {v}',
    calFor: 'für {objects}',
    expTitle: 'Darks oder Bias neu aufnehmen',
    expTitleOne: '{kind} neu aufnehmen',
    expBias: 'Bias',
    expSoon: 'laufen in {days} Tagen ab ({date})',
    expTomorrow: 'laufen morgen ab',
    expToday: 'heute abgelaufen',
    expYesterday: 'gestern abgelaufen',
    expAgo: 'seit {days} Tagen abgelaufen',
    expFiles: '{n} Dateien',
    watchdogSoftAdvice: 'Prüfen Sie den Fokus.',
    seeing1: 'ausgezeichnet', seeing2: 'gut', seeing3: 'mittel', seeing4: 'schlecht', seeing5: 'sehr schlecht',
    updateTitle: 'Nebulis {version} ist verfügbar',
    transitMoonTomorrow: 'ISS morgen vor dem Mond',
    transitMoonToday: 'ISS heute vor dem Mond',
    transitMoonAt: 'ISS um {time} vor dem Mond',
    transitSunTomorrow: 'ISS morgen vor der Sonne',
    transitSunToday: 'ISS heute vor der Sonne',
    transitSunAt: 'ISS um {time} vor der Sonne',
    transitSolar: 'Sonnenfilter verwenden.',
    transitDayBody: '{time} für {duration} s, {where}. Die genaue Zeit kommt 2 h vorher.',
    transitFinalBody: 'Dauert {duration} s, {where}.',
    transitBest: 'am besten {distance} {dir} von Ihnen',
    transitHere: 'Sie sind am richtigen Ort',
    issTitle: 'ISS sichtbar um {start}',
    issBody: 'Blick nach {from}. Am höchsten um {top}, {alt}° {peak}.',
    filesOne: '{count} neue Datei',
    filesFew: '{count} neue Dateien',
    filesMany: '{count} neue Dateien',
    importOneTitle: '{object}: {files}',
    importOneBody: 'Von {origin}.',
    importManyTitle: '{count} Objekte hinzugefügt',
    importManyBody: '{objects}. {files} von {origin}.',
    importNoObjectTitle: '{files} von {origin}',
    importFailedTitle: 'Import von {origin} fehlgeschlagen',
    clearTitle: 'Klar von {start} bis {end}',
    clearSeeing: 'Seeing {label}.',
    dewLow: 'Tiefstwert {temp}.',
    dewHeater: 'Schalten Sie Ihre Tauheizung ein.',
    dewHeaterOff: '{telescope}: Tauheizung ist aus.',
    stalledTitle: '{target}: gestoppt um {time}',
    stalledTitleNoTime: '{target}: Aufnahme gestoppt',
    stalledFrames: '{frames} Bilder heute Nacht.',
    stalledBody: 'Vielleicht Wolken, verlorene Nachführung oder die App wurde geschlossen.',
    storageTitle: '{telescope}: voll gegen {time}',
    storageTitleNoTime: '{telescope}: Speicher fast voll',
    storageBody: 'Noch {free} GB frei. Danach werden keine Bilder mehr gespeichert.',
    batteryTitle: '{telescope}: Akku bei {percent} %',
    batteryBody: 'Lädt nicht.',
    batteryUntil: 'Reicht bis etwa {time}.',
    droppingTitle: '{target}: {percent} % der Bilder verworfen',
    droppingBody: '{dropped} von {total}. Prüfen Sie Fokus, Nachführung und Wolken.',
    droppingDawnTitle: 'Es wird hell. {target} stoppen?',
    droppingDawnBody: '{dropped} von {total} Bildern verworfen. Mit dem Teleskop ist alles in Ordnung.',
    cloudsTitle: 'Wolken ab {time} erwartet',
    cloudsBody: '{percent} % Bewölkung vorhergesagt. {telescope} nimmt noch {target} auf.',
    cloudsBodyNoTarget: '{percent} % Bewölkung vorhergesagt. {telescope} nimmt noch auf.',
    goalReachedTitle: '{object}: Ziel von {goal} erreicht',
    goalReachedTitleFilter: '{object}: Ziel von {goal} {filter} erreicht',
    goalReachedTitleMany: '{object}: {count} Ziele erreicht',
    goalReachedComplete: 'Alle Ziele für {object} sind erreicht.',
    goalReachedOpen: 'Die anderen Ziele sind noch offen.',
    goalCloseTitleOne: '{object} heute Nacht abschließen?',
    goalCloseBody: 'Noch {left} aufzunehmen, und {up} klarer Himmel, solange es am Himmel steht.',
    goalCloseBodyFilter: 'Noch {left} {filter} aufzunehmen, und {up} klarer Himmel, solange es am Himmel steht.',
    poorTitle: '{object}: schwache Nacht',
    poorBody: '{kept} % von {frames} Bildern am {date} behalten, sonst {usual} %.',
    calNoDark: 'Keine passenden Darks für heute Nacht',
    calNoFlat: 'Keine passenden Flats für heute Nacht',
    calNoFlatCal: 'Keine Flat-Darks oder Bias für heute Nacht',
    calShoot: 'Aufzunehmen: {settings}, für {objects}.',
    calShootOn: 'Aufzunehmen: {settings} mit der {camera}, für {objects}.',
    watchdogSoftTitle: '{object} ist unscharf',
    watchdogSoftBody: '{count} der letzten {window} Aufnahmen sind unscharf.',
    watchdogSoftMeasured: '{count} der letzten {window} Aufnahmen sind unscharf: Sterne {value}, vorher {typical}.',
    watchdogCloudsTitle: '{object}: Wolken',
    watchdogCloudsBody: '{count} der letzten {window} Aufnahmen zeigen Wolken.',
    watchdogCloudsMeasured: '{count} der letzten {window} Aufnahmen zeigen Wolken: {value} % weniger Sterne.',
    watchdogTrailsTitle: '{object}: Sterne sind verzogen',
    watchdogTrailsBody: 'Bei {count} der letzten {window} Aufnahmen. Prüfen Sie Guiding und Montierung.',
    watchdogSpotsTitle: '{object}: Tauflecken',
    watchdogSpotsBody: 'Bei {count} der letzten {window} Aufnahmen. Prüfen Sie die Tauheizung.',
    watchdogSoftBack: '{object} ist wieder scharf',
    watchdogCloudsBack: '{object}: Himmel wieder klar',
    watchdogTrailsBack: '{object}: Sterne wieder rund',
    watchdogSpotsBack: '{object}: Tauflecken sind weg',
    watchdogBackBody: 'Die letzten {window} Aufnahmen sind gut.',
    asiairGuidingTitle: '{name}: Guiding verloren',
    asiairAutofocusTitle: '{name}: Autofokus fehlgeschlagen',
    asiairFocusDriftTitle: '{name}: Fokus driftet',
    asiairGuidingBack: '{name}: Guiding läuft wieder',
    asiairAutofocusBack: '{name}: Autofokus klappt wieder',
    asiairFocusDriftBack: '{name}: Fokus wieder gut',
    asiairGuidingStopped: 'Seit {minutes} min kein Guiding, Aufnahmen laufen weiter.',
    asiairGuidingLosses: 'Leitstern in 10 min {count}-mal verloren.',
    asiairGuidingAdvice: 'Prüfen Sie Wolken, Leitstern und Montierung.',
    asiairAutofocusBody: 'Aufnahmen können unscharf sein, bis der nächste gelingt.',
    asiairFocusDriftBody: 'Sterngröße {hfd}, beim ersten Autofokus {first}. Prüfen Sie Tau und Fokussierer.',
    updateBody: 'Ihr Server läuft mit {current}.',
    testTitle: 'Benachrichtigungen funktionieren',
    testBodyPhone: 'Dieses Telefon erhält die in den Einstellungen gewählten Benachrichtigungen.',
    testBodyChannel: 'Dieser Kanal erhält die in den Einstellungen gewählten Benachrichtigungen.',
    decimal: ',',
  },
  es: {
    issStale: 'Datos de órbita de hace {days} días: las horas pueden variar unos minutos.',
    issCompass: 'N,NE,E,SE,S,SO,O,NO',
    issPeakDir: 'al {dir}',
    importFinishedNoObjects: 'Abre la biblioteca para verlos.',
    originFolder: 'una carpeta local',
    originTelescope: 'el telescopio',
    more: 'y {count} más',
    clearMoon: 'Luna al {illum} %, bajo el horizonte durante {down}',
    clearMoonUp: 'Luna al {illum} %, sobre el horizonte todo el tiempo',
    clearMoonSets: 'Luna al {illum} %, se pone a las {time}',
    clearMoonRises: 'Luna al {illum} %, sale a las {time}',
    clearMoonNone: 'Luna al {illum} %, sin interferencia',
    clearDewLikely: 'Rocío probable desde las {time}, mínima {temp}',
    clearDewPossible: 'Rocío posible desde las {time}, mínima {temp}',
    clearDewNone: 'Sin rocío previsto, mínima {temp}',
    clearPlan: 'Planificado: {objects}',
    clearPlanNone: 'Nada planificado. Toca para planificar.',
    dewLikely: 'Rocío probable desde las {time}',
    dewPossible: 'Rocío posible desde las {time}',
    goalReachedLine: 'Objetivo de {goal} en {filter} alcanzado',
    goalReachedLineNoFilter: 'Objetivo de {goal} alcanzado',
    goalCloseTitleMany: '{count} objetivos al alcance esta noche',
    goalCloseLine: '{object}: faltan {left} en {filter}, {up} despejadas esta noche',
    goalCloseLineNoFilter: '{object}: faltan {left}, {up} despejadas esta noche',
    calTitle: 'Falta calibración para esta noche',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat darks o bias para los flats',
    calGain: 'ganancia {v}',
    calOffset: 'offset {v}',
    calFor: 'para {objects}',
    expTitle: 'Darks o bias para repetir',
    expTitleOne: '{kind} para repetir',
    expBias: 'Bias',
    expSoon: 'caducan en {days} días ({date})',
    expTomorrow: 'caducan mañana',
    expToday: 'caducados hoy',
    expYesterday: 'caducados ayer',
    expAgo: 'caducados hace {days} días',
    expFiles: '{n} archivos',
    watchdogSoftAdvice: 'Revisa el enfoque.',
    seeing1: 'excelente', seeing2: 'bueno', seeing3: 'medio', seeing4: 'malo', seeing5: 'muy malo',
    updateTitle: 'Nebulis {version} está disponible',
    transitMoonTomorrow: 'La ISS cruza la Luna mañana',
    transitMoonToday: 'La ISS cruza la Luna hoy',
    transitMoonAt: 'La ISS cruza la Luna a las {time}',
    transitSunTomorrow: 'La ISS cruza el Sol mañana',
    transitSunToday: 'La ISS cruza el Sol hoy',
    transitSunAt: 'La ISS cruza el Sol a las {time}',
    transitSolar: 'Usa un filtro solar.',
    transitDayBody: '{time} durante {duration} s, {where}. La hora exacta llega 2 h antes.',
    transitFinalBody: 'Dura {duration} s, {where}.',
    transitBest: 'se ve mejor a {distance} al {dir}',
    transitHere: 'estás en el lugar correcto',
    issTitle: 'ISS visible a las {start}',
    issBody: 'Mira al {from}. Punto más alto a las {top}, {alt}° {peak}.',
    filesOne: '{count} archivo nuevo',
    filesFew: '{count} archivos nuevos',
    filesMany: '{count} archivos nuevos',
    importOneTitle: '{object}: {files}',
    importOneBody: 'Desde {origin}.',
    importManyTitle: '{count} objetos añadidos',
    importManyBody: '{objects}. {files} desde {origin}.',
    importNoObjectTitle: '{files} desde {origin}',
    importFailedTitle: 'No se pudo importar desde {origin}',
    clearTitle: 'Despejado de {start} a {end}',
    clearSeeing: 'Seeing {label}.',
    dewLow: 'Mínima de {temp}.',
    dewHeater: 'Enciende tu calefactor anticondensación.',
    dewHeaterOff: '{telescope}: calefactor anticondensación apagado.',
    stalledTitle: '{target}: detenido a las {time}',
    stalledTitleNoTime: '{target}: captura detenida',
    stalledFrames: '{frames} fotogramas esta noche.',
    stalledBody: 'Puede ser por nubes, seguimiento perdido o la app cerrada.',
    storageTitle: '{telescope}: lleno hacia las {time}',
    storageTitleNoTime: '{telescope}: casi lleno',
    storageBody: 'Quedan {free} GB. Después no se guardan más fotogramas.',
    batteryTitle: '{telescope}: batería al {percent} %',
    batteryBody: 'No se está cargando.',
    batteryUntil: 'Dura hasta las {time} aproximadamente.',
    droppingTitle: '{target}: se descarta el {percent} %',
    droppingBody: '{dropped} de {total} fotogramas. Revisa el enfoque, el seguimiento y las nubes.',
    droppingDawnTitle: 'Está amaneciendo. ¿Detener {target}?',
    droppingDawnBody: '{dropped} de {total} fotogramas descartados. El telescopio está bien.',
    cloudsTitle: 'Nubes previstas a las {time}',
    cloudsBody: 'Nubosidad prevista: {percent} %. {telescope} sigue capturando {target}.',
    cloudsBodyNoTarget: 'Nubosidad prevista: {percent} %. {telescope} sigue capturando.',
    goalReachedTitle: '{object}: objetivo de {goal} alcanzado',
    goalReachedTitleFilter: '{object}: objetivo de {goal} en {filter} alcanzado',
    goalReachedTitleMany: '{object}: {count} objetivos alcanzados',
    goalReachedComplete: 'Todos los objetivos de {object} están alcanzados.',
    goalReachedOpen: 'Sus otros objetivos siguen pendientes.',
    goalCloseTitleOne: '¿Terminar {object} esta noche?',
    goalCloseBody: 'Faltan {left} por capturar, con {up} de cielo despejado mientras es visible.',
    goalCloseBodyFilter: 'Faltan {left} en {filter} por capturar, con {up} de cielo despejado mientras es visible.',
    poorTitle: '{object}: mala noche',
    poorBody: 'Se conserva el {kept} % de {frames} fotogramas del {date}; lo habitual es el {usual} %.',
    calNoDark: 'No hay darks adecuados para esta noche',
    calNoFlat: 'No hay flats adecuados para esta noche',
    calNoFlatCal: 'No hay flat darks ni bias para esta noche',
    calShoot: 'Por hacer: {settings}, para {objects}.',
    calShootOn: 'Por hacer: {settings} con la {camera}, para {objects}.',
    watchdogSoftTitle: '{object} está desenfocado',
    watchdogSoftBody: '{count} de las últimas {window} tomas están desenfocadas.',
    watchdogSoftMeasured: '{count} de las últimas {window} tomas están desenfocadas: estrellas de {value}, antes {typical}.',
    watchdogCloudsTitle: 'Nubes sobre {object}',
    watchdogCloudsBody: '{count} de las últimas {window} tomas muestran nubes.',
    watchdogCloudsMeasured: '{count} de las últimas {window} tomas muestran nubes: {value} % menos estrellas.',
    watchdogTrailsTitle: '{object}: estrellas alargadas',
    watchdogTrailsBody: 'En {count} de las últimas {window} tomas. Revisa el guiado y la montura.',
    watchdogSpotsTitle: '{object}: manchas de rocío',
    watchdogSpotsBody: 'En {count} de las últimas {window} tomas. Revisa el calefactor anticondensación.',
    watchdogSoftBack: '{object} vuelve a estar enfocado',
    watchdogCloudsBack: '{object}: cielo despejado de nuevo',
    watchdogTrailsBack: '{object}: estrellas redondas de nuevo',
    watchdogSpotsBack: '{object}: ya no hay manchas de rocío',
    watchdogBackBody: 'Las últimas {window} tomas son buenas.',
    asiairGuidingTitle: '{name}: guiado perdido',
    asiairAutofocusTitle: '{name}: autoenfoque fallido',
    asiairFocusDriftTitle: '{name}: enfoque a la deriva',
    asiairGuidingBack: '{name}: guiado reanudado',
    asiairAutofocusBack: '{name}: el autoenfoque vuelve a funcionar',
    asiairFocusDriftBack: '{name}: enfoque recuperado',
    asiairGuidingStopped: 'Sin guiado desde hace {minutes} min, las tomas siguen.',
    asiairGuidingLosses: 'Estrella guía perdida {count} veces en 10 min.',
    asiairGuidingAdvice: 'Revisa las nubes, la estrella guía y la montura.',
    asiairAutofocusBody: 'Las tomas pueden salir desenfocadas hasta que uno funcione.',
    asiairFocusDriftBody: 'Tamaño de estrella {hfd}, era {first} en el primer autoenfoque. Revisa el rocío y el enfocador.',
    updateBody: 'Tu servidor usa la {current}.',
    testTitle: 'Las alertas funcionan',
    testBodyPhone: 'Este teléfono recibirá las alertas que elijas en Ajustes.',
    testBodyChannel: 'Este canal recibirá las alertas que elijas en Ajustes.',
    decimal: ',',
  },
  nl: {
    issStale: 'Baangegevens {days} dagen oud: de tijden kunnen minuten afwijken.',
    issCompass: 'N,NO,O,ZO,Z,ZW,W,NW',
    issPeakDir: 'in het {dir}',
    importFinishedNoObjects: 'Open de bibliotheek om ze te bekijken.',
    originFolder: 'een lokale map',
    originTelescope: 'de telescoop',
    more: '+{count} meer',
    clearMoon: 'Maan {illum}%, onder de horizon gedurende {down}',
    clearMoonUp: 'Maan {illum}%, de hele tijd boven de horizon',
    clearMoonSets: 'Maan {illum}%, gaat onder om {time}',
    clearMoonRises: 'Maan {illum}%, komt op om {time}',
    clearMoonNone: 'Maan {illum}%, geen hinder',
    clearDewLikely: 'Dauw waarschijnlijk vanaf {time}, laagste {temp}',
    clearDewPossible: 'Dauw mogelijk vanaf {time}, laagste {temp}',
    clearDewNone: 'Geen dauw verwacht, laagste {temp}',
    clearPlan: 'Gepland: {objects}',
    clearPlanNone: 'Niets gepland. Tik om te plannen.',
    dewLikely: 'Dauw waarschijnlijk vanaf {time}',
    dewPossible: 'Dauw mogelijk vanaf {time}',
    goalReachedLine: 'Doel van {goal} {filter} bereikt',
    goalReachedLineNoFilter: 'Doel van {goal} bereikt',
    goalCloseTitleMany: '{count} doelen vannacht binnen bereik',
    goalCloseLine: '{object}: nog {left} {filter}, vannacht {up} helder',
    goalCloseLineNoFilter: '{object}: nog {left}, vannacht {up} helder',
    calTitle: 'Kalibratie ontbreekt voor vannacht',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat-darks of bias voor de flats',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'voor {objects}',
    expTitle: 'Darks of bias opnieuw maken',
    expTitleOne: '{kind} opnieuw maken',
    expBias: 'Bias',
    expSoon: 'verlopen over {days} dagen ({date})',
    expTomorrow: 'verlopen morgen',
    expToday: 'vandaag verlopen',
    expYesterday: 'gisteren verlopen',
    expAgo: '{days} dagen geleden verlopen',
    expFiles: '{n} bestanden',
    watchdogSoftAdvice: 'Controleer de focus.',
    seeing1: 'uitstekend', seeing2: 'goed', seeing3: 'gemiddeld', seeing4: 'slecht', seeing5: 'zeer slecht',
    updateTitle: 'Nebulis {version} is beschikbaar',
    transitMoonTomorrow: 'ISS trekt morgen voor de maan langs',
    transitMoonToday: 'ISS trekt vandaag voor de maan langs',
    transitMoonAt: 'ISS trekt om {time} voor de maan langs',
    transitSunTomorrow: 'ISS trekt morgen voor de zon langs',
    transitSunToday: 'ISS trekt vandaag voor de zon langs',
    transitSunAt: 'ISS trekt om {time} voor de zon langs',
    transitSolar: 'Gebruik een zonnefilter.',
    transitDayBody: '{time} gedurende {duration} s, {where}. De exacte tijd volgt 2 u van tevoren.',
    transitFinalBody: 'Duurt {duration} s, {where}.',
    transitBest: 'het best te zien {distance} {dir} van je',
    transitHere: 'je zit op de juiste plek',
    issTitle: 'ISS zichtbaar om {start}',
    issBody: 'Kijk naar {from}. Hoogste punt om {top}, {alt}° {peak}.',
    filesOne: '{count} nieuw bestand',
    filesFew: '{count} nieuwe bestanden',
    filesMany: '{count} nieuwe bestanden',
    importOneTitle: '{object}: {files}',
    importOneBody: 'Van {origin}.',
    importManyTitle: '{count} objecten toegevoegd',
    importManyBody: '{objects}. {files} van {origin}.',
    importNoObjectTitle: '{files} van {origin}',
    importFailedTitle: 'Importeren van {origin} mislukt',
    clearTitle: 'Helder van {start} tot {end}',
    clearSeeing: 'Seeing {label}.',
    dewLow: 'Laagste temperatuur {temp}.',
    dewHeater: 'Zet je dauwverwarming aan.',
    dewHeaterOff: '{telescope}: dauwverwarming staat uit.',
    stalledTitle: '{target} gestopt om {time}',
    stalledTitleNoTime: '{target}: opname gestopt',
    stalledFrames: '{frames} opnamen vannacht.',
    stalledBody: 'Mogelijk wolken, verloren tracking of een gesloten app.',
    storageTitle: '{telescope} is vol rond {time}',
    storageTitleNoTime: '{telescope} is bijna vol',
    storageBody: 'Nog {free} GB vrij. Daarna worden geen opnamen meer opgeslagen.',
    batteryTitle: '{telescope}: accu op {percent}%',
    batteryBody: 'Laadt niet op.',
    batteryUntil: 'Gaat mee tot ongeveer {time}.',
    droppingTitle: '{target}: {percent}% van de beelden verworpen',
    droppingBody: '{dropped} van {total}. Controleer focus, tracking en wolken.',
    droppingDawnTitle: 'Het wordt licht. {target} stoppen?',
    droppingDawnBody: '{dropped} van {total} beelden verworpen. Er is niets mis met de telescoop.',
    cloudsTitle: 'Wolken verwacht om {time}',
    cloudsBody: '{percent}% bewolking verwacht. {telescope} neemt nog {target} op.',
    cloudsBodyNoTarget: '{percent}% bewolking verwacht. {telescope} is nog aan het opnemen.',
    goalReachedTitle: '{object}: doel van {goal} bereikt',
    goalReachedTitleFilter: '{object}: doel van {goal} {filter} bereikt',
    goalReachedTitleMany: '{object}: {count} doelen bereikt',
    goalReachedComplete: 'Alle doelen voor {object} zijn bereikt.',
    goalReachedOpen: 'De andere doelen staan nog open.',
    goalCloseTitleOne: '{object} vannacht afmaken?',
    goalCloseBody: 'Nog {left} op te nemen, en {up} heldere hemel terwijl het te zien is.',
    goalCloseBodyFilter: 'Nog {left} {filter} op te nemen, en {up} heldere hemel terwijl het te zien is.',
    poorTitle: '{object}: slechte nacht',
    poorBody: '{kept}% van {frames} beelden behouden op {date}, normaal {usual}%.',
    calNoDark: 'Geen passende darks voor vannacht',
    calNoFlat: 'Geen passende flats voor vannacht',
    calNoFlatCal: 'Geen flat-darks of bias voor vannacht',
    calShoot: 'Op te nemen: {settings}, voor {objects}.',
    calShootOn: 'Op te nemen: {settings} met de {camera}, voor {objects}.',
    watchdogSoftTitle: '{object} is onscherp',
    watchdogSoftBody: '{count} van de laatste {window} opnamen zijn onscherp.',
    watchdogSoftMeasured: '{count} van de laatste {window} opnamen zijn onscherp: sterren {value}, eerder {typical}.',
    watchdogCloudsTitle: 'Wolken voor {object}',
    watchdogCloudsBody: '{count} van de laatste {window} opnamen tonen wolken.',
    watchdogCloudsMeasured: '{count} van de laatste {window} opnamen tonen wolken: {value}% minder sterren.',
    watchdogTrailsTitle: '{object}: sterren zijn uitgerekt',
    watchdogTrailsBody: 'Op {count} van de laatste {window} opnamen. Controleer de guiding en de montering.',
    watchdogSpotsTitle: '{object}: dauwvlekken',
    watchdogSpotsBody: 'Op {count} van de laatste {window} opnamen. Controleer de dauwverwarming.',
    watchdogSoftBack: '{object} is weer scherp',
    watchdogCloudsBack: '{object}: hemel weer helder',
    watchdogTrailsBack: '{object}: sterren weer rond',
    watchdogSpotsBack: '{object}: dauwvlekken zijn weg',
    watchdogBackBody: 'De laatste {window} opnamen zijn goed.',
    asiairGuidingTitle: '{name}: guiding verloren',
    asiairAutofocusTitle: '{name}: autofocus mislukt',
    asiairFocusDriftTitle: '{name}: focus verloopt',
    asiairGuidingBack: '{name}: guiding werkt weer',
    asiairAutofocusBack: '{name}: autofocus werkt weer',
    asiairFocusDriftBack: '{name}: focus weer goed',
    asiairGuidingStopped: 'Al {minutes} min geen guiding, opnamen gaan door.',
    asiairGuidingLosses: 'Volgster {count} keer verloren in 10 min.',
    asiairGuidingAdvice: 'Controleer wolken, volgster en montering.',
    asiairAutofocusBody: 'Opnamen kunnen onscherp zijn tot de volgende lukt.',
    asiairFocusDriftBody: 'Stergrootte {hfd}, was {first} bij de eerste autofocus. Controleer dauw en de focuser.',
    updateBody: 'Je server draait {current}.',
    testTitle: 'Meldingen werken',
    testBodyPhone: 'Deze telefoon krijgt de meldingen die je in Instellingen kiest.',
    testBodyChannel: 'Dit kanaal krijgt de meldingen die je in Instellingen kiest.',
    decimal: ',',
  },
  it: {
    issStale: 'Dati orbitali vecchi di {days} giorni: gli orari possono sbagliare di qualche minuto.',
    issCompass: 'N,NE,E,SE,S,SO,O,NO',
    issPeakDir: 'a {dir}',
    importFinishedNoObjects: 'Apri la libreria per vederli.',
    originFolder: 'una cartella locale',
    originTelescope: 'il telescopio',
    more: 'e altri {count}',
    clearMoon: 'Luna al {illum}%, sotto l\'orizzonte per {down}',
    clearMoonUp: 'Luna al {illum}%, sopra l\'orizzonte per tutto il tempo',
    clearMoonSets: 'Luna al {illum}%, tramonta alle {time}',
    clearMoonRises: 'Luna al {illum}%, sorge alle {time}',
    clearMoonNone: 'Luna al {illum}%, nessun disturbo',
    clearDewLikely: 'Rugiada probabile dalle {time}, minima {temp}',
    clearDewPossible: 'Rugiada possibile dalle {time}, minima {temp}',
    clearDewNone: 'Nessuna rugiada prevista, minima {temp}',
    clearPlan: 'In programma: {objects}',
    clearPlanNone: 'Niente in programma. Tocca per pianificare.',
    dewLikely: 'Rugiada probabile dalle {time}',
    dewPossible: 'Rugiada possibile dalle {time}',
    goalReachedLine: 'Obiettivo di {goal} in {filter} raggiunto',
    goalReachedLineNoFilter: 'Obiettivo di {goal} raggiunto',
    goalCloseTitleMany: '{count} obiettivi a portata stanotte',
    goalCloseLine: '{object}: mancano {left} in {filter}, {up} di sereno stanotte',
    goalCloseLineNoFilter: '{object}: mancano {left}, {up} di sereno stanotte',
    calTitle: 'Calibrazione mancante per stanotte',
    calDark: 'Dark',
    calFlat: 'Flat',
    calFlatCal: 'Flat dark o bias per i flat',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'per {objects}',
    expTitle: 'Dark o bias da rifare',
    expTitleOne: '{kind} da rifare',
    expBias: 'Bias',
    expSoon: 'scadono tra {days} giorni ({date})',
    expTomorrow: 'scadono domani',
    expToday: 'scaduti oggi',
    expYesterday: 'scaduti ieri',
    expAgo: 'scaduti da {days} giorni',
    expFiles: '{n} file',
    watchdogSoftAdvice: 'Controlla la messa a fuoco.',
    seeing1: 'eccellente', seeing2: 'buono', seeing3: 'medio', seeing4: 'scarso', seeing5: 'pessimo',
    updateTitle: 'Nebulis {version} è disponibile',
    transitMoonTomorrow: 'La ISS passa davanti alla Luna domani',
    transitMoonToday: 'La ISS passa davanti alla Luna oggi',
    transitMoonAt: 'La ISS passa davanti alla Luna alle {time}',
    transitSunTomorrow: 'La ISS passa davanti al Sole domani',
    transitSunToday: 'La ISS passa davanti al Sole oggi',
    transitSunAt: 'La ISS passa davanti al Sole alle {time}',
    transitSolar: 'Usa un filtro solare.',
    transitDayBody: '{time} per {duration} s, {where}. L\'ora esatta arriva 2 h prima.',
    transitFinalBody: 'Dura {duration} s, {where}.',
    transitBest: 'si vede meglio a {distance} {dir} da te',
    transitHere: 'sei nel posto giusto',
    issTitle: 'ISS visibile alle {start}',
    issBody: 'Guarda verso {from}. Punto più alto alle {top}, {alt}° {peak}.',
    filesOne: '{count} nuovo file',
    filesFew: '{count} nuovi file',
    filesMany: '{count} nuovi file',
    importOneTitle: '{object}: {files}',
    importOneBody: 'Da {origin}.',
    importManyTitle: '{count} oggetti aggiunti',
    importManyBody: '{objects}. {files} da {origin}.',
    importNoObjectTitle: '{files} da {origin}',
    importFailedTitle: 'Importazione da {origin} non riuscita',
    clearTitle: 'Sereno dalle {start} alle {end}',
    clearSeeing: 'Seeing {label}.',
    dewLow: 'Minima {temp}.',
    dewHeater: 'Accendi la fascia anticondensa.',
    dewHeaterOff: '{telescope}: fascia anticondensa spenta.',
    stalledTitle: '{target}: fermo dalle {time}',
    stalledTitleNoTime: '{target}: ripresa ferma',
    stalledFrames: '{frames} frame stanotte.',
    stalledBody: 'Forse nuvole, inseguimento perso o app chiusa.',
    storageTitle: '{telescope}: pieno verso le {time}',
    storageTitleNoTime: '{telescope}: quasi pieno',
    storageBody: 'Restano {free} GB. Poi i frame non vengono più salvati.',
    batteryTitle: '{telescope}: batteria al {percent}%',
    batteryBody: 'Non è in carica.',
    batteryUntil: 'Dura fino alle {time} circa.',
    droppingTitle: '{target}: {percent}% dei frame scartati',
    droppingBody: '{dropped} su {total}. Controlla messa a fuoco, inseguimento e nuvole.',
    droppingDawnTitle: 'Sta albeggiando. Fermare {target}?',
    droppingDawnBody: '{dropped} frame su {total} scartati. Il telescopio non ha problemi.',
    cloudsTitle: 'Nuvole previste alle {time}',
    cloudsBody: 'Copertura prevista: {percent}%. {telescope} sta ancora riprendendo {target}.',
    cloudsBodyNoTarget: 'Copertura prevista: {percent}%. {telescope} sta ancora riprendendo.',
    goalReachedTitle: '{object}: obiettivo di {goal} raggiunto',
    goalReachedTitleFilter: '{object}: obiettivo di {goal} in {filter} raggiunto',
    goalReachedTitleMany: '{object}: {count} obiettivi raggiunti',
    goalReachedComplete: 'Tutti gli obiettivi di {object} sono raggiunti.',
    goalReachedOpen: 'Gli altri obiettivi sono ancora aperti.',
    goalCloseTitleOne: 'Finire {object} stanotte?',
    goalCloseBody: 'Mancano {left} da riprendere, con {up} di sereno mentre è visibile.',
    goalCloseBodyFilter: 'Mancano {left} in {filter} da riprendere, con {up} di sereno mentre è visibile.',
    poorTitle: '{object}: notte scarsa',
    poorBody: 'Tenuto il {kept}% di {frames} frame il {date}, di solito il {usual}%.',
    calNoDark: 'Nessun dark adatto per stanotte',
    calNoFlat: 'Nessun flat adatto per stanotte',
    calNoFlatCal: 'Nessun flat dark o bias per stanotte',
    calShoot: 'Da riprendere: {settings}, per {objects}.',
    calShootOn: 'Da riprendere: {settings} con la {camera}, per {objects}.',
    watchdogSoftTitle: '{object} è fuori fuoco',
    watchdogSoftBody: '{count} degli ultimi {window} frame sono sfocati.',
    watchdogSoftMeasured: '{count} degli ultimi {window} frame sono sfocati: stelle di {value}, prima {typical}.',
    watchdogCloudsTitle: 'Nuvole su {object}',
    watchdogCloudsBody: '{count} degli ultimi {window} frame mostrano nuvole.',
    watchdogCloudsMeasured: '{count} degli ultimi {window} frame mostrano nuvole: {value}% di stelle in meno.',
    watchdogTrailsTitle: '{object}: stelle allungate',
    watchdogTrailsBody: 'In {count} degli ultimi {window} frame. Controlla la guida e la montatura.',
    watchdogSpotsTitle: '{object}: macchie di rugiada',
    watchdogSpotsBody: 'In {count} degli ultimi {window} frame. Controlla la fascia anticondensa.',
    watchdogSoftBack: '{object} è di nuovo a fuoco',
    watchdogCloudsBack: '{object}: cielo di nuovo sereno',
    watchdogTrailsBack: '{object}: stelle di nuovo rotonde',
    watchdogSpotsBack: '{object}: macchie di rugiada sparite',
    watchdogBackBody: 'Gli ultimi {window} frame sono buoni.',
    asiairGuidingTitle: '{name}: guida persa',
    asiairAutofocusTitle: '{name}: autofocus fallito',
    asiairFocusDriftTitle: '{name}: il fuoco si sposta',
    asiairGuidingBack: '{name}: guida ripresa',
    asiairAutofocusBack: '{name}: autofocus di nuovo riuscito',
    asiairFocusDriftBack: '{name}: fuoco di nuovo buono',
    asiairGuidingStopped: 'Nessuna guida da {minutes} min, le pose continuano.',
    asiairGuidingLosses: 'Stella guida persa {count} volte in 10 min.',
    asiairGuidingAdvice: 'Controlla nuvole, stella guida e montatura.',
    asiairAutofocusBody: 'I frame possono essere sfocati finché uno non riesce.',
    asiairFocusDriftBody: 'Dimensione stelle {hfd}, era {first} al primo autofocus. Controlla rugiada e focheggiatore.',
    updateBody: 'Il tuo server usa la {current}.',
    testTitle: 'Gli avvisi funzionano',
    testBodyPhone: 'Questo telefono riceverà gli avvisi scelti nelle Impostazioni.',
    testBodyChannel: 'Questo canale riceverà gli avvisi scelti nelle Impostazioni.',
    decimal: ',',
  },
  pl: {
    issStale: 'Dane orbity sprzed {days} dni: czasy mogą się różnić o kilka minut.',
    issCompass: 'N,NE,E,SE,S,SW,W,NW',
    issPeakDir: 'na kierunku {dir}',
    importFinishedNoObjects: 'Otwórz bibliotekę, aby je zobaczyć.',
    originFolder: 'folder lokalny',
    originTelescope: 'teleskop',
    more: '+{count} więcej',
    clearMoon: 'Księżyc {illum}%, pod horyzontem przez {down}',
    clearMoonUp: 'Księżyc {illum}%, nad horyzontem przez cały czas',
    clearMoonSets: 'Księżyc {illum}%, zachodzi o {time}',
    clearMoonRises: 'Księżyc {illum}%, wschodzi o {time}',
    clearMoonNone: 'Księżyc {illum}%, nie przeszkadza',
    clearDewLikely: 'Rosa prawdopodobna od {time}, minimum {temp}',
    clearDewPossible: 'Rosa możliwa od {time}, minimum {temp}',
    clearDewNone: 'Bez rosy, minimum {temp}',
    clearPlan: 'Zaplanowane: {objects}',
    clearPlanNone: 'Nic nie zaplanowano. Dotknij, aby zaplanować.',
    dewLikely: 'Rosa prawdopodobna od {time}',
    dewPossible: 'Rosa możliwa od {time}',
    goalReachedLine: 'Osiągnięto {goal} {filter}',
    goalReachedLineNoFilter: 'Osiągnięto {goal}',
    goalCloseTitleMany: 'Cele w zasięgu tej nocy: {count}',
    goalCloseLine: '{object}: brakuje {left} {filter}, {up} pogodnie tej nocy',
    goalCloseLineNoFilter: '{object}: brakuje {left}, {up} pogodnie tej nocy',
    calTitle: 'Brak kalibracji na tę noc',
    calDark: 'Darki',
    calFlat: 'Flaty',
    calFlatCal: 'Flat darki lub bias do flatów',
    calGain: 'gain {v}',
    calOffset: 'offset {v}',
    calFor: 'dla: {objects}',
    expTitle: 'Darki lub biasy do ponownego wykonania',
    expTitleOne: '{kind} do ponownego wykonania',
    expBias: 'Biasy',
    expSoon: 'wygasają za {days} dni ({date})',
    expTomorrow: 'wygasają jutro',
    expToday: 'wygasły dzisiaj',
    expYesterday: 'wygasły wczoraj',
    expAgo: 'wygasły {days} dni temu',
    expFiles: 'plików: {n}',
    watchdogSoftAdvice: 'Sprawdź ostrość.',
    seeing1: 'doskonały', seeing2: 'dobry', seeing3: 'przeciętny', seeing4: 'słaby', seeing5: 'zły',
    updateTitle: 'Dostępny jest Nebulis {version}',
    transitMoonTomorrow: 'ISS jutro na tle Księżyca',
    transitMoonToday: 'ISS dzisiaj na tle Księżyca',
    transitMoonAt: 'ISS o {time} na tle Księżyca',
    transitSunTomorrow: 'ISS jutro na tle Słońca',
    transitSunToday: 'ISS dzisiaj na tle Słońca',
    transitSunAt: 'ISS o {time} na tle Słońca',
    transitSolar: 'Użyj filtra słonecznego.',
    transitDayBody: '{time} przez {duration} s, {where}. Dokładny czas podamy 2 h wcześniej.',
    transitFinalBody: 'Trwa {duration} s, {where}.',
    transitBest: 'najlepiej widać {distance} na {dir} od ciebie',
    transitHere: 'jesteś we właściwym miejscu',
    issTitle: 'ISS widoczna o {start}',
    issBody: 'Patrz na {from}. Najwyżej o {top}, {alt}° {peak}.',
    filesOne: '{count} nowy plik',
    filesFew: '{count} nowe pliki',
    filesMany: '{count} nowych plików',
    importOneTitle: '{object}: {files}',
    importOneBody: 'Źródło: {origin}.',
    importManyTitle: 'Dodane obiekty: {count}',
    importManyBody: '{objects}. {files}, źródło: {origin}.',
    importNoObjectTitle: '{files}, źródło: {origin}',
    importFailedTitle: 'Import nieudany: {origin}',
    clearTitle: 'Pogodnie od {start} do {end}',
    clearSeeing: 'Seeing {label}.',
    dewLow: 'Minimum {temp}.',
    dewHeater: 'Włącz grzałkę.',
    dewHeaterOff: '{telescope}: grzałka jest wyłączona.',
    stalledTitle: '{target}: przerwano o {time}',
    stalledTitleNoTime: '{target}: przerwano zdjęcia',
    stalledFrames: 'Klatki tej nocy: {frames}.',
    stalledBody: 'Możliwe chmury, utrata śledzenia albo zamknięta aplikacja.',
    storageTitle: '{telescope}: pełny około {time}',
    storageTitleNoTime: '{telescope}: prawie pełny',
    storageBody: 'Zostało {free} GB. Potem klatki nie będą zapisywane.',
    batteryTitle: '{telescope}: bateria {percent}%',
    batteryBody: 'Nie ładuje się.',
    batteryUntil: 'Wystarczy do około {time}.',
    droppingTitle: '{target}: odrzucane {percent}% klatek',
    droppingBody: '{dropped} z {total}. Sprawdź ostrość, śledzenie i chmury.',
    droppingDawnTitle: 'Robi się jasno. Zatrzymać {target}?',
    droppingDawnBody: 'Odrzucono {dropped} z {total} klatek. Z teleskopem wszystko w porządku.',
    cloudsTitle: 'Chmury spodziewane o {time}',
    cloudsBody: 'Prognozowane zachmurzenie: {percent}%. {telescope} nadal fotografuje {target}.',
    cloudsBodyNoTarget: 'Prognozowane zachmurzenie: {percent}%. {telescope} nadal fotografuje.',
    goalReachedTitle: '{object}: cel {goal} osiągnięty',
    goalReachedTitleFilter: '{object}: cel {goal} {filter} osiągnięty',
    goalReachedTitleMany: '{object}: osiągnięte cele: {count}',
    goalReachedComplete: '{object}: wszystkie cele osiągnięte.',
    goalReachedOpen: 'Pozostałe cele są jeszcze otwarte.',
    goalCloseTitleOne: 'Dokończyć {object} tej nocy?',
    goalCloseBody: 'Zostało {left} do zebrania, a {up} pogodnego nieba, gdy jest widoczny.',
    goalCloseBodyFilter: 'Zostało {left} {filter} do zebrania, a {up} pogodnego nieba, gdy jest widoczny.',
    poorTitle: '{object}: słaba noc',
    poorBody: 'Zachowano {kept}% z {frames} klatek ({date}), zwykle {usual}%.',
    calNoDark: 'Brak pasujących darków na tę noc',
    calNoFlat: 'Brak pasujących flatów na tę noc',
    calNoFlatCal: 'Brak flat darków lub biasu na tę noc',
    calShoot: 'Do zrobienia: {settings}, dla: {objects}.',
    calShootOn: 'Do zrobienia: {settings}, kamera {camera}, dla: {objects}.',
    watchdogSoftTitle: '{object}: obraz nieostry',
    watchdogSoftBody: '{count} z ostatnich {window} klatek jest nieostrych.',
    watchdogSoftMeasured: '{count} z ostatnich {window} klatek jest nieostrych: gwiazdy {value}, wcześniej {typical}.',
    watchdogCloudsTitle: '{object}: chmury',
    watchdogCloudsBody: 'Chmury na {count} z ostatnich {window} klatek.',
    watchdogCloudsMeasured: 'Chmury na {count} z ostatnich {window} klatek: {value}% mniej gwiazd.',
    watchdogTrailsTitle: '{object}: gwiazdy rozciągnięte',
    watchdogTrailsBody: 'Na {count} z ostatnich {window} klatek. Sprawdź guiding i montaż.',
    watchdogSpotsTitle: '{object}: plamy rosy',
    watchdogSpotsBody: 'Na {count} z ostatnich {window} klatek. Sprawdź grzałkę.',
    watchdogSoftBack: '{object}: obraz znów ostry',
    watchdogCloudsBack: '{object}: niebo znów pogodne',
    watchdogTrailsBack: '{object}: gwiazdy znów okrągłe',
    watchdogSpotsBack: '{object}: plamy rosy zniknęły',
    watchdogBackBody: 'Ostatnie klatki są dobre ({window}).',
    asiairGuidingTitle: '{name}: utrata guidingu',
    asiairAutofocusTitle: '{name}: autofokus nieudany',
    asiairFocusDriftTitle: '{name}: ostrość się zmienia',
    asiairGuidingBack: '{name}: guiding znów działa',
    asiairAutofocusBack: '{name}: autofokus znów działa',
    asiairFocusDriftBack: '{name}: ostrość znów dobra',
    asiairGuidingStopped: 'Brak guidingu od {minutes} min, zdjęcia trwają.',
    asiairGuidingLosses: 'Gwiazda prowadząca utracona {count} razy w 10 min.',
    asiairGuidingAdvice: 'Sprawdź chmury, gwiazdę prowadzącą i montaż.',
    asiairAutofocusBody: 'Klatki mogą być nieostre, dopóki następny się nie uda.',
    asiairFocusDriftBody: 'Rozmiar gwiazd {hfd}, przy pierwszym autofokusie {first}. Sprawdź rosę i focuser.',
    updateBody: 'Twój serwer działa na {current}.',
    testTitle: 'Alerty działają',
    testBodyPhone: 'Ten telefon otrzyma alerty wybrane w Ustawieniach.',
    testBodyChannel: 'Ten kanał otrzyma alerty wybrane w Ustawieniach.',
    decimal: ',',
  },
  pt: {
    issStale: 'Dados de órbita de {days} dias atrás: os horários podem variar alguns minutos.',
    issCompass: 'N,NE,L,SE,S,SO,O,NO',
    issPeakDir: 'a {dir}',
    importFinishedNoObjects: 'Abra a biblioteca para vê-los.',
    originFolder: 'uma pasta local',
    originTelescope: 'o telescópio',
    more: '+{count} a mais',
    clearMoon: 'Lua {illum}%, abaixo do horizonte por {down}',
    clearMoonUp: 'Lua {illum}%, acima do horizonte o tempo todo',
    clearMoonSets: 'Lua {illum}%, se põe às {time}',
    clearMoonRises: 'Lua {illum}%, nasce às {time}',
    clearMoonNone: 'Lua {illum}%, sem interferência',
    clearDewLikely: 'Orvalho provável a partir das {time}, mínima {temp}',
    clearDewPossible: 'Orvalho possível a partir das {time}, mínima {temp}',
    clearDewNone: 'Sem orvalho previsto, mínima {temp}',
    clearPlan: 'Planejado: {objects}',
    clearPlanNone: 'Nada planejado. Toque para planejar.',
    dewLikely: 'Orvalho provável a partir das {time}',
    dewPossible: 'Orvalho possível a partir das {time}',
    goalReachedLine: '{goal} {filter} atingido',
    goalReachedLineNoFilter: '{goal} atingido',
    goalCloseTitleMany: '{count} metas ao alcance esta noite',
    goalCloseLine: '{object}: faltam {left} {filter}, {up} de céu limpo esta noite',
    goalCloseLineNoFilter: '{object}: faltam {left}, {up} de céu limpo esta noite',
    calTitle: 'Calibração faltando para esta noite',
    calDark: 'Darks',
    calFlat: 'Flats',
    calFlatCal: 'Flat darks ou bias para os flats',
    calGain: 'ganho {v}',
    calOffset: 'offset {v}',
    calFor: 'para {objects}',
    expTitle: 'Darks ou bias para refazer',
    expTitleOne: '{kind} para refazer',
    expBias: 'Bias',
    expSoon: 'expiram em {days} dias ({date})',
    expTomorrow: 'expiram amanhã',
    expToday: 'expiraram hoje',
    expYesterday: 'expiraram ontem',
    expAgo: 'expiraram há {days} dias',
    expFiles: '{n} arquivos',
    watchdogSoftAdvice: 'Verifique o foco.',
    seeing1: 'excelente', seeing2: 'bom', seeing3: 'médio', seeing4: 'fraco', seeing5: 'ruim',
    updateTitle: 'Nebulis {version} está disponível',
    transitMoonTomorrow: 'ISS cruza a Lua amanhã',
    transitMoonToday: 'ISS cruza a Lua hoje',
    transitMoonAt: 'ISS cruza a Lua às {time}',
    transitSunTomorrow: 'ISS cruza o Sol amanhã',
    transitSunToday: 'ISS cruza o Sol hoje',
    transitSunAt: 'ISS cruza o Sol às {time}',
    transitSolar: 'Use um filtro solar.',
    transitDayBody: '{time} por {duration} s, {where}. O horário exato chega 2 h antes.',
    transitFinalBody: 'Dura {duration} s, {where}.',
    transitBest: 'melhor visto a {distance} a {dir} de você',
    transitHere: 'você está no lugar certo',
    issTitle: 'ISS visível às {start}',
    issBody: 'Olhe para {from}. Ponto mais alto às {top}, {alt}° {peak}.',
    filesOne: '{count} arquivo novo',
    filesFew: '{count} arquivos novos',
    filesMany: '{count} arquivos novos',
    importOneTitle: '{object}: {files}',
    importOneBody: 'De {origin}.',
    importManyTitle: '{count} objetos adicionados',
    importManyBody: '{objects}. {files} de {origin}.',
    importNoObjectTitle: '{files} de {origin}',
    importFailedTitle: 'Não foi possível importar de {origin}',
    clearTitle: 'Céu limpo das {start} às {end}',
    clearSeeing: 'Seeing {label}.',
    dewLow: 'Mínima de {temp}.',
    dewHeater: 'Ligue o aquecedor anti-orvalho.',
    dewHeaterOff: '{telescope}: aquecedor anti-orvalho desligado.',
    stalledTitle: '{target}: parou às {time}',
    stalledTitleNoTime: '{target}: captura parada',
    stalledFrames: '{frames} quadros esta noite.',
    stalledBody: 'Podem ser nuvens, perda de rastreamento ou o app fechado.',
    storageTitle: '{telescope}: cheio por volta das {time}',
    storageTitleNoTime: '{telescope}: quase cheio',
    storageBody: 'Restam {free} GB. Depois disso, os quadros não são salvos.',
    batteryTitle: '{telescope}: bateria em {percent}%',
    batteryBody: 'Não está carregando.',
    batteryUntil: 'Dura até cerca de {time}.',
    droppingTitle: '{target}: {percent}% dos quadros descartados',
    droppingBody: '{dropped} de {total}. Verifique o foco, o rastreamento e as nuvens.',
    droppingDawnTitle: 'Está amanhecendo. Parar {target}?',
    droppingDawnBody: '{dropped} de {total} quadros descartados. Não há nada errado com o telescópio.',
    cloudsTitle: 'Nuvens previstas às {time}',
    cloudsBody: 'Cobertura prevista: {percent}%. {telescope} ainda está capturando {target}.',
    cloudsBodyNoTarget: 'Cobertura prevista: {percent}%. {telescope} ainda está capturando.',
    goalReachedTitle: '{object}: meta de {goal} alcançada',
    goalReachedTitleFilter: '{object}: meta de {goal} {filter} alcançada',
    goalReachedTitleMany: '{object}: {count} metas alcançadas',
    goalReachedComplete: 'Todas as metas de {object} foram alcançadas.',
    goalReachedOpen: 'As outras metas ainda estão abertas.',
    goalCloseTitleOne: 'Terminar {object} esta noite?',
    goalCloseBody: 'Faltam {left} para capturar, com {up} de céu limpo enquanto está visível.',
    goalCloseBodyFilter: 'Faltam {left} em {filter} para capturar, com {up} de céu limpo enquanto está visível.',
    poorTitle: '{object}: noite ruim',
    poorBody: '{kept}% de {frames} quadros mantidos em {date}, normalmente {usual}%.',
    calNoDark: 'Sem darks compatíveis para esta noite',
    calNoFlat: 'Sem flats compatíveis para esta noite',
    calNoFlatCal: 'Sem flat darks ou bias para esta noite',
    calShoot: 'A fazer: {settings}, para {objects}.',
    calShootOn: 'A fazer: {settings} com a {camera}, para {objects}.',
    watchdogSoftTitle: '{object} está fora de foco',
    watchdogSoftBody: '{count} dos últimos {window} quadros estão desfocados.',
    watchdogSoftMeasured: '{count} dos últimos {window} quadros estão desfocados: estrelas de {value}, antes {typical}.',
    watchdogCloudsTitle: 'Nuvens sobre {object}',
    watchdogCloudsBody: '{count} dos últimos {window} quadros mostram nuvens.',
    watchdogCloudsMeasured: '{count} dos últimos {window} quadros mostram nuvens: {value}% menos estrelas.',
    watchdogTrailsTitle: '{object}: estrelas alongadas',
    watchdogTrailsBody: 'Em {count} dos últimos {window} quadros. Verifique a guiagem e a montagem.',
    watchdogSpotsTitle: '{object}: manchas de orvalho',
    watchdogSpotsBody: 'Em {count} dos últimos {window} quadros. Verifique o aquecedor anti-orvalho.',
    watchdogSoftBack: '{object} está em foco de novo',
    watchdogCloudsBack: '{object}: céu limpo de novo',
    watchdogTrailsBack: '{object}: estrelas redondas de novo',
    watchdogSpotsBack: '{object}: manchas de orvalho sumiram',
    watchdogBackBody: 'Os últimos {window} quadros estão bons.',
    asiairGuidingTitle: '{name}: guiagem perdida',
    asiairAutofocusTitle: '{name}: autofoco falhou',
    asiairFocusDriftTitle: '{name}: o foco está variando',
    asiairGuidingBack: '{name}: guiagem retomada',
    asiairAutofocusBack: '{name}: autofoco funciona de novo',
    asiairFocusDriftBack: '{name}: foco recuperado',
    asiairGuidingStopped: 'Sem guiagem há {minutes} min, as capturas continuam.',
    asiairGuidingLosses: 'Estrela-guia perdida {count} vezes em 10 min.',
    asiairGuidingAdvice: 'Verifique as nuvens, a estrela-guia e a montagem.',
    asiairAutofocusBody: 'Os quadros podem ficar desfocados até o próximo funcionar.',
    asiairFocusDriftBody: 'Tamanho das estrelas {hfd}, era {first} no primeiro autofoco. Verifique orvalho e o focalizador.',
    updateBody: 'Seu servidor usa a {current}.',
    testTitle: 'Os alertas funcionam',
    testBodyPhone: 'Este telefone receberá os alertas escolhidos em Configurações.',
    testBodyChannel: 'Este canal receberá os alertas escolhidos em Configurações.',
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

/**
 * Local time of an instant, the same for every language: "22:30", or "10:30 PM" for a phone set to 12 hours.
 * `seconds` rounds to the second and shows it.
 */
type Clock = (iso: string, timeZone: string, seconds?: boolean) => string;

function clockOf(clock24: boolean): Clock {
  return (iso, timeZone, seconds = false) => {
    const at = new Date(seconds ? Math.round(Date.parse(iso) / 1000) * 1000 : Date.parse(iso));
    const shape: Intl.DateTimeFormatOptions = {
      hour: clock24 ? '2-digit' : 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' as const } : {}),
      hourCycle: clock24 ? 'h23' : 'h12',
    };
    try {
      // Intl puts a narrow no-break space before AM and PM; a plain one reads the same everywhere the text goes.
      return new Intl.DateTimeFormat(clock24 ? 'en-GB' : 'en-US', { timeZone, ...shape }).format(at).replace(/[\u00a0\u202f]/g, ' ');
    } catch {
      return at.toISOString().slice(11, seconds ? 19 : 16);
    }
  };
}

const MAX_LISTED_OBJECTS = 5;

function importOrigin(d: ImportAlertData, s: Strings): string {
  if (d.source === 'folder') return s.originFolder;
  return d.telescopeName ?? s.originTelescope;
}

/** "1 new file" / "480 new files". Polish has three forms; the other languages use the first two. */
function fileCount(count: number, lang: AlertLanguage): string {
  const s = STRINGS[lang];
  const rule = new Intl.PluralRules(lang).select(count);
  return fill(rule === 'one' && count === 1 ? s.filesOne : rule === 'few' ? s.filesFew : s.filesMany, { count });
}

/** The error text usually opens with the device name ("S50: The S50 refused..."), which the title now carries. */
function withoutOrigin(error: string, origin: string): string {
  const prefix = `${origin}:`;
  return error.startsWith(prefix) ? error.slice(prefix.length).trimStart() : error;
}

function objectList(d: ImportAlertData, s: Strings): string {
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

/** One goal: what is left and the clear sky for it. Several: a line each, the first few only, so a long list does not fill the lock screen. */
function goalCloseBody(d: GoalCloseAlertData, lang: AlertLanguage): string {
  const s = STRINGS[lang];
  const varsOf = (g: GoalCloseAlertData['goals'][number]) =>
    ({ object: g.objectName, left: hoursLeft(g.leftSec, lang), up: formatHours(g.clearHours, lang), filter: g.filter ?? '' });
  const [only] = d.goals;
  if (only && d.goals.length === 1) return fill(only.filter === null ? s.goalCloseBody : s.goalCloseBodyFilter, varsOf(only));
  const lines = d.goals.slice(0, MAX_LISTED_OBJECTS).map(g => fill(g.filter === null ? s.goalCloseLineNoFilter : s.goalCloseLine, varsOf(g)));
  const rest = d.goals.length - MAX_LISTED_OBJECTS;
  if (rest > 0) lines.push(fill(s.more, { count: rest }));
  return lines.join('\n');
}

/** A Moon this thin does not matter to imaging, so it is not worth a timing. */
const THIN_MOON_PERCENT = 10;
const MAX_PLANNED_OBJECTS = 3;

/** What the alert may add to the three basic lines, and how to show a temperature. */
export interface AlertFormatOptions {
  details?: Partial<AlertDetails>;
  temperatureUnit?: 'celsius' | 'fahrenheit';
  distanceUnit?: 'mi' | 'km';
  /** Name the site under an alert about the sky: only worth a line with more than one site. */
  showSite?: boolean;
  /** The message goes to a phone, not to a channel. */
  phone?: boolean;
  /** False writes times with AM and PM. */
  clock24?: boolean;
}

/** "17.5 mi" or "28.2 km": the same text in every language. */
export function formatDistance(km: number, unit: 'mi' | 'km'): string {
  return `${(unit === 'mi' ? km / 1.609344 : km).toFixed(1)} ${unit}`;
}

export function formatTemperature(celsius: number, unit: 'celsius' | 'fahrenheit'): string {
  return unit === 'fahrenheit' ? `${Math.round((celsius * 9) / 5 + 32)}°F` : `${Math.round(celsius)}°C`;
}

/** When the Moon matters: its phase and when it leaves or arrives, which is what a night's planning turns on. */
function moonLine(d: ClearNightAlertData, lang: AlertLanguage, clock: Clock): string {
  const s = STRINGS[lang];
  if (d.moonIllumination <= THIN_MOON_PERCENT) return fill(s.clearMoonNone, { illum: d.moonIllumination });
  const crossings = [{ kind: 'sets', at: d.moonSet }, { kind: 'rises', at: d.moonRise }]
    .filter((c): c is { kind: string; at: string } => c.at !== null)
    .sort((a, b) => a.at.localeCompare(b.at));
  const first = crossings[0];
  if (first) {
    return fill(first.kind === 'sets' ? s.clearMoonSets : s.clearMoonRises, { illum: d.moonIllumination, time: clock(first.at, d.timeZone) });
  }
  return d.moonDownHours > 0
    ? fill(s.clearMoon, { illum: d.moonIllumination, down: formatHours(d.moonDownHours, lang) })
    : fill(s.clearMoonUp, { illum: d.moonIllumination });
}

function dewLine(d: ClearNightAlertData, lang: AlertLanguage, unit: 'celsius' | 'fahrenheit', clock: Clock): string | null {
  const dew = d.dew;
  if (!dew || dew.lowTempC === null) return null;
  const s = STRINGS[lang];
  const temp = formatTemperature(dew.lowTempC, unit);
  if (dew.level === 'none' || !dew.from) return fill(s.clearDewNone, { temp });
  return fill(dew.level === 'likely' ? s.clearDewLikely : s.clearDewPossible, { time: clock(dew.from, d.timeZone), temp });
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
 * The lines under a clear night's hours, most important first so that anything cut off is the least important: (when chosen) what is planned
 * and the dew, then the Moon and the seeing.
 */
function clearNightLines(d: ClearNightAlertData, lang: AlertLanguage, options: AlertFormatOptions, clock: Clock): string[] {
  const s = STRINGS[lang];
  const sky = [`${moonLine(d, lang, clock)}.`];
  if (d.seeing !== null) {
    const label = s[`seeing${Math.min(5, Math.max(1, Math.round(d.seeing)))}` as AlertStringKey];
    sky.push(fill(s.clearSeeing, { label, Label: label.charAt(0).toUpperCase() + label.slice(1) }));
  }
  return [
    options.details?.plan ? planLine(d, lang) : null,
    options.details?.dew ? dewLine(d, lang, options.temperatureUnit ?? 'celsius', clock) : null,
    sky.join(' '),
  ].filter((l): l is string => l !== null);
}

/** `measured` is used when the frames gave a number worth showing. */
const WATCHDOG_KEYS = {
  soft: { title: 'watchdogSoftTitle', body: 'watchdogSoftBody', measured: 'watchdogSoftMeasured', back: 'watchdogSoftBack', tag: 'eyeglasses' },
  clouds: { title: 'watchdogCloudsTitle', body: 'watchdogCloudsBody', measured: 'watchdogCloudsMeasured', back: 'watchdogCloudsBack', tag: 'cloud' },
  trails: { title: 'watchdogTrailsTitle', body: 'watchdogTrailsBody', measured: null, back: 'watchdogTrailsBack', tag: 'shooting_star' },
  spots: { title: 'watchdogSpotsTitle', body: 'watchdogSpotsBody', measured: null, back: 'watchdogSpotsBack', tag: 'droplet' },
} as const;

/** A star size with its unit (3.4″, 3.4 px), or a rounded share. */
function watchdogValue(value: number, unit: WatchdogAlertData['unit']): string {
  switch (unit) {
    case 'arcsec': return `${value.toFixed(1)}″`;
    case 'px': return `${value.toFixed(1)} px`;
    default: return String(Math.round(value));
  }
}

function watchdogMessage(d: WatchdogAlertData, s: Strings): AlertMessage {
  const keys = WATCHDOG_KEYS[d.problem];
  if (d.kind === 'recovered') {
    return message(fill(s[keys.back], { object: d.objectName }), [fill(s.watchdogBackBody, { window: d.window })], ['white_check_mark']);
  }
  const vars: Vars = { count: d.count, window: d.window };
  // A star size means nothing without the night's usual one beside it.
  const measured = keys.measured !== null && d.value !== null && (d.problem !== 'soft' || d.typical !== null);
  if (d.value !== null) vars.value = watchdogValue(d.value, d.unit);
  if (d.typical !== null) vars.typical = watchdogValue(d.typical, d.unit);
  const what = fill(s[measured && keys.measured ? keys.measured : keys.body], vars);
  return message(fill(s[keys.title], { object: d.objectName }), [d.problem === 'soft' ? `${what} ${s.watchdogSoftAdvice}` : what], [keys.tag]);
}

const ASIAIR_TROUBLE_KEYS = {
  guiding: { title: 'asiairGuidingTitle', back: 'asiairGuidingBack', tag: 'dart' },
  autofocus: { title: 'asiairAutofocusTitle', back: 'asiairAutofocusBack', tag: 'eyeglasses' },
  focusDrift: { title: 'asiairFocusDriftTitle', back: 'asiairFocusDriftBack', tag: 'eyeglasses' },
} as const;

function asiairTroubleMessage(d: AsiairTroubleAlertData, s: Strings): AlertMessage {
  const keys = ASIAIR_TROUBLE_KEYS[d.trouble];
  const name = d.target ?? d.telescopeName;
  if (d.kind === 'recovered') return message(fill(s[keys.back], { name }), [d.telescopeName], ['white_check_mark']);
  const hfd = (v: number | null) => (v === null ? '?' : v.toFixed(2));
  const parts: string[] = [];
  if (d.trouble === 'guiding') {
    if (d.minutes !== null) parts.push(fill(s.asiairGuidingStopped, { minutes: d.minutes }));
    if (d.losses !== null) parts.push(fill(s.asiairGuidingLosses, { count: d.losses }));
    parts.push(s.asiairGuidingAdvice);
  } else if (d.trouble === 'autofocus') {
    parts.push(s.asiairAutofocusBody);
  } else {
    parts.push(fill(s.asiairFocusDriftBody, { hfd: hfd(d.hfd), first: hfd(d.firstHfd) }));
  }
  return message(fill(s[keys.title], { name }), [parts.join(' ')], [keys.tag]);
}

/** One of eight compass points for an azimuth, from a comma list in the message language (N first, clockwise). */
export function compassPoint(azimuth: number, points: string): string {
  const names = points.split(',');
  return names[Math.round((((azimuth % 360) + 360) % 360) / 45) % 8] ?? '';
}

/** The time some minutes from an instant, or null without a time zone to say it in. */
function clockFrom(iso: string, minutes: number, timeZone: string | undefined, clock: Clock): string | null {
  return timeZone ? clock(new Date(Date.parse(iso) + minutes * 60_000).toISOString(), timeZone) : null;
}

/** A message from its title and lines. */
function message(title: string, lines: string[], tags: string[], extra: Pick<Partial<AlertMessage>, 'url' | 'deepLink'> = {}): AlertMessage {
  return { title, body: lines.join('\n'), tags, url: null, ...extra };
}

function transitMessage(d: IssTransitAlertData, occurredAt: string, s: Strings, unit: 'mi' | 'km', clock: Clock): AlertMessage {
  const moon = d.body === 'moon';
  const where = d.siteInBand
    ? s.transitHere
    : fill(s.transitBest, { distance: formatDistance(d.distanceKm, unit), dir: compassPoint(d.bearingDeg, s.issCompass) });
  const duration = d.durationSec.toFixed(1);
  let title: string;
  let what: string;
  if (d.stage === 'final') {
    title = fill(moon ? s.transitMoonAt : s.transitSunAt, { time: clock(d.time, d.timeZone, true) });
    what = fill(s.transitFinalBody, { duration, where });
  } else {
    const today = localDateKey(new Date(occurredAt), d.timeZone) === localDateKey(new Date(d.time), d.timeZone);
    title = today ? (moon ? s.transitMoonToday : s.transitSunToday) : (moon ? s.transitMoonTomorrow : s.transitSunTomorrow);
    what = fill(s.transitDayBody, { time: clock(d.time, d.timeZone), duration, where });
  }
  return message(title, [moon ? what : `${s.transitSolar} ${what}`], ['satellite']);
}

function goalReachedMessage(d: GoalReachedAlertData, lang: AlertLanguage): AlertMessage {
  const s = STRINGS[lang];
  const varsOf = (f: GoalReachedAlertData['filters'][number]) => ({ goal: formatHours(f.goalSec / 3600, lang), filter: f.filter ?? '' });
  const after = d.complete ? fill(s.goalReachedComplete, { object: d.objectName }) : s.goalReachedOpen;
  const [only] = d.filters;
  if (only && d.filters.length === 1) {
    const title = fill(only.filter === null ? s.goalReachedTitle : s.goalReachedTitleFilter, { object: d.objectName, ...varsOf(only) });
    return message(title, [after], ['trophy']);
  }
  const lines = d.filters.map(f => fill(f.filter === null ? s.goalReachedLineNoFilter : s.goalReachedLine, varsOf(f)));
  return message(fill(s.goalReachedTitleMany, { object: d.objectName, count: d.filters.length }), [...lines, after], ['trophy']);
}

function importFinishedMessage(d: ImportAlertData, lang: AlertLanguage): AlertMessage {
  const s = STRINGS[lang];
  const files = fileCount(d.newFiles, lang);
  const origin = importOrigin(d, s);
  const tags = ['inbox_tray'];
  const [only] = d.objects;
  if (!only) return message(fill(s.importNoObjectTitle, { files, origin }), [s.importFinishedNoObjects], tags);
  if (d.objects.length === 1) return message(fill(s.importOneTitle, { object: only.name, files }), [fill(s.importOneBody, { origin })], tags);
  return message(fill(s.importManyTitle, { count: d.objects.length }), [fill(s.importManyBody, { objects: objectList(d, s), files, origin })], tags);
}

/** One set gets a sentence with everything needed to shoot it; several get a line each. */
function calibrationMessage(d: CalibrationMissingAlertData, s: Strings): AlertMessage {
  const [only] = d.sets;
  if (!only || d.sets.length > 1) return message(s.calTitle, d.sets.map(set => calibrationSetLine(set, s)), ['warning']);
  const settings = calibrationSettings(only, s).join(', ');
  const objects = only.objects.join(', ');
  const title = only.kind === 'dark' ? s.calNoDark : only.kind === 'flat' ? s.calNoFlat : s.calNoFlatCal;
  // Nothing recorded to say about it but the camera: the list line still names the kind and the targets.
  if (!settings) return message(title, [calibrationSetLine(only, s)], ['warning']);
  return message(title, [only.camera ? fill(s.calShootOn, { settings, camera: only.camera, objects }) : fill(s.calShoot, { settings, objects })], ['warning']);
}

export function formatAlert(event: AlertEvent, lang: AlertLanguage, options: AlertFormatOptions = {}): AlertMessage {
  const m = eventMessage(event, lang, options);
  const isAboutTheSky = event.type === 'night.clear' || event.type === 'night.dew' || event.type === 'iss.pass'
    || event.type === 'iss.transit' || event.type === 'clouds.arriving';
  return options.showSite && isAboutTheSky ? { ...m, body: `${m.body}\n${event.data.siteName}` } : m;
}

function eventMessage(event: AlertEvent, lang: AlertLanguage, options: AlertFormatOptions): AlertMessage {
  const s: Strings = STRINGS[lang];
  const clock = clockOf(options.clock24 !== false);
  switch (event.type) {
    case 'import.finished':
      return importFinishedMessage(event.data, lang);
    case 'import.failed': {
      const origin = importOrigin(event.data, s);
      return message(fill(s.importFailedTitle, { origin }), [withoutOrigin(event.data.error ?? '?', origin)], ['warning']);
    }
    case 'night.clear': {
      const d = event.data;
      const times = { start: clock(d.longestStart, d.timeZone), end: clock(d.longestEnd, d.timeZone) };
      return message(fill(s.clearTitle, times), clearNightLines(d, lang, options, clock), ['milky_way'], {
        // With the plan line on, a tap opens the planner, so the line's "tap to plan" is true.
        deepLink: options.details?.plan ? 'nebulis://planner' : null,
      });
    }
    case 'night.dew': {
      const d = event.data;
      const low = d.lowTempC !== null ? `${fill(s.dewLow, { temp: formatTemperature(d.lowTempC, options.temperatureUnit ?? 'celsius') })} ` : '';
      const heater = d.heaterOffOn ? fill(s.dewHeaterOff, { telescope: d.heaterOffOn }) : s.dewHeater;
      return message(fill(d.level === 'likely' ? s.dewLikely : s.dewPossible, { time: clock(d.from, d.timeZone) }), [low + heater], ['droplet']);
    }
    case 'imaging.stalled': {
      const d = event.data;
      const time = clockFrom(event.occurredAt, -d.minutes, d.timeZone, clock);
      const frames = d.frames > 0 ? `${fill(s.stalledFrames, { frames: d.frames })} ` : '';
      return message(fill(time ? s.stalledTitle : s.stalledTitleNoTime, { target: d.target, time: time ?? '' }), [frames + s.stalledBody], ['warning']);
    }
    case 'storage.low': {
      const d = event.data;
      const time = clockFrom(event.occurredAt, d.minutes, d.timeZone, clock);
      return message(fill(time ? s.storageTitle : s.storageTitleNoTime, { telescope: d.telescopeName, time: time ?? '' }),
        [fill(s.storageBody, { free: d.freeGb.toFixed(1) })], ['warning']);
    }
    case 'battery.low': {
      const d = event.data;
      const time = d.minutesLeft !== null ? clockFrom(event.occurredAt, d.minutesLeft, d.timeZone, clock) : null;
      return message(fill(s.batteryTitle, { telescope: d.telescopeName, percent: Math.round(d.percent) }),
        [time ? `${s.batteryBody} ${fill(s.batteryUntil, { time })}` : s.batteryBody], ['battery']);
    }
    case 'frames.dropping': {
      const d = event.data;
      const target = d.target ?? d.telescopeName;
      const counts = { dropped: d.dropped, total: d.total };
      return d.dawn
        ? message(fill(s.droppingDawnTitle, { target }), [fill(s.droppingDawnBody, counts)], ['warning'])
        : message(fill(s.droppingTitle, { target, percent: d.percent }), [fill(s.droppingBody, counts)], ['warning']);
    }
    case 'clouds.arriving': {
      const d = event.data;
      const vars = { percent: Math.round(d.percent), telescope: d.telescopeName, target: d.target ?? '' };
      return message(fill(s.cloudsTitle, { time: clock(d.from, d.timeZone) }), [fill(d.target ? s.cloudsBody : s.cloudsBodyNoTarget, vars)], ['cloud']);
    }
    case 'night.watchdog':
      return watchdogMessage(event.data, s);
    case 'asiair.trouble':
      return asiairTroubleMessage(event.data, s);
    case 'goal.reached':
      return goalReachedMessage(event.data, lang);
    case 'goal.close': {
      const d = event.data;
      const [only] = d.goals;
      const title = only && d.goals.length === 1 ? fill(s.goalCloseTitleOne, { object: only.objectName }) : fill(s.goalCloseTitleMany, { count: d.goals.length });
      return message(title, [goalCloseBody(d, lang)], ['dart']);
    }
    case 'calibration.missing':
      return calibrationMessage(event.data, s);
    case 'calibration.expiring': {
      const lines = event.data.sets.map(set => expiringSetLine(set, s, lang));
      const kinds = [...new Set(event.data.sets.map(set => set.kind))];
      const title = kinds.length === 1 ? fill(s.expTitleOne, { kind: kinds[0] === 'dark' ? s.calDark : s.expBias }) : s.expTitle;
      return { title, body: lines.join('\n'), tags: ['hourglass'], url: null };
    }
    case 'night.poor': {
      const d = event.data;
      const body = fill(s.poorBody, { date: formatNight(d.night, lang), kept: d.keptPercent, frames: d.frames, usual: d.usualKeptPercent });
      return message(fill(s.poorTitle, { object: d.objectName }), [body], ['chart_with_downwards_trend']);
    }
    case 'iss.pass': {
      const d = event.data;
      const dir = (az: number) => compassPoint(az, s.issCompass);
      const lines = [fill(s.issBody, {
        from: dir(d.startAz), top: clock(d.peak, d.timeZone), alt: Math.round(d.maxAlt), peak: fill(s.issPeakDir, { dir: dir(d.peakAz) }),
      })];
      if (d.staleDays !== null) lines.push(fill(s.issStale, { days: d.staleDays }));
      return message(fill(s.issTitle, { start: clock(d.start, d.timeZone) }), lines, ['satellite']);
    }
    case 'iss.transit':
      return transitMessage(event.data, event.occurredAt, s, options.distanceUnit ?? 'km', clock);
    case 'update.available':
      return message(fill(s.updateTitle, { version: event.data.latestVersion }), [fill(s.updateBody, { current: event.data.currentVersion })], ['arrow_up'],
        { url: event.data.notesUrl });
    case 'test':
      return message(s.testTitle, [options.phone ? s.testBodyPhone : s.testBodyChannel], ['bell']);
  }
}

/** "Darks 120 s, gain 100, -10 °C, ASI2600MM (Redcat): expire in 9 days (8 January)". */
function expiringSetLine(set: CalibrationExpiringSet, s: Strings, lang: AlertLanguage): string {
  const parts: string[] = [];
  if (set.kind === 'dark' && set.exposureSec !== null) parts.push(`${set.exposureSec} s`);
  if (set.gain !== null) parts.push(fill(s.calGain, { v: set.gain }));
  if (set.kind === 'dark' && set.sensorTempC !== null) parts.push(`${Math.round(set.sensorTempC)} °C`);
  if (set.camera) parts.push(set.camera);
  if (set.binning !== null && set.binning !== 1) parts.push(`bin ${set.binning}`);
  parts.push(fill(s.expFiles, { n: set.fileCount }));
  const when = set.stage === 'soon'
    ? (set.days <= 1 ? s.expTomorrow : fill(s.expSoon, { days: set.days, date: formatNight(set.expiresAt.slice(0, 10), lang) }))
    : set.days === 0 ? s.expToday : set.days === 1 ? s.expYesterday : fill(s.expAgo, { days: set.days });
  const where = set.telescope ? ` (${set.telescope})` : '';
  return `${set.kind === 'dark' ? s.calDark : s.expBias}: ${parts.join(', ')}${where}: ${when}`;
}
/** What to set for a missing set, without its camera: "300 s, gain 100, offset 50, −10 °C". */
function calibrationSettings(set: CalibrationMissingSet, s: Strings): string[] {
  const parts: string[] = [];
  if (set.kind === 'flat') {
    if (set.filter) parts.push(set.filter);
    if (set.cameraAngleDeg !== null) parts.push(`${Math.round(set.cameraAngleDeg)}°`);
    if (set.telescope) parts.push(set.telescope);
  } else {
    if (set.exposureSec !== null) parts.push(`${set.exposureSec} s`);
    if (set.gain !== null) parts.push(fill(s.calGain, { v: set.gain }));
    if (set.offset !== null) parts.push(fill(s.calOffset, { v: set.offset }));
    if (set.kind === 'dark' && set.sensorTempC !== null) parts.push(`${String(Math.round(set.sensorTempC)).replace('-', '−')} °C`);
  }
  if (set.binning !== null && set.binning !== 1) parts.push(`bin ${set.binning}`);
  return parts;
}

/** One set in a list: "Darks: 300 s, gain 100, offset 50, −10 °C, ZWO ASI2600MM Pro (for NGC 7000, IC 5070)". */
function calibrationSetLine(set: CalibrationMissingSet, s: Strings): string {
  const parts = [...calibrationSettings(set, s), ...(set.camera ? [set.camera] : [])];
  const kind = set.kind === 'dark' ? s.calDark : set.kind === 'flat' ? s.calFlat : s.calFlatCal;
  return `${kind}: ${parts.join(', ')} (${fill(s.calFor, { objects: set.objects.join(', ') })})`;
}
