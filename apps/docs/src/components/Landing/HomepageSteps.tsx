import Translate from '@docusaurus/Translate';
import Heading from '@theme/Heading';
import type { ComponentType, ReactNode, SVGProps } from 'react';

// The app's nav icons, from the same Lucide set (apps/app/tools/gen-icons.mjs:
// songs, songbooks, stage, audience), so a step looks like the place it names.
import LibraryBigIcon from 'lucide-static/icons/library-big.svg';
import MicVocalIcon from 'lucide-static/icons/mic-vocal.svg';
import MusicIcon from 'lucide-static/icons/music.svg';
import UsersIcon from 'lucide-static/icons/users.svg';

import DocsGuitar from './DocsGuitar';
import FeedbackNote from './FeedbackNote';
import StepCard from './StepCard';
import styles from './styles.module.css';

type Step = {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  text: ReactNode;
};

const keyword = (node: ReactNode) => (
  <strong className={styles.keyword}>{node}</strong>
);

const STEPS: Step[] = [
  {
    icon: MusicIcon,
    text: (
      <Translate
        id="landing.step.songs"
        values={{
          keyword: keyword(
            <Translate id="landing.step.songs.keyword">songs</Translate>,
          ),
        }}
      >
        {
          'Write {keyword}, or use AI to import your collection into lightweight digital world. Use intuitive formatting language to keep it fresh.'
        }
      </Translate>
    ),
  },
  {
    icon: LibraryBigIcon,
    text: (
      <Translate
        id="landing.step.songbooks"
        values={{
          keyword: keyword(
            <Translate id="landing.step.songbooks.keyword">
              songbooks
            </Translate>,
          ),
        }}
      >
        {
          'Organize songs into {keyword}, choose your style, create professional books ready for export to PDF or direct print.'
        }
      </Translate>
    ),
  },
  {
    icon: MicVocalIcon,
    text: (
      <Translate
        id="landing.step.stage"
        values={{
          keyword: keyword(
            <Translate id="landing.step.stage.keyword">stage</Translate>,
          ),
        }}
      >
        {
          'Go on {keyword}, or take your seat around the firework. Guitar in hand, share your songs with anyone to join your special moment.'
        }
      </Translate>
    ),
  },
  {
    icon: UsersIcon,
    text: (
      <Translate
        id="landing.step.audience"
        values={{
          keyword: keyword(
            <Translate id="landing.step.audience.keyword">audience</Translate>,
          ),
        }}
      >
        {
          "Join an {keyword}, chant the lyrics with the crowd, or the intimate circle of close friends. Forget about who's gonna hear you and have fun!"
        }
      </Translate>
    ),
  },
];

export default function HomepageSteps(): ReactNode {
  return (
    <section className={styles.steps}>
      <DocsGuitar />
      <div className={styles.stepsContent}>
        <Heading as="h2" className={styles.stepsTitle}>
          <Translate id="landing.steps.title">
            See what Achordeon can do in 4 simple steps:
          </Translate>
        </Heading>
        <ol className={styles.cards}>
          {STEPS.map(({ icon, text }, i) => (
            <StepCard key={i} icon={icon}>
              {text}
            </StepCard>
          ))}
        </ol>
        <FeedbackNote />
      </div>
    </section>
  );
}
