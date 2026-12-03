import { Bridge, ClaimRecovery } from "../components/bridge/Bridge";
import { SkyScene } from "../components/sky/SkyScene";
import { WalletPortfolio } from "../components/wallet/WalletPortfolio";
import styles from "./page.module.css";

export default function HomePage() {
  return (
    <div className={styles.layout}>
      <section className={styles.hero} aria-labelledby="bridge-title">
        <SkyScene />
        <div className={styles.intro}>
          <h1 id="bridge-title">
            From Stellar
            <br />
            to your next chain.
          </h1>
          <p>Send testnet assets and follow your transfer to its destination.</p>
        </div>
      </section>
      <div className={styles.workspace}>
        <WalletPortfolio />
        <div className={styles.composer}>
          <Bridge />
          <ClaimRecovery />
        </div>
      </div>
    </div>
  );
}
