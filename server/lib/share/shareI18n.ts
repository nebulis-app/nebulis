/**
 * The words of a share page in the app's five languages. The server renders the page itself, so it cannot use the
 * client's i18next files; this is the same hand table approach as the alert messages (server/lib/alerts/messages.ts).
 * A visitor gets their browser's language when it is one of these, else English. What comes from the library (object
 * names, types, the object's description) stays as stored.
 */
import { SHARE_LANGS, type ShareLang } from './shareConstants.js';

/** Each language by its own name, for the page's language menu. */
export const SHARE_LANG_NAMES: Record<ShareLang, string> = {
  en: 'English', fr: 'Français', de: 'Deutsch', nl: 'Nederlands', es: 'Español',
};

export interface ShareWords {
  locale: string;
  language: string;
  /** Galleries (album shares). */
  sharedGallery: string;
  imageCount: (n: number, fmt: (n: number) => string) => string;
  backToGallery: string;
  previous: string;
  next: string;
  imageOf: (i: number, n: number) => string;
  sharedImage: string;
  download: string;
  sharedFrom: string;
  stat: { integration: string; frames: string; night: string; nights: string; filter: string; filters: string };
  acquisition: string;
  filter: string;
  frames: string;
  integration: string;
  total: string;
  noFilter: string;
  telescope: string;
  tube: string;
  reducer: string;
  camera: string;
  filterWheel: string;
  focuser: string;
  rotator: string;
  mount: string;
  model: string;
  optics: string;
  focalLength: string;
  sky: string;
  ra: string;
  dec: string;
  field: string;
  scale: string;
  upIs: (deg: number) => string;
  processing: string;
  software: string;
  about: string;
  type: string;
  constellation: string;
  distance: string;
  where: string;
  magnitude: string;
  size: string;
  galactic: string;
  /** "2.5 million light-years", "5,200 light-years". */
  lightYears: (ly: number, fmt: (n: number, digits?: number) => string) => string;
  /** The same span in years: "2.54 million years". */
  years: (y: number, fmt: (n: number, digits?: number) => string) => string;
  /** The light in the picture: how long ago it left the object. */
  lightLeft: (years: string) => string;
  inMilkyWay: string;
  towardCentre: string;
  towardAnticentre: string;
  localGroup: string;
  beyond: string;
  descriptionNote: string | null;
  readMore: string;
}

const lyWords = (unit: { ly: string; mly: string; bly: string }) =>
  (ly: number, fmt: (n: number, digits?: number) => string) =>
    ly >= 1e9 ? `${fmt(ly / 1e9, 2)} ${unit.bly}` : ly >= 1e6 ? `${fmt(ly / 1e6, 2)} ${unit.mly}` : `${fmt(Math.round(ly), 0)} ${unit.ly}`;

const WORDS: Record<ShareLang, ShareWords> = {
  en: {
    locale: 'en-GB', sharedGallery: 'Shared gallery', imageCount: (n, fmt) => (n === 1 ? '1 image' : `${fmt(n)} images`), backToGallery: 'All images', previous: 'Previous', next: 'Next', imageOf: (i, n) => `${i} of ${n}`,
    language: 'Language', sharedImage: 'Shared image', download: 'Download the full image', sharedFrom: 'Shared from',
    stat: { integration: 'Integration', frames: 'Frames', night: 'Night', nights: 'Nights', filter: 'Filter', filters: 'Filters' },
    acquisition: 'Acquisition', filter: 'Filter', frames: 'Frames', integration: 'Integration', total: 'Total', noFilter: 'No filter',
    telescope: 'Telescope', tube: 'Optical tube', reducer: 'Reducer / flattener', camera: 'Camera', filterWheel: 'Filter wheel', focuser: 'Focuser', rotator: 'Rotator', mount: 'Mount', model: 'Model', optics: 'Optics', focalLength: 'Focal length',
    sky: 'Sky', ra: 'Right ascension', dec: 'Declination', field: 'Field', scale: 'Scale', upIs: d => `Up is ${d}° east of north`,
    processing: 'Processing', software: 'Software',
    about: 'About the object', type: 'Type', constellation: 'Constellation', distance: 'Distance', where: 'Where it is',
    magnitude: 'Magnitude', size: 'Apparent size', galactic: 'Galactic coordinates',
    lightYears: lyWords({ ly: 'light-years', mly: 'million light-years', bly: 'billion light-years' }),
    years: lyWords({ ly: 'years', mly: 'million years', bly: 'billion years' }),
    lightLeft: y => `The light in this picture left it about ${y} ago.`,
    inMilkyWay: 'In our galaxy, the Milky Way', towardCentre: 'toward the galactic centre', towardAnticentre: 'toward the outer edge of the galaxy',
    localGroup: 'Beyond the Milky Way, in the Local Group of galaxies', beyond: 'Beyond the Milky Way',
    descriptionNote: null, readMore: 'Read more on Wikipedia',
  },
  fr: {
    locale: 'fr-FR', sharedGallery: 'Galerie partagée', imageCount: (n, fmt) => (n === 1 ? '1 image' : `${fmt(n)} images`), backToGallery: 'Toutes les images', previous: 'Précédente', next: 'Suivante', imageOf: (i, n) => `${i} sur ${n}`,
    language: 'Langue', sharedImage: 'Image partagée', download: "Télécharger l'image en pleine taille", sharedFrom: 'Partagé depuis',
    stat: { integration: 'Intégration', frames: 'Poses', night: 'Nuit', nights: 'Nuits', filter: 'Filtre', filters: 'Filtres' },
    acquisition: 'Acquisition', filter: 'Filtre', frames: 'Poses', integration: 'Intégration', total: 'Total', noFilter: 'Sans filtre',
    telescope: 'Télescope', tube: 'Lunette / tube', reducer: 'Réducteur / correcteur', camera: 'Caméra', filterWheel: 'Roue à filtres', focuser: 'Focuser', rotator: 'Rotateur', mount: 'Monture', model: 'Modèle', optics: 'Optique', focalLength: 'Focale',
    sky: 'Ciel', ra: 'Ascension droite', dec: 'Déclinaison', field: 'Champ', scale: 'Échantillonnage', upIs: d => `Le haut est à ${d}° à l'est du nord`,
    processing: 'Traitement', software: 'Logiciel',
    about: "À propos de l'objet", type: 'Type', constellation: 'Constellation', distance: 'Distance', where: 'Où il se trouve',
    magnitude: 'Magnitude', size: 'Taille apparente', galactic: 'Coordonnées galactiques',
    lightYears: lyWords({ ly: 'années-lumière', mly: "millions d'années-lumière", bly: "milliards d'années-lumière" }),
    years: lyWords({ ly: 'ans', mly: "millions d'années", bly: "milliards d'années" }),
    lightLeft: y => `La lumière de cette image l'a quitté il y a environ ${y}.`,
    inMilkyWay: 'Dans notre galaxie, la Voie lactée', towardCentre: 'en direction du centre galactique', towardAnticentre: 'vers le bord extérieur de la galaxie',
    localGroup: 'Hors de la Voie lactée, dans le Groupe local de galaxies', beyond: 'Hors de la Voie lactée',
    descriptionNote: 'Description en anglais.', readMore: 'En savoir plus sur Wikipédia',
  },
  de: {
    locale: 'de-DE', sharedGallery: 'Geteilte Galerie', imageCount: (n, fmt) => (n === 1 ? '1 Bild' : `${fmt(n)} Bilder`), backToGallery: 'Alle Bilder', previous: 'Zurück', next: 'Weiter', imageOf: (i, n) => `${i} von ${n}`,
    language: 'Sprache', sharedImage: 'Geteiltes Bild', download: 'Bild in voller Größe herunterladen', sharedFrom: 'Geteilt aus',
    stat: { integration: 'Belichtung', frames: 'Aufnahmen', night: 'Nacht', nights: 'Nächte', filter: 'Filter', filters: 'Filter' },
    acquisition: 'Aufnahme', filter: 'Filter', frames: 'Aufnahmen', integration: 'Belichtung', total: 'Gesamt', noFilter: 'Ohne Filter',
    telescope: 'Teleskop', tube: 'Tubus', reducer: 'Reducer / Flattener', camera: 'Kamera', filterWheel: 'Filterrad', focuser: 'Fokussierer', rotator: 'Rotator', mount: 'Montierung', model: 'Modell', optics: 'Optik', focalLength: 'Brennweite',
    sky: 'Himmel', ra: 'Rektaszension', dec: 'Deklination', field: 'Bildfeld', scale: 'Abbildungsmaßstab', upIs: d => `Oben ist ${d}° östlich von Norden`,
    processing: 'Bearbeitung', software: 'Software',
    about: 'Über das Objekt', type: 'Typ', constellation: 'Sternbild', distance: 'Entfernung', where: 'Wo es liegt',
    magnitude: 'Helligkeit', size: 'Scheinbare Größe', galactic: 'Galaktische Koordinaten',
    lightYears: lyWords({ ly: 'Lichtjahre', mly: 'Millionen Lichtjahre', bly: 'Milliarden Lichtjahre' }),
    years: lyWords({ ly: 'Jahren', mly: 'Millionen Jahren', bly: 'Milliarden Jahren' }),
    lightLeft: y => `Das Licht in diesem Bild hat es vor etwa ${y} verlassen.`,
    inMilkyWay: 'In unserer Galaxie, der Milchstraße', towardCentre: 'in Richtung des galaktischen Zentrums', towardAnticentre: 'zum äußeren Rand der Galaxie hin',
    localGroup: 'Außerhalb der Milchstraße, in der Lokalen Gruppe', beyond: 'Außerhalb der Milchstraße',
    descriptionNote: 'Beschreibung auf Englisch.', readMore: 'Mehr auf Wikipedia',
  },
  nl: {
    locale: 'nl-NL', sharedGallery: 'Gedeelde galerij', imageCount: (n, fmt) => (n === 1 ? '1 afbeelding' : `${fmt(n)} afbeeldingen`), backToGallery: 'Alle afbeeldingen', previous: 'Vorige', next: 'Volgende', imageOf: (i, n) => `${i} van ${n}`,
    language: 'Taal', sharedImage: 'Gedeelde afbeelding', download: 'Download de volledige afbeelding', sharedFrom: 'Gedeeld vanuit',
    stat: { integration: 'Belichting', frames: 'Opnamen', night: 'Nacht', nights: 'Nachten', filter: 'Filter', filters: 'Filters' },
    acquisition: 'Opname', filter: 'Filter', frames: 'Opnamen', integration: 'Belichting', total: 'Totaal', noFilter: 'Geen filter',
    telescope: 'Telescoop', tube: 'Tubus', reducer: 'Reducer / vlakveldlens', camera: 'Camera', filterWheel: 'Filterwiel', focuser: 'Focusser', rotator: 'Rotator', mount: 'Montering', model: 'Model', optics: 'Optiek', focalLength: 'Brandpuntsafstand',
    sky: 'Hemel', ra: 'Rechte klimming', dec: 'Declinatie', field: 'Beeldveld', scale: 'Schaal', upIs: d => `Boven is ${d}° ten oosten van noord`,
    processing: 'Bewerking', software: 'Software',
    about: 'Over het object', type: 'Type', constellation: 'Sterrenbeeld', distance: 'Afstand', where: 'Waar het staat',
    magnitude: 'Magnitude', size: 'Schijnbare grootte', galactic: 'Galactische coördinaten',
    lightYears: lyWords({ ly: 'lichtjaar', mly: 'miljoen lichtjaar', bly: 'miljard lichtjaar' }),
    years: lyWords({ ly: 'jaar', mly: 'miljoen jaar', bly: 'miljard jaar' }),
    lightLeft: y => `Het licht in deze afbeelding vertrok ongeveer ${y} geleden.`,
    inMilkyWay: 'In ons sterrenstelsel, de Melkweg', towardCentre: 'in de richting van het galactisch centrum', towardAnticentre: 'naar de buitenrand van de Melkweg',
    localGroup: 'Buiten de Melkweg, in de Lokale Groep', beyond: 'Buiten de Melkweg',
    descriptionNote: 'Beschrijving in het Engels.', readMore: 'Meer op Wikipedia',
  },
  es: {
    locale: 'es-ES', sharedGallery: 'Galería compartida', imageCount: (n, fmt) => (n === 1 ? '1 imagen' : `${fmt(n)} imágenes`), backToGallery: 'Todas las imágenes', previous: 'Anterior', next: 'Siguiente', imageOf: (i, n) => `${i} de ${n}`,
    language: 'Idioma', sharedImage: 'Imagen compartida', download: 'Descargar la imagen a tamaño completo', sharedFrom: 'Compartido desde',
    stat: { integration: 'Integración', frames: 'Tomas', night: 'Noche', nights: 'Noches', filter: 'Filtro', filters: 'Filtros' },
    acquisition: 'Adquisición', filter: 'Filtro', frames: 'Tomas', integration: 'Integración', total: 'Total', noFilter: 'Sin filtro',
    telescope: 'Telescopio', tube: 'Tubo óptico', reducer: 'Reductor / aplanador', camera: 'Cámara', filterWheel: 'Rueda de filtros', focuser: 'Enfocador', rotator: 'Rotador', mount: 'Montura', model: 'Modelo', optics: 'Óptica', focalLength: 'Distancia focal',
    sky: 'Cielo', ra: 'Ascensión recta', dec: 'Declinación', field: 'Campo', scale: 'Escala', upIs: d => `Arriba está a ${d}° al este del norte`,
    processing: 'Procesado', software: 'Software',
    about: 'Sobre el objeto', type: 'Tipo', constellation: 'Constelación', distance: 'Distancia', where: 'Dónde está',
    magnitude: 'Magnitud', size: 'Tamaño aparente', galactic: 'Coordenadas galácticas',
    lightYears: lyWords({ ly: 'años luz', mly: 'millones de años luz', bly: 'miles de millones de años luz' }),
    years: lyWords({ ly: 'años', mly: 'millones de años', bly: 'miles de millones de años' }),
    lightLeft: y => `La luz de esta imagen salió de él hace unos ${y}.`,
    inMilkyWay: 'En nuestra galaxia, la Vía Láctea', towardCentre: 'hacia el centro galáctico', towardAnticentre: 'hacia el borde exterior de la galaxia',
    localGroup: 'Fuera de la Vía Láctea, en el Grupo Local', beyond: 'Fuera de la Vía Láctea',
    descriptionNote: 'Descripción en inglés.', readMore: 'Más en Wikipedia',
  },
};

export function shareWords(lang: ShareLang): ShareWords {
  return WORDS[lang];
}

export function isShareLang(v: unknown): v is ShareLang {
  return typeof v === 'string' && SHARE_LANGS.some(l => l === v);
}

/** The first of the visitor's languages (`Accept-Language`) Nebulis speaks, else English. */
export function pickShareLang(acceptLanguage: string | undefined): ShareLang {
  for (const part of (acceptLanguage ?? '').split(',')) {
    const code = part.trim().split(';')[0]?.toLowerCase().split('-')[0];
    if (isShareLang(code)) return code;
  }
  return 'en';
}
