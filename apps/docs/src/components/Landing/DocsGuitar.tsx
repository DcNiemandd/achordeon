import Link from '@docusaurus/Link';
import Translate from '@docusaurus/Translate';
import type { ReactNode } from 'react';

import styles from './styles.module.css';

/** Moves the drawing right so the left half of the body is inside the box. */
const GUITAR_SHIFT = 215;

/** The neck's two edges, which the tuning pegs hang off. */
const NECK_LEFT = 51.877;
const NECK_RIGHT = 124.795;

/**
 * The guitar from the design, drawn upright with the headstock at the top. Its
 * body reaches left of x = 0, so `GUITAR_SHIFT` moves the whole drawing into a
 * viewBox that starts at 0. The pegs are our own: three a side, close in to
 * the head.
 */
function GuitarShapes(): ReactNode {
  return (
    <g transform={`translate(${GUITAR_SHIFT} 0)`}>
      <path
        className={styles.guitarBody}
        d="M331.723 1032.77L286.213 930.352C272.939 901.902 271.042 865.865 280.524 833.621C308.968 740.684 235.013 647.747 132.614 647.747L45.3857 647.747C-57.0131 647.747 -130.968 740.684 -102.524 833.621C-93.0424 865.865 -94.9386 898.108 -108.213 930.352L-153.723 1032.77C-206.819 1154.16 -112.005 1286.93 24.5267 1286.93L153.473 1286.93C291.901 1285.03 384.819 1154.16 331.723 1032.77Z"
      />
      <rect
        className={styles.guitarNeck}
        x={NECK_LEFT}
        y="6.07764"
        width={NECK_RIGHT - NECK_LEFT}
        height="1089.95"
        rx="5"
      />
      <circle className={styles.guitarHole} cx="90.896" cy="875.349" r="77.8" />
      <rect
        className={styles.guitarInk}
        x="23.5199"
        y="1049.43"
        width="139.76"
        height="16.2075"
        rx="4"
      />
      {[24, 93, 161].map((y) => (
        <g key={y} className={styles.guitarInk}>
          <rect x={NECK_LEFT - 24} y={y - 6} width="24" height="12" />
          <rect x={NECK_RIGHT} y={y - 6} width="24" height="12" />
          <circle cx={NECK_LEFT - 35} cy={y} r="15" />
          <circle cx={NECK_RIGHT + 35} cy={y} r="15" />
        </g>
      ))}
    </g>
  );
}

/**
 * The guitar beside the steps, its neck carrying the link to the docs.
 *
 * Drawn here rather than shipped as an image so it takes the theme: the body is
 * the brand red, the ink follows the text colour, and both flip in dark mode.
 * The link is HTML laid over the drawing, not SVG text, so it is a real link
 * that Docusaurus routes and a screen reader reads.
 *
 * Two drawings of the one shape, and CSS shows one: upright beside the cards
 * on a wide screen, and on its side under them on a narrow one. Two, because a
 * `viewBox` cannot change with a media query and the turned guitar needs its
 * own.
 */
export default function DocsGuitar(): ReactNode {
  return (
    <div className={styles.guitar}>
      <svg
        viewBox="0 0 610 1295"
        className={styles.guitarArt}
        aria-hidden="true"
        focusable="false"
      >
        <GuitarShapes />
      </svg>
      {/* Turned on its side, the headstock to the right:
          (x, y) -> (1310 - y, 610 - x), a quarter turn and a mirror, with room
          at both ends so neither the body nor the pegs touch the edge. The box
          stops at y = 395, which is x = 0 of the upright drawing: the body
          below that line is cut off, so the footer seems to cut it. */}
      <svg
        viewBox="0 0 1325 395"
        className={styles.guitarArtWide}
        aria-hidden="true"
        focusable="false"
      >
        <g transform="matrix(0 -1 -1 0 1310 610)">
          <GuitarShapes />
        </g>
      </svg>
      <Link className={styles.guitarLink} to="/docs">
        <Translate id="landing.guitar.docs">Learn more from the docs</Translate>
      </Link>
    </div>
  );
}
