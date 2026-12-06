import catalog from "./catalog/providers.json";

export type ProviderCheck = {
  method?: string;
  url: string;
  auth?: string;
  headers?: Record<string, string>;
  body?: unknown;
  validStatuses?: number[];
};

export type CatalogProvider = {
  id: string;
  name: string;
  category: string;
  free: boolean;
  freeTier?: string;
  signupUrl?: string;
  docsUrl?: string;
  openaiBaseUrl?: string;
  defaultModel?: string;
  keyless?: boolean;
  source?: string;
  check?: ProviderCheck;
};

export const CATALOG_VERSION = catalog.version;
export const CATALOG_NOTE = catalog.note;
export const CATALOG: CatalogProvider[] = catalog.providers;

export function findProvider(label: string): CatalogProvider | undefined {
  const name = label.trim().toLowerCase();
  if (!name) return undefined;
  return (
    CATALOG.find((provider) => provider.id === name || provider.name.toLowerCase() === name) ??
    CATALOG.find((provider) => {
      const titled = provider.name.toLowerCase();
      return titled.startsWith(name) || name.startsWith(titled);
    })
  );
}

export function providerCategories(freeOnly: boolean): string[] {
  const names = new Set<string>();
  for (const provider of CATALOG) {
    if (provider.id === "custom") continue;
    if (freeOnly && !provider.free) continue;
    names.add(provider.category);
  }
  return [...names].sort();
}
