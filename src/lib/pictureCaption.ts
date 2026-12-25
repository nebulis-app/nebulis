import { lookOf, type BookDesign } from './bookDesign';
import { formatDuration } from './captureMetrics';
import { formatDate } from './formatLocale';
import { nightLabel, type StoryPicture } from './objectStory';

/** What prints under a picture: the words written for it, else its night and the time in it. */
export function pictureCaption(design: BookDesign, objectId: string) {
  const own = design.objects[objectId]?.captionTexts;
  const shown = lookOf(design, objectId).captions;
  return (p: StoryPicture): string => {
    if (!shown) return '';
    if (own?.[p.id] !== undefined) return own[p.id];
    return [
      p.date ? nightLabel(p.date) : p.addedAt ? formatDate(new Date(p.addedAt), { day: 'numeric', month: 'short', year: 'numeric' }) : null,
      p.stackedSec ? formatDuration(p.stackedSec) : null,
    ].filter(Boolean).join(', ');
  };
}
