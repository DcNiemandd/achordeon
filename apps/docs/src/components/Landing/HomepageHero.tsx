import Translate from '@docusaurus/Translate';
import Heading from '@theme/Heading';
import type { ReactNode } from 'react';

import AppPreview from './AppPreview';
import CtaButton from './CtaButton';
import styles from './styles.module.css';

export default function HomepageHero(): ReactNode {
  return (
    <header className={styles.hero}>
      <div className="container">
        <Heading as="h1" className={styles.title}>
          Achordeon
        </Heading>
        <p className={styles.tagline}>
          <Translate id="landing.hero.tagline">
            Format chords to lyrics, bind songs into books and share with
            friends.
          </Translate>
        </p>
        <CtaButton className={styles.heroCta} />
        <p className={styles.blurb}>
          <Translate id="landing.hero.blurb.1">
            Lightweight app for all musicians, guitarists the most, no matter
            your level.
          </Translate>
          <br />
          <Translate id="landing.hero.blurb.2">
            Enjoy, share and have fun!
          </Translate>
        </p>
        <AppPreview />
      </div>
    </header>
  );
}
