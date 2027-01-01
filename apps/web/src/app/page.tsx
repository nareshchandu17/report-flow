import { ProductSections } from "./product-sections";
import { TechnicalProof } from "./technical-proof";
import { ClosingExperience } from "./closing-experience";
import { ShowcaseHeader, ShowcaseHero } from "./showcase-intro";
import styles from "./showcase.module.css";

export default function Showcase() {
  return <div className={styles.site} id="top">
    <ShowcaseHeader />
    <main>
      <ShowcaseHero />
      <ProductSections />
      <TechnicalProof />
    </main>
    <ClosingExperience />
  </div>;
}




