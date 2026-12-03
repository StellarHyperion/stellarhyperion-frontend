"use client";

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { WalletProvider } from "../wallets";
import {
  STELLAR_DEPLOYMENT,
  publicConfigurationAdmission,
  parsePublicDeploymentIdentity,
  deploymentIdentityMatches,
} from "../config/testnet";
import {
  detectRuntimeCapabilities,
  initialRuntimeCapabilities,
  type RuntimeCapabilities,
} from "../lib/runtime-capabilities";
import { RuntimeCapabilitiesProvider } from "../lib/runtime-capabilities-context";
import type { TranslationCatalog } from "../lib/messages";
import styles from "./providers.module.css";

const DEPLOYMENT_STORAGE_KEY = "hyperion.deployment.commit";

export interface ProvidersProps {
  readonly children: ReactNode;
  readonly translations?: TranslationCatalog;
}

export function DeploymentRevisionNotice(): ReactElement | null {
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    let observed: string | null = document.documentElement.dataset.dplId ?? null;
    if (!observed) {
      const meta = document.querySelector('meta[name="hyperion-deployment-commit"]');
      observed = meta?.getAttribute("content") ?? null;
    }
    try {
      const cached = localStorage.getItem(DEPLOYMENT_STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (cached && cached !== STELLAR_DEPLOYMENT.commit) setChanged(true);

      if (observed && observed !== STELLAR_DEPLOYMENT.commit) setChanged(true);
      localStorage.setItem(DEPLOYMENT_STORAGE_KEY, STELLAR_DEPLOYMENT.commit);
    } catch {
      if (observed && observed !== STELLAR_DEPLOYMENT.commit) setChanged(true);
    }
  }, []);
  if (!changed) return null;
  return (
    <div role="status" aria-live="polite">
      <p>This page is using an older deployment. Refresh to load the current configuration.</p>
      <button
        type="button"
        onClick={() => {
          window.location.reload();
        }}
      >
        Refresh
      </button>
    </div>
  );
}

export function Providers({ children, translations }: ProvidersProps): ReactElement {
  const [capabilities, setCapabilities] = useState<RuntimeCapabilities>(initialRuntimeCapabilities);
  const [deploymentCheck, setDeploymentCheck] = useState<
    "checking" | "current" | "changed" | "unavailable"
  >("checking");
  const [deploymentRetry, setDeploymentRetry] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const admission = publicConfigurationAdmission();
  useEffect(() => {
    if (!admission.available) return;
    const owned = new AbortController();
    let active = true;
    let checking = false;
    let deploymentChanged = false;
    const check = async () => {
      if (!active || checking || deploymentChanged) return;
      checking = true;
      try {
        const response = await fetch("/api/deployment", {
          cache: "no-store",
          redirect: "error",
          signal: owned.signal,
        });
        if (!response.ok) throw new Error("The active deployment could not be checked.");
        const body: unknown = await response.json();
        const identity =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as { identity?: unknown }).identity
            : undefined;
        if (!parsePublicDeploymentIdentity(identity))
          throw new Error("The active deployment identity is invalid.");
        if (deploymentIdentityMatches(identity)) setDeploymentCheck("current");
        else {
          deploymentChanged = true;
          setDeploymentCheck("changed");
        }
      } catch {
        if (!owned.signal.aborted) setDeploymentCheck("unavailable");
      } finally {
        checking = false;
      }
    };
    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    void check();
    const timer = window.setInterval(checkWhenVisible, 30_000);
    document.addEventListener("visibilitychange", checkWhenVisible);
    window.addEventListener("focus", checkWhenVisible);
    return () => {
      active = false;
      owned.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkWhenVisible);
      window.removeEventListener("focus", checkWhenVisible);
    };
  }, [admission.available, deploymentRetry]);
  useEffect(() => {
    if (!admission.available) return;
    const owned = new AbortController();
    controller.current = owned;
    inFlight.current = true;
    void detectRuntimeCapabilities(owned.signal).then((value) => {
      if (controller.current === owned && !owned.signal.aborted) {
        setCapabilities(value);
        inFlight.current = false;
      }
    });
    return () => {
      owned.abort();
      controller.current?.abort();
      controller.current = null;
      inFlight.current = false;
    };
  }, [admission.available]);
  const refresh = () => {
    if (inFlight.current || !admission.available || !controller.current) return;
    const owned = new AbortController();
    controller.current = owned;
    inFlight.current = true;
    setCapabilities(initialRuntimeCapabilities);
    void detectRuntimeCapabilities(owned.signal).then((value) => {
      if (controller.current === owned && !owned.signal.aborted) {
        setCapabilities(value);
        inFlight.current = false;
      }
    });
  };
  if (!admission.available) {
    return (
      <main role="alert" aria-labelledby="configuration-title">
        <h1 id="configuration-title">Bridge unavailable</h1>
        <p>Quotes and signing are paused. Try again later.</p>
      </main>
    );
  }
  const deploymentReady = deploymentCheck === "current";
  return (
    <RuntimeCapabilitiesProvider
      value={{
        capabilities,
        refresh,
        deploymentReady,
        deploymentUpdateAvailable: deploymentCheck === "changed",
      }}
      {...(translations ? { translations } : {})}
    >
      <WalletProvider>
        <DeploymentRevisionNotice />
        {children}
        {(deploymentCheck === "changed" || deploymentCheck === "unavailable") && (
          <section
            className={styles.deploymentNotice}
            role={deploymentCheck === "changed" ? "alert" : "status"}
            aria-label="Deployment revision"
          >
            <p>
              {deploymentCheck === "changed"
                ? "The bridge has been updated. Reload before requesting a new quote."
                : "The bridge configuration couldn’t be verified. Sending is paused."}
            </p>
            {deploymentCheck === "changed" ? (
              <button
                className={styles.retry}
                type="button"
                onClick={() => {
                  window.location.reload();
                }}
              >
                Reload active deployment
              </button>
            ) : (
              <button
                className={styles.retry}
                type="button"
                onClick={() => {
                  setDeploymentCheck("checking");
                  setDeploymentRetry((value) => value + 1);
                }}
              >
                Retry deployment check
              </button>
            )}
          </section>
        )}
      </WalletProvider>
    </RuntimeCapabilitiesProvider>
  );
}

export { WalletProvider };
export default Providers;
