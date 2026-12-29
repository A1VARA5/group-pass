import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/anybody/wdth.css";
import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import { App } from "./App";
import { indexerAt, type Settings } from "./lib/pass";
import { MidnightProvidersProvider } from "./providers/midnight-providers";
import { WalletProvider } from "./providers/wallet-context";
import "./index.css";

const root = createRoot(document.getElementById("root")!);
fetch("/api/settings")
  .then((r) => (r.ok ? (r.json() as Promise<Settings>) : Promise.reject(new Error(String(r.status)))))
  .then((settings) => root.render(
    <StrictMode>
      <WalletProvider networkId={settings.networkId}>
        <MidnightProvidersProvider indexer={indexerAt(window.location.origin)}>
          <App settings={settings} />
        </MidnightProvidersProvider>
      </WalletProvider>
    </StrictMode>,
  ))
  .catch(() => root.render(<p className="broken">The server is not answering. Reload the page in a minute.</p>));
