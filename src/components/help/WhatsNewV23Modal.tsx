import {
  Telescope,
  Wand2,
  KeyRound,
  Images,
  PencilRuler,
  PanelTop,
} from 'lucide-react';
import { WhatsNewReel, type ReelConfig, type WhatsNewReelProps } from './WhatsNewReel';

const CONFIG: ReelConfig = {
  ns: 'whatsNewV23',
  dir: 'v2-3',
  features: [
    {
      icon: Telescope,
      key: 'control',
      screenshot: 'control-operate.webp',
      shots: [
        { file: 'control-operate.webp', label: 'shotOperate' },
        { file: 'control-history.webp', label: 'shotHistory' },
      ],
    },
    { icon: Wand2, key: 'optimizePlan', screenshot: 'optimize-plan.webp' },
    { icon: KeyRound, key: 'singleSignOn', screenshot: 'single-sign-on.webp' },
    {
      icon: Images,
      key: 'objectPage',
      screenshot: 'object-page.webp',
      shots: [
        { file: 'object-page.webp', label: 'shotAll' },
        { file: 'object-nights.webp', label: 'shotNights' },
      ],
    },
    {
      icon: PencilRuler,
      key: 'imageEditor',
      screenshot: 'editor-marks.webp',
      // Both are dialogs in the middle of the window, so the side-by-side halves crop around the middle.
      centerShots: true,
      shots: [
        { file: 'editor-marks.webp', label: 'shotMarks' },
        { file: 'image-history.webp', label: 'shotHistory' },
      ],
    },
    { icon: PanelTop, key: 'topBar', screenshot: 'top-bar.webp' },
  ],
};

/** The 2.3 release reel. */
export function WhatsNewV23Modal(props: WhatsNewReelProps) {
  return <WhatsNewReel config={CONFIG} {...props} />;
}
