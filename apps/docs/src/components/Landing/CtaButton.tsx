import Translate from '@docusaurus/Translate';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import clsx from 'clsx';
import type { ReactNode } from 'react';

import styles from './styles.module.css';

/**
 * "Try for free!" — the one red thing on the page that leaves it.
 *
 * A plain `<a>`, not `<Link>`, for the reason the current landing page gives:
 * the app is not a route of this site, and `<Link>` would prefix the locale or
 * hand the URL to the broken-link checker.
 */
export default function CtaButton({
  className,
}: {
  className?: string;
}): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  const appLink = siteConfig.customFields?.appLink as string;
  return (
    <a
      className={clsx(
        'button button--primary button--lg',
        styles.cta,
        className,
      )}
      href={appLink}
      target="_blank"
      rel="noopener noreferrer"
    >
      <Translate id="landing.cta">Try for free!</Translate>
    </a>
  );
}
