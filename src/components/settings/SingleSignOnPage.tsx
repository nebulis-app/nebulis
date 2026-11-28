import { SingleSignOnSection } from './SingleSignOnSection';
import { LinkedSignInSection } from './LinkedSignInSection';

/** One page for single sign-on: admins get the provider settings first; everyone gets their own linked accounts. */
export function SingleSignOnPage({ isDark, isAdmin }: { isDark: boolean; isAdmin: boolean }) {
  return (
    <>
      {isAdmin && <SingleSignOnSection isDark={isDark} />}
      <LinkedSignInSection isDark={isDark} />
    </>
  );
}
