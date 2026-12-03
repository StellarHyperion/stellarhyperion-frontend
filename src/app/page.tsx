import { Bridge } from "../components/bridge/Bridge";
import { SkyScene } from "../components/sky/SkyScene";
import styles from "./page.module.css";

export default function HomePage() {
  return (
    <div className={styles.layout}>
      <section className={styles.hero} aria-labelledby="bridge-title">
        <SkyScene />
        <div className={styles.intro}>
          <h1 id="bridge-title">
            <span className={styles.headlineLine}>From Stellar</span>{" "}
            <span className={styles.headlineLine}>to your next chain.</span>
          </h1>
          <p>Send testnet assets and follow your transfer to its destination.</p>
        </div>
      </section>
      <div className={styles.workspace}>
        <span className={styles.workspaceLight} data-bridge-rim aria-hidden="true">
          <span />
        </span>
        <Bridge />
      </div>
    </div>
  );
}
