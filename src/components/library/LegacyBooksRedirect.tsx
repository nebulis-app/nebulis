import { Navigate } from 'react-router-dom';
import { BOOKS_HREF } from '../../lib/book';

/** Books used to be a Library tab of their own. Old links and bookmarks land on the Books filter of Albums. */
export function LegacyBooksRedirect() {
  return <Navigate to={BOOKS_HREF} replace />;
}
