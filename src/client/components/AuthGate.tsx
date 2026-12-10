import { useEffect, useState, type FormEvent } from "react";
import { adminToken, AUTH_EVENT, type AuthRequiredDetail } from "../api";
import { Button, Panel } from "./ui";

/**
 * Shown when the API answers 401/503. The panel never decides access by itself:
 * it only collects the token for this tab and retries; the Worker validates it.
 */
export function AuthGate() {
  const [detail, setDetail] = useState<AuthRequiredDetail | null>(null);
  const [token, setToken] = useState("");

  useEffect(() => {
    const on = (e: Event) => setDetail((e as CustomEvent<AuthRequiredDetail>).detail);
    window.addEventListener(AUTH_EVENT, on);
    return () => window.removeEventListener(AUTH_EVENT, on);
  }, []);

  if (!detail) return null;

  function submit(e: FormEvent) {
    e.preventDefault();
    adminToken.set(token.trim());
    window.location.reload();
  }

  const notConfigured = detail.status === 503;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-noite/90 p-4 backdrop-blur" role="dialog" aria-modal="true" aria-labelledby="auth-title">
      <div className="w-full max-w-md">
        <Panel title={<span id="auth-title">{notConfigured ? "Acesso não configurado" : "Acesso restrito"}</span>}>
          <p className="text-sm text-nevoa">{detail.message}</p>
          {notConfigured ? (
            <p className="mt-3 text-sm text-nevoa">
              O servidor recusa todas as rotas privadas até que Cloudflare Access ou o secret ADMIN_TOKEN seja configurado. Veja docs/DEPLOYMENT.md.
            </p>
          ) : (
            <form onSubmit={submit} className="mt-3 space-y-3">
              {detail.auth?.accessConfigured && (
                <p className="text-sm text-nevoa">Se o painel usa Cloudflare Access, recarregue a página para entrar de novo pelo Access.</p>
              )}
              {detail.auth?.tokenConfigured !== false && (
                <>
                  <label className="block text-sm" htmlFor="auth-token">
                    Token de administrador (fica só nesta aba)
                  </label>
                  <input
                    id="auth-token"
                    type="password"
                    autoComplete="off"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    className="w-full rounded border border-linha bg-noite/60 px-3 py-2 text-sm"
                  />
                </>
              )}
              <Button type="submit">Entrar</Button>
            </form>
          )}
        </Panel>
      </div>
    </div>
  );
}
