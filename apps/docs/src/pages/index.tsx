import Head from '@docusaurus/Head';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import HomepageHero from '@site/src/components/Landing/HomepageHero';
import HomepageSteps from '@site/src/components/Landing/HomepageSteps';
import Layout from '@theme/Layout';
import type { ReactNode } from 'react';

import './index.module.css';

export default function Home(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  return (
    <Layout title={siteConfig.title} description={siteConfig.tagline}>
      {/* The class the landing's own footer and font hang on (`index.module.css`). */}
      <Head>
        <html className="landing" />
      </Head>
      <HomepageHero />
      <main>
        <HomepageSteps />
      </main>
    </Layout>
  );
}
