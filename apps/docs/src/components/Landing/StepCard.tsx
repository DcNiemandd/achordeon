import type { ComponentType, ReactNode, SVGProps } from 'react';

import styles from './styles.module.css';

/**
 * One step: the app's own nav icon on a tile, and a sentence around its keyword.
 *
 * Where the card sits sideways is the list's business, not the card's: the
 * steps follow the guitar's outline, and only `HomepageSteps` knows the guitar.
 */
export default function StepCard({
  icon: Icon,
  children,
}: {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  children: ReactNode;
}): ReactNode {
  return (
    <li className={styles.card}>
      <span className={styles.cardIcon} aria-hidden="true">
        <Icon />
      </span>
      <p className={styles.cardText}>{children}</p>
    </li>
  );
}
