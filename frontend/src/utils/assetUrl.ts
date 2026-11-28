/**
 * Résout une URL publique relative retournée par l'API (ex: "uploads/avatars/u4_xxx.webp")
 * vers le bon préfixe d'hébergement (ex: "/kanban/uploads/avatars/u4_xxx.webp" ou VITE_API_URL en dev).
 */
const SAFE_RELATIVE_ASSET_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9/_\-.]*$/;

export function resolvePublicAssetUrl(path?: string | null): string | null {
  if (!path) return null;
  const trimmed = path.trim();
  if (!trimmed) return null;

  // Autoriser les aperçus locaux sécurisés (canvas / blob / data image raster)
  if (trimmed.startsWith('blob:')) {
    return trimmed;
  }
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }

  // Rejeter toute tentative de protocole dangereux ou traversée de chemin
  if (trimmed.includes('..') || trimmed.includes('\\')) {
    return null;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (typeof window === 'undefined') {
    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  }

  const normalized = trimmed.replace(/^\/+/, '');
  if (!SAFE_RELATIVE_ASSET_PATTERN.test(normalized)) {
    return null;
  }

  const env = (import.meta as any).env;
  if (env && env.VITE_API_URL && !env.PROD) {
    const devBase = String(env.VITE_API_URL).replace(/\/+$/, '');
    return `${devBase}/${normalized}`;
  }

  const pathname = window.location.pathname.replace(/\/index\.html.*$/, '');
  const cleanBase = pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return `${cleanBase}/${normalized}`;
}
