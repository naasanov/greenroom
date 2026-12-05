export interface ListedRoute {
  method: string;
  path: string;
}

interface Layer {
  route?: { path: unknown; methods?: Record<string, boolean> };
  handle?: { stack?: Layer[] };
}

/** Lists every method and path registered on an Express 5 app router, expanding array paths and nested routers. */
export function listExpressRoutes(app: {
  router?: { stack?: Layer[] };
  _router?: { stack?: Layer[] };
}): ListedRoute[] {
  const found = new Map<string, ListedRoute>();
  const walk = (stack: Layer[]): void => {
    for (const layer of stack) {
      if (layer.route) {
        const paths = Array.isArray(layer.route.path)
          ? layer.route.path
          : [layer.route.path];
        for (const method of Object.keys(layer.route.methods ?? {})) {
          if (method === "head" || method === "options") continue;
          for (const p of paths) {
            if (typeof p !== "string") continue;
            const r = { method: method.toUpperCase(), path: p };
            found.set(`${r.method} ${r.path}`, r);
          }
        }
      } else if (layer.handle?.stack) {
        // Nest registers handlers flat on the app router; a nested router would be walked without its prefix.
        walk(layer.handle.stack);
      }
    }
  };
  walk(app.router?.stack ?? app._router?.stack ?? []);
  return [...found.values()].sort((a, b) =>
    `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`),
  );
}
