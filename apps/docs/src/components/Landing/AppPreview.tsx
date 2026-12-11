import { translate } from '@docusaurus/Translate';
import useBaseUrl from '@docusaurus/useBaseUrl';
import ThemedImage from '@theme/ThemedImage';
import type { ReactNode } from 'react';

import styles from './styles.module.css';

/**
 * The editor beside its rendered page, in the reader's own colour mode.
 *
 * The same screenshot the docs already use, so it is regenerated with them and
 * never shows an app that no longer exists. Width and height are the files'
 * own, so the hero keeps its height while the image loads.
 */
export default function AppPreview(): ReactNode {
  return (
    <ThemedImage
      className={styles.preview}
      width={2880}
      height={1800}
      alt={translate({
        id: 'landing.preview.alt',
        message:
          'The Achordeon editor with Amazing Grace in markup, beside its rendered page',
      })}
      sources={{
        light: useBaseUrl('/img/screenshot-editor.png'),
        dark: useBaseUrl('/img/screenshot-editor-dark.png'),
      }}
    />
  );
}
