import {
  Bell,
  BookOpen,
  CalendarRange,
  CloudSun,
  Compass,
  FolderKanban,
  Home,
  Images,
  MoonStar,
  Send,
  Wand2,
} from 'lucide-react';
import { WhatsNewReel, type ReelConfig, type WhatsNewReelProps } from './WhatsNewReel';

const CONFIG: ReelConfig = {
  ns: 'whatsNewV24',
  dir: 'v2-4',
  alsoNew: true,
  features: [
    { icon: Home, key: 'home', screenshot: 'home.webp' },
    {
      icon: MoonStar,
      key: 'darkTheme',
      screenshot: 'theme-dark.webp',
      shots: [
        { file: 'theme-dark.webp', label: 'shotDark' },
        { file: 'theme-classic.webp', label: 'shotClassic' },
      ],
    },
    { icon: CloudSun, key: 'forecast', screenshot: 'forecast.webp' },
    {
      icon: FolderKanban,
      key: 'projects',
      screenshot: 'project.webp',
      shots: [
        { file: 'project.webp', label: 'shotProject' },
        { file: 'stacking.webp', label: 'shotStack', center: true },
      ],
    },
    { icon: Wand2, key: 'process', screenshot: 'process.webp' },
    {
      icon: Images,
      key: 'albums',
      screenshot: 'albums.webp',
      shots: [
        { file: 'albums.webp', label: 'shotAlbums' },
        { file: 'share-picture.webp', label: 'shotShare' },
      ],
    },
    {
      icon: BookOpen,
      key: 'books',
      screenshot: 'book-editor.webp',
      shots: [
        { file: 'book-editor.webp', label: 'shotEditor' },
        { file: 'book-pages.webp', label: 'shotPages', center: true },
      ],
    },
    {
      icon: Send,
      key: 'dwarf',
      screenshot: 'dwarf-send.webp',
      shots: [
        { file: 'dwarf-send.webp', label: 'shotSend', center: true },
        { file: 'dwarf-stored.webp', label: 'shotStored' },
      ],
    },
    {
      icon: Bell,
      key: 'alerts',
      screenshot: 'alerts-phone.webp',
      shots: [
        { file: 'alerts-phone.webp', label: 'shotPhone', center: true },
        { file: 'alerts-choose.webp', label: 'shotChoose', center: true },
      ],
    },
    { icon: CalendarRange, key: 'retrospective', screenshot: 'retrospective.webp' },
    {
      icon: Compass,
      key: 'moved',
      screenshot: 'library-gallery.webp',
      shots: [
        { file: 'library-gallery.webp', label: 'shotLibrary' },
        { file: 'go-to.webp', label: 'shotSearch', center: true },
      ],
    },
  ],
};

/** The 2.4 release reel. */
export function WhatsNewV24Modal(props: WhatsNewReelProps) {
  return <WhatsNewReel config={CONFIG} {...props} />;
}
