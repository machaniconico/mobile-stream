import { RefreshCw } from "lucide-react";
import { AppCrashBoundary, type AppCrashFallbackContext } from "./AppCrashBoundary";
import { App } from "./App";

const WebCrashFallback = ({ incident }: AppCrashFallbackContext) => (
  <main className="app-crash-fallback" role="alert" aria-live="assertive">
    <section className="app-crash-panel">
      <p className="app-crash-product">MobileLiveCaster</p>
      <h1>Studio UI stopped</h1>
      <p>The interface could not continue safely. No error details or credentials are shown here.</p>
      <p className="app-crash-incident">Incident {incident?.id ?? "being recorded"}</p>
      <button className="primary-action app-crash-action" type="button" onClick={() => window.location.reload()}>
        <RefreshCw aria-hidden="true" size={18} />
        Reload Studio
      </button>
    </section>
  </main>
);

export const WebAppRoot = () => (
  <AppCrashBoundary surface="web" renderFallback={(context) => <WebCrashFallback {...context} />}>
    <App />
  </AppCrashBoundary>
);
