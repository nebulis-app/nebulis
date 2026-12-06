/**
 * The words the built blog uses around the owner's own text, in the language set for the blog (Settings → Blog).
 * German is in the Sie form, like the app.
 */
import type { BlogLang } from './settings.js';

export interface SiteWords {
  home: string;
  tags: string;
  allTags: string;
  series: string;
  inSeries: string;
  about: string;
  newer: string;
  older: string;
  page: (n: number, of: number) => string;
  taggedWith: (tag: string) => string;
  postsCount: (n: number) => string;
  previousPost: string;
  nextPost: string;
  notFound: string;
  notFoundText: string;
  backHome: string;
  fullSize: string;
  noPosts: string;
  facts: { object: string; night: string; nights: string; integration: string; rig: string; moon: string; weather: string; shot: string; total: string; noFilter: string };
  moonLit: (pct: number) => string;
  moonPhase: Record<string, string>;
  clouds: (pct: number) => string;
  humidity: (pct: number) => string;
  kind: { picture: string; night: string; note: string };
  madeWith: string;
  skipToContent: string;
  feed: string;
}

const MOON_EN = {
  'New Moon': 'new Moon', 'Waxing Crescent': 'waxing crescent', 'First Quarter': 'first quarter', 'Waxing Gibbous': 'waxing gibbous',
  'Full Moon': 'full Moon', 'Waning Gibbous': 'waning gibbous', 'Last Quarter': 'last quarter', 'Waning Crescent': 'waning crescent',
};

export const SITE_WORDS: Record<BlogLang, SiteWords> = {
  en: {
    home: 'Home', tags: 'Tags', allTags: 'All tags', series: 'Series', inSeries: 'In the series', about: 'About',
    newer: 'Newer posts', older: 'Older posts', page: (n, of) => `Page ${n} of ${of}`,
    taggedWith: tag => `Posts tagged “${tag}”`, postsCount: n => (n === 1 ? '1 post' : `${n} posts`),
    previousPost: 'Previous post', nextPost: 'Next post',
    notFound: 'Page not found', notFoundText: 'This page does not exist, or not any more.', backHome: 'Back to the blog',
    fullSize: 'Full size', noPosts: 'Nothing published yet.',
    facts: { object: 'Object', night: 'Night', nights: 'Nights', integration: 'Integration', rig: 'Rig', moon: 'Moon', weather: 'Weather', shot: 'Shot that night', total: 'Total', noFilter: 'No filter' },
    moonLit: pct => `${pct} % lit`, moonPhase: MOON_EN,
    clouds: pct => `clouds ${pct} %`, humidity: pct => `humidity ${pct} %`,
    kind: { picture: 'Picture', night: 'Night', note: 'Note' },
    madeWith: 'Made with Nebulis', skipToContent: 'Skip to content', feed: 'Feed',
  },
  fr: {
    home: 'Accueil', tags: 'Tags', allTags: 'Tous les tags', series: 'Séries', inSeries: 'Dans la série', about: 'À propos',
    newer: 'Articles plus récents', older: 'Articles plus anciens', page: (n, of) => `Page ${n} sur ${of}`,
    taggedWith: tag => `Articles avec le tag « ${tag} »`, postsCount: n => (n === 1 ? '1 article' : `${n} articles`),
    previousPost: 'Article précédent', nextPost: 'Article suivant',
    notFound: 'Page introuvable', notFoundText: 'Cette page n’existe pas, ou plus.', backHome: 'Retour au blog',
    fullSize: 'Taille réelle', noPosts: 'Rien de publié pour l’instant.',
    facts: { object: 'Objet', night: 'Nuit', nights: 'Nuits', integration: 'Intégration', rig: 'Équipement', moon: 'Lune', weather: 'Météo', shot: 'Photographié cette nuit-là', total: 'Total', noFilter: 'Sans filtre' },
    moonLit: pct => `${pct} % éclairée`,
    moonPhase: {
      'New Moon': 'nouvelle Lune', 'Waxing Crescent': 'premier croissant', 'First Quarter': 'premier quartier', 'Waxing Gibbous': 'gibbeuse croissante',
      'Full Moon': 'pleine Lune', 'Waning Gibbous': 'gibbeuse décroissante', 'Last Quarter': 'dernier quartier', 'Waning Crescent': 'dernier croissant',
    },
    clouds: pct => `nuages ${pct} %`, humidity: pct => `humidité ${pct} %`,
    kind: { picture: 'Image', night: 'Nuit', note: 'Note' },
    madeWith: 'Fait avec Nebulis', skipToContent: 'Aller au contenu', feed: 'Flux',
  },
  de: {
    home: 'Start', tags: 'Schlagwörter', allTags: 'Alle Schlagwörter', series: 'Serien', inSeries: 'In der Serie', about: 'Über mich',
    newer: 'Neuere Beiträge', older: 'Ältere Beiträge', page: (n, of) => `Seite ${n} von ${of}`,
    taggedWith: tag => `Beiträge mit „${tag}“`, postsCount: n => (n === 1 ? '1 Beitrag' : `${n} Beiträge`),
    previousPost: 'Vorheriger Beitrag', nextPost: 'Nächster Beitrag',
    notFound: 'Seite nicht gefunden', notFoundText: 'Diese Seite gibt es nicht, oder nicht mehr.', backHome: 'Zurück zum Blog',
    fullSize: 'Volle Größe', noPosts: 'Noch nichts veröffentlicht.',
    facts: { object: 'Objekt', night: 'Nacht', nights: 'Nächte', integration: 'Integration', rig: 'Ausrüstung', moon: 'Mond', weather: 'Wetter', shot: 'In dieser Nacht aufgenommen', total: 'Gesamt', noFilter: 'Ohne Filter' },
    moonLit: pct => `${pct} % beleuchtet`,
    moonPhase: {
      'New Moon': 'Neumond', 'Waxing Crescent': 'zunehmende Sichel', 'First Quarter': 'erstes Viertel', 'Waxing Gibbous': 'zunehmender Mond',
      'Full Moon': 'Vollmond', 'Waning Gibbous': 'abnehmender Mond', 'Last Quarter': 'letztes Viertel', 'Waning Crescent': 'abnehmende Sichel',
    },
    clouds: pct => `Wolken ${pct} %`, humidity: pct => `Feuchte ${pct} %`,
    kind: { picture: 'Bild', night: 'Nacht', note: 'Notiz' },
    madeWith: 'Erstellt mit Nebulis', skipToContent: 'Zum Inhalt springen', feed: 'Feed',
  },
  nl: {
    home: 'Home', tags: 'Labels', allTags: 'Alle labels', series: 'Series', inSeries: 'In de serie', about: 'Over',
    newer: 'Nieuwere berichten', older: 'Oudere berichten', page: (n, of) => `Pagina ${n} van ${of}`,
    taggedWith: tag => `Berichten met “${tag}”`, postsCount: n => (n === 1 ? '1 bericht' : `${n} berichten`),
    previousPost: 'Vorig bericht', nextPost: 'Volgend bericht',
    notFound: 'Pagina niet gevonden', notFoundText: 'Deze pagina bestaat niet, of niet meer.', backHome: 'Terug naar de blog',
    fullSize: 'Volledige grootte', noPosts: 'Nog niets gepubliceerd.',
    facts: { object: 'Object', night: 'Nacht', nights: 'Nachten', integration: 'Integratie', rig: 'Opstelling', moon: 'Maan', weather: 'Weer', shot: 'Die nacht opgenomen', total: 'Totaal', noFilter: 'Geen filter' },
    moonLit: pct => `${pct} % verlicht`,
    moonPhase: {
      'New Moon': 'nieuwe maan', 'Waxing Crescent': 'wassende sikkel', 'First Quarter': 'eerste kwartier', 'Waxing Gibbous': 'wassende maan',
      'Full Moon': 'volle maan', 'Waning Gibbous': 'afnemende maan', 'Last Quarter': 'laatste kwartier', 'Waning Crescent': 'afnemende sikkel',
    },
    clouds: pct => `bewolking ${pct} %`, humidity: pct => `vochtigheid ${pct} %`,
    kind: { picture: 'Foto', night: 'Nacht', note: 'Notitie' },
    madeWith: 'Gemaakt met Nebulis', skipToContent: 'Naar de inhoud', feed: 'Feed',
  },
  es: {
    home: 'Inicio', tags: 'Etiquetas', allTags: 'Todas las etiquetas', series: 'Series', inSeries: 'En la serie', about: 'Acerca de',
    newer: 'Entradas más recientes', older: 'Entradas anteriores', page: (n, of) => `Página ${n} de ${of}`,
    taggedWith: tag => `Entradas con «${tag}»`, postsCount: n => (n === 1 ? '1 entrada' : `${n} entradas`),
    previousPost: 'Entrada anterior', nextPost: 'Entrada siguiente',
    notFound: 'Página no encontrada', notFoundText: 'Esta página no existe, o ya no.', backHome: 'Volver al blog',
    fullSize: 'Tamaño completo', noPosts: 'Aún no hay nada publicado.',
    facts: { object: 'Objeto', night: 'Noche', nights: 'Noches', integration: 'Integración', rig: 'Equipo', moon: 'Luna', weather: 'Tiempo', shot: 'Fotografiado esa noche', total: 'Total', noFilter: 'Sin filtro' },
    moonLit: pct => `${pct} % iluminada`,
    moonPhase: {
      'New Moon': 'Luna nueva', 'Waxing Crescent': 'creciente', 'First Quarter': 'cuarto creciente', 'Waxing Gibbous': 'gibosa creciente',
      'Full Moon': 'Luna llena', 'Waning Gibbous': 'gibosa menguante', 'Last Quarter': 'cuarto menguante', 'Waning Crescent': 'menguante',
    },
    clouds: pct => `nubes ${pct} %`, humidity: pct => `humedad ${pct} %`,
    kind: { picture: 'Imagen', night: 'Noche', note: 'Nota' },
    madeWith: 'Hecho con Nebulis', skipToContent: 'Ir al contenido', feed: 'Feed',
  },
};
