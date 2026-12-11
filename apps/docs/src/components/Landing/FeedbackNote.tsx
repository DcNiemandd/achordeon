import Translate from '@docusaurus/Translate';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import type { ReactNode } from 'react';

import styles from './styles.module.css';

/**
 * Where to tell us what is wrong: straight into the app's report dialog, which
 * opens from `settings?dialog=report`. A plain `<a>` for the reason `CtaButton`
 * gives: the app is not a route of this site.
 */
export default function FeedbackNote(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  const appLink = siteConfig.customFields?.appLink as string;
  // Against the app's root as a folder: without the slash, `/app` would resolve
  // `settings` beside it instead of inside it.
  const base = appLink.endsWith('/') ? appLink : `${appLink}/`;
  const report = new URL('settings?dialog=report', base).href;
  return (
    <p className={styles.feedback}>
      <Translate id="landing.feedback.1">
        Help us make Achordeon better with your feedback.
      </Translate>
      <br />
      <Translate
        id="landing.feedback.2"
        values={{
          report: (
            <a href={report} target="_blank" rel="noopener noreferrer">
              <Translate id="landing.feedback.report">
                reporting a problem in the app
              </Translate>
            </a>
          ),
        }}
      >
        {'Let us know by {report}.'}
      </Translate>
    </p>
  );
}
