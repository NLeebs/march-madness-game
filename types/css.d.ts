// Global stylesheets are imported for their side effect (app/layout.tsx, app/global-error.tsx).
// TypeScript 6 checks side-effect imports, so it needs a declaration; Next's more specific
// "*.module.css" declaration still types CSS modules.
declare module "*.css";
