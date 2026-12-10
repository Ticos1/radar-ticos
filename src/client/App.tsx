import { useEffect, useState } from "react";
import { AuthGate } from "./components/AuthGate";
import { Connectors } from "./pages/Connectors";
import { Dashboard } from "./pages/Dashboard";
import { Discoveries } from "./pages/Discoveries";
import { ImportLink } from "./pages/ImportLink";
import { Opportunities } from "./pages/Opportunities";
import { Scans } from "./pages/Scans";
import { Settings } from "./pages/Settings";

const ROUTES = [
  { path: "/", label: "Painel" },
  { path: "/descobertas", label: "Descobertas" },
  { path: "/oportunidades", label: "Oportunidades" },
  { path: "/importar", label: "Importar link" },
  { path: "/conectores", label: "Conectores" },
  { path: "/pesquisas", label: "Pesquisas" },
  { path: "/ajustes", label: "Ajustes" },
] as const;

const DEMO_KEY = "radar-ticos:show-demo";
const currentPath = () => window.location.hash.replace(/^#/, "") || "/";

function Logo() {
  return (
    <a href="#/" className="flex items-center gap-2.5" aria-label="RADAR TICOS, ir para o painel">
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
        <circle cx="16" cy="16" r="13" fill="none" stroke="#a07cff" strokeWidth="2" />
        <circle cx="16" cy="16" r="6.5" fill="none" stroke="#a07cff" strokeOpacity=".55" strokeWidth="1.5" />
        <path d="M16 16 L26 9" stroke="#3fe3ee" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="21" cy="21" r="2.2" fill="#3fe3ee" />
      </svg>
      <span className="font-display text-xl font-semibold tracking-[0.18em]">
        RADAR <span className="text-ciano">TICOS</span>
      </span>
    </a>
  );
}

export function App() {
  const [path, setPath] = useState(currentPath());
  const [demo, setDemo] = useState(() => localStorage.getItem(DEMO_KEY) === "1");
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onHash = () => {
      setPath(currentPath());
      setMenuOpen(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const toggleDemo = (v: boolean) => {
    setDemo(v);
    localStorage.setItem(DEMO_KEY, v ? "1" : "0");
  };

  let page;
  switch (path) {
    case "/descobertas":
      page = <Discoveries demo={demo} />;
      break;
    case "/oportunidades":
      page = <Opportunities demo={demo} />;
      break;
    case "/importar":
      page = <ImportLink />;
      break;
    case "/conectores":
      page = <Connectors />;
      break;
    case "/pesquisas":
      page = <Scans />;
      break;
    case "/ajustes":
      page = <Settings demo={demo} onDemoChange={toggleDemo} />;
      break;
    default:
      page = <Dashboard demo={demo} />;
  }

  return (
    <div className="min-h-dvh">
      <AuthGate />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-painel focus:px-3 focus:py-2">
        Pular para o conteúdo
      </a>
      <header className="sticky top-0 z-40 border-b border-linha bg-noite/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Logo />
          <button
            type="button"
            className="rounded border border-linha px-3 py-1.5 text-sm lg:hidden"
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            Menu
          </button>
          <nav id="main-nav" aria-label="Principal" className={`${menuOpen ? "block" : "hidden"} absolute inset-x-0 top-full border-b border-linha bg-noite px-4 pb-3 lg:static lg:block lg:border-0 lg:bg-transparent lg:p-0`}>
            <ul className="flex flex-col gap-1 lg:flex-row lg:gap-1">
              {ROUTES.map((r) => {
                const active = path === r.path;
                return (
                  <li key={r.path}>
                    <a
                      href={`#${r.path}`}
                      aria-current={active ? "page" : undefined}
                      className={`block rounded px-3 py-2 text-sm ${active ? "bg-painel-alto text-ciano" : "text-nevoa hover:text-texto"}`}
                    >
                      {r.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
        {demo && (
          <div className="bg-demo px-4 py-1.5 text-center text-sm font-bold text-noite" role="status">
            Dados de demonstração visíveis: itens marcados não são reais.{" "}
            <button type="button" className="underline" onClick={() => toggleDemo(false)}>
              Ocultar
            </button>
          </div>
        )}
      </header>
      <main id="main" className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {page}
      </main>
      <footer className="mx-auto max-w-7xl px-4 pb-8 text-xs text-nevoa sm:px-6">
        RADAR TICOS. Dados de fontes oficiais e observações manuais; métricas indisponíveis aparecem como “—”, nunca como zero.
      </footer>
    </div>
  );
}
