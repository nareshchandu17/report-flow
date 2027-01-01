"use client";

import Image from "next/image";
import { useState } from "react";
import styles from "./showcase-intro.module.css";

/** Independent layers let the hands approach without moving the hero copy. */
export function HandMotion() {
  const [loaded, setLoaded] = useState(0);
  return <div className={styles.handMotion} data-ready={loaded === 3 ? "true" : "false"}>
    <div className={`${styles.handLayer} ${styles.handLeft}`}>
      <Image src="/reportflow-hand-left.png" alt="" fill priority unoptimized sizes="100vw"
        onLoad={() => setLoaded(value => value | 1)} />
    </div>
    <div className={`${styles.handLayer} ${styles.handRight}`}>
      <Image src="/reportflow-hand-right.png" alt="" fill priority unoptimized sizes="100vw"
        onLoad={() => setLoaded(value => value | 2)} />
    </div>
  </div>;
}

