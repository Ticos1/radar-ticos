/**
 * Security headers (M4) — single source used by the Worker (API responses and
 * the assets fallback) and by the Vite build, which writes dist/client/_headers
 * so Workers Static Assets serves the SPA with the same headers.
 *
 * CSP notes:
 *  - scripts, fonts, styles and images are all self-hosted (Vite bundle + @fontsource);
 *  - 'unsafe-inline' for styles only: React sets inline `style` attributes
 *    (bar widths, radar positions). No inline scripts are allowed;
 *  - frame-ancestors 'none' + X-Frame-Options DENY prevent clickjacking.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

/** Returns a copy of the response with the security headers applied. */
export function withSecurityHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}

/** Content of the Static Assets `_headers` file. */
export function headersFileContent(): string {
  const lines = ["/*", ...Object.entries(SECURITY_HEADERS).map(([k, v]) => `  ${k}: ${v}`)];
  return `${lines.join("\n")}\n`;
}
