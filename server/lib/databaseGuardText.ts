/**
 * What the database problem page says, in every language of the web app (databaseGuard.ts). Kept in code because the
 * page is drawn before the server has a database, a session or the web app's own files. `text` in backticks is set as
 * code; {{name}} and {{date}} are the newest backup.
 */
export interface GuardText {
  title: string;
  missing: string;
  damaged: string;
  holds: string;
  stepsTitle: string;
  stop: string;
  moveAside: string;
  copyBackup: string;
  noBackup: string;
  start: string;
  folder: string;
  folderHidden: string;
  startOver: string;
  guide: string;
}

export const GUARD_TEXT = {
  en: {
    title: 'Nebulis cannot open its database',
    missing: 'Nebulis has run here before, but its database file is gone. It did not make a new, empty one, so nothing was overwritten.',
    damaged: 'The database file is damaged and cannot be read. Nebulis left it exactly as it is.',
    holds: 'This file holds your notes, accounts, goals and settings. Your pictures are not in it. They are in your library folder.',
    stepsTitle: 'To bring it back',
    stop: 'Stop Nebulis.',
    moveAside: 'In the data folder, move `nebulis.db`, `nebulis.db-wal` and `nebulis.db-shm` somewhere else, if they are there.',
    copyBackup: 'Copy `backups/{{name}}` into the data folder and name the copy `nebulis.db`. This is the newest backup, from {{date}}. Anything you did after that is not in it.',
    noBackup: 'Nebulis found no backup of its own. If you have a copy of the data folder, put its `nebulis.db` in the data folder.',
    start: 'Start Nebulis.',
    folder: 'Data folder',
    folderHidden: 'Open this page on the computer Nebulis runs on to see where the data folder is.',
    startOver: 'To start over with an empty database instead, also move the hidden files `.last-version`, `.jwt-secret` and `.data-key` out of the data folder, then start Nebulis.',
    guide: 'Backup and restore guide',
  },
  de: {
    title: 'Nebulis kann seine Datenbank nicht öffnen',
    missing: 'Nebulis lief hier schon einmal, aber die Datenbankdatei fehlt. Nebulis hat keine neue, leere angelegt, es wurde also nichts überschrieben.',
    damaged: 'Die Datenbankdatei ist beschädigt und lässt sich nicht lesen. Nebulis hat sie unverändert gelassen.',
    holds: 'Diese Datei enthält deine Notizen, Konten, Ziele und Einstellungen. Deine Bilder sind nicht darin. Sie liegen in deinem Bibliotheksordner.',
    stepsTitle: 'So stellst du sie wieder her',
    stop: 'Beende Nebulis.',
    moveAside: 'Verschiebe im Datenordner `nebulis.db`, `nebulis.db-wal` und `nebulis.db-shm` an einen anderen Ort, falls sie vorhanden sind.',
    copyBackup: 'Kopiere `backups/{{name}}` in den Datenordner und nenne die Kopie `nebulis.db`. Das ist die neueste Sicherung, vom {{date}}. Alles danach ist nicht enthalten.',
    noBackup: 'Nebulis hat keine eigene Sicherung gefunden. Wenn du eine Kopie des Datenordners hast, lege deren `nebulis.db` in den Datenordner.',
    start: 'Starte Nebulis.',
    folder: 'Datenordner',
    folderHidden: 'Öffne diese Seite auf dem Computer, auf dem Nebulis läuft, um zu sehen, wo der Datenordner liegt.',
    startOver: 'Um stattdessen mit einer leeren Datenbank neu zu beginnen, verschiebe auch die versteckten Dateien `.last-version`, `.jwt-secret` und `.data-key` aus dem Datenordner und starte dann Nebulis.',
    guide: 'Anleitung zum Sichern und Wiederherstellen (Englisch)',
  },
  es: {
    title: 'Nebulis no puede abrir su base de datos',
    missing: 'Nebulis ya ha funcionado aquí, pero falta el archivo de su base de datos. No ha creado uno nuevo y vacío, así que no se ha sobrescrito nada.',
    damaged: 'El archivo de la base de datos está dañado y no se puede leer. Nebulis lo ha dejado tal como está.',
    holds: 'Este archivo contiene tus notas, cuentas, objetivos y ajustes. Tus imágenes no están en él. Están en la carpeta de tu biblioteca.',
    stepsTitle: 'Para recuperarla',
    stop: 'Detén Nebulis.',
    moveAside: 'En la carpeta de datos, mueve `nebulis.db`, `nebulis.db-wal` y `nebulis.db-shm` a otro lugar, si están ahí.',
    copyBackup: 'Copia `backups/{{name}}` en la carpeta de datos y llama a la copia `nebulis.db`. Es la copia de seguridad más reciente, del {{date}}. Lo que hiciste después no está en ella.',
    noBackup: 'Nebulis no ha encontrado ninguna copia de seguridad propia. Si tienes una copia de la carpeta de datos, pon su `nebulis.db` en la carpeta de datos.',
    start: 'Inicia Nebulis.',
    folder: 'Carpeta de datos',
    folderHidden: 'Abre esta página en el equipo donde funciona Nebulis para ver dónde está la carpeta de datos.',
    startOver: 'Para empezar de nuevo con una base de datos vacía, mueve también los archivos ocultos `.last-version`, `.jwt-secret` y `.data-key` fuera de la carpeta de datos y después inicia Nebulis.',
    guide: 'Guía de copia de seguridad y restauración (en inglés)',
  },
  fr: {
    title: 'Nebulis ne peut pas ouvrir sa base de données',
    missing: 'Nebulis a déjà fonctionné ici, mais le fichier de sa base de données a disparu. Il n\'en a pas créé un nouveau, vide : rien n\'a été écrasé.',
    damaged: 'Le fichier de la base de données est endommagé et illisible. Nebulis l\'a laissé tel quel.',
    holds: 'Ce fichier contient vos notes, comptes, objectifs et réglages. Vos images n\'y sont pas. Elles sont dans le dossier de votre bibliothèque.',
    stepsTitle: 'Pour la récupérer',
    stop: 'Arrêtez Nebulis.',
    moveAside: 'Dans le dossier de données, déplacez `nebulis.db`, `nebulis.db-wal` et `nebulis.db-shm` ailleurs, s\'ils y sont.',
    copyBackup: 'Copiez `backups/{{name}}` dans le dossier de données et nommez la copie `nebulis.db`. C\'est la sauvegarde la plus récente, du {{date}}. Ce que vous avez fait ensuite n\'y figure pas.',
    noBackup: 'Nebulis n\'a trouvé aucune sauvegarde. Si vous avez une copie du dossier de données, placez son `nebulis.db` dans le dossier de données.',
    start: 'Démarrez Nebulis.',
    folder: 'Dossier de données',
    folderHidden: 'Ouvrez cette page sur l\'ordinateur où Nebulis fonctionne pour voir où se trouve le dossier de données.',
    startOver: 'Pour repartir d\'une base de données vide, déplacez aussi les fichiers cachés `.last-version`, `.jwt-secret` et `.data-key` hors du dossier de données, puis démarrez Nebulis.',
    guide: 'Guide de sauvegarde et de restauration (en anglais)',
  },
  it: {
    title: 'Nebulis non riesce ad aprire il suo database',
    missing: 'Nebulis è già stato usato qui, ma il file del database non c\'è più. Non ne ha creato uno nuovo e vuoto, quindi niente è stato sovrascritto.',
    damaged: 'Il file del database è danneggiato e non può essere letto. Nebulis lo ha lasciato com\'è.',
    holds: 'Questo file contiene note, account, obiettivi e impostazioni. Le tue immagini non sono qui. Sono nella cartella della libreria.',
    stepsTitle: 'Per recuperarlo',
    stop: 'Arresta Nebulis.',
    moveAside: 'Nella cartella dei dati, sposta altrove `nebulis.db`, `nebulis.db-wal` e `nebulis.db-shm`, se ci sono.',
    copyBackup: 'Copia `backups/{{name}}` nella cartella dei dati e chiama la copia `nebulis.db`. È il backup più recente, del {{date}}. Quello che hai fatto dopo non è incluso.',
    noBackup: 'Nebulis non ha trovato alcun backup. Se hai una copia della cartella dei dati, metti il suo `nebulis.db` nella cartella dei dati.',
    start: 'Avvia Nebulis.',
    folder: 'Cartella dei dati',
    folderHidden: 'Apri questa pagina sul computer dove è in funzione Nebulis per vedere dove si trova la cartella dei dati.',
    startOver: 'Per ricominciare con un database vuoto, sposta anche i file nascosti `.last-version`, `.jwt-secret` e `.data-key` fuori dalla cartella dei dati, poi avvia Nebulis.',
    guide: 'Guida a backup e ripristino (in inglese)',
  },
  nl: {
    title: 'Nebulis kan zijn database niet openen',
    missing: 'Nebulis heeft hier eerder gedraaid, maar het databasebestand is weg. Er is geen nieuw, leeg bestand gemaakt, dus er is niets overschreven.',
    damaged: 'Het databasebestand is beschadigd en kan niet worden gelezen. Nebulis heeft het gelaten zoals het is.',
    holds: 'Dit bestand bevat je notities, accounts, doelen en instellingen. Je foto\'s staan er niet in. Die staan in je bibliotheekmap.',
    stepsTitle: 'Zo zet je hem terug',
    stop: 'Stop Nebulis.',
    moveAside: 'Verplaats in de gegevensmap `nebulis.db`, `nebulis.db-wal` en `nebulis.db-shm` naar een andere plek, als ze er zijn.',
    copyBackup: 'Kopieer `backups/{{name}}` naar de gegevensmap en noem de kopie `nebulis.db`. Dit is de nieuwste back-up, van {{date}}. Wat je daarna deed, staat er niet in.',
    noBackup: 'Nebulis heeft geen eigen back-up gevonden. Heb je een kopie van de gegevensmap, zet dan de `nebulis.db` daaruit in de gegevensmap.',
    start: 'Start Nebulis.',
    folder: 'Gegevensmap',
    folderHidden: 'Open deze pagina op de computer waarop Nebulis draait om te zien waar de gegevensmap is.',
    startOver: 'Wil je liever opnieuw beginnen met een lege database, verplaats dan ook de verborgen bestanden `.last-version`, `.jwt-secret` en `.data-key` uit de gegevensmap en start Nebulis.',
    guide: 'Handleiding voor back-up en herstel (Engels)',
  },
  pl: {
    title: 'Nebulis nie może otworzyć swojej bazy danych',
    missing: 'Nebulis działał już tutaj, ale plik bazy danych zniknął. Nie został utworzony nowy, pusty plik, więc nic nie zostało nadpisane.',
    damaged: 'Plik bazy danych jest uszkodzony i nie można go odczytać. Nebulis pozostawił go bez zmian.',
    holds: 'Ten plik zawiera notatki, konta, cele i ustawienia. Zdjęć w nim nie ma. Są w folderze biblioteki.',
    stepsTitle: 'Jak ją przywrócić',
    stop: 'Zatrzymaj Nebulis.',
    moveAside: 'W folderze danych przenieś pliki `nebulis.db`, `nebulis.db-wal` i `nebulis.db-shm` w inne miejsce, jeśli tam są.',
    copyBackup: 'Skopiuj `backups/{{name}}` do folderu danych i nazwij kopię `nebulis.db`. To najnowsza kopia zapasowa, z dnia {{date}}. Nie ma w niej późniejszych zmian.',
    noBackup: 'Nebulis nie znalazł własnej kopii zapasowej. Jeśli masz kopię folderu danych, umieść jej plik `nebulis.db` w folderze danych.',
    start: 'Uruchom Nebulis.',
    folder: 'Folder danych',
    folderHidden: 'Otwórz tę stronę na komputerze, na którym działa Nebulis, aby zobaczyć, gdzie jest folder danych.',
    startOver: 'Aby zamiast tego zacząć od nowa z pustą bazą danych, przenieś z folderu danych także ukryte pliki `.last-version`, `.jwt-secret` i `.data-key`, a potem uruchom Nebulis.',
    guide: 'Przewodnik po kopiach zapasowych i przywracaniu (po angielsku)',
  },
  pt: {
    title: 'O Nebulis não consegue abrir o banco de dados',
    missing: 'O Nebulis já funcionou aqui, mas o arquivo do banco de dados sumiu. Ele não criou um novo e vazio, então nada foi sobrescrito.',
    damaged: 'O arquivo do banco de dados está danificado e não pode ser lido. O Nebulis o deixou exatamente como está.',
    holds: 'Esse arquivo guarda suas notas, contas, metas e configurações. Suas imagens não estão nele. Elas estão na pasta da biblioteca.',
    stepsTitle: 'Para recuperá-lo',
    stop: 'Pare o Nebulis.',
    moveAside: 'Na pasta de dados, mova `nebulis.db`, `nebulis.db-wal` e `nebulis.db-shm` para outro lugar, se estiverem lá.',
    copyBackup: 'Copie `backups/{{name}}` para a pasta de dados e dê à cópia o nome `nebulis.db`. É o backup mais recente, de {{date}}. O que você fez depois não está nele.',
    noBackup: 'O Nebulis não encontrou nenhum backup próprio. Se você tem uma cópia da pasta de dados, coloque o `nebulis.db` dela na pasta de dados.',
    start: 'Inicie o Nebulis.',
    folder: 'Pasta de dados',
    folderHidden: 'Abra esta página no computador em que o Nebulis funciona para ver onde fica a pasta de dados.',
    startOver: 'Para recomeçar com um banco de dados vazio, mova também os arquivos ocultos `.last-version`, `.jwt-secret` e `.data-key` para fora da pasta de dados e depois inicie o Nebulis.',
    guide: 'Guia de backup e restauração (em inglês)',
  },
} as const satisfies Record<string, GuardText>;

export type GuardLanguage = keyof typeof GUARD_TEXT;
