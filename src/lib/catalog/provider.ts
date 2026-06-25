import type { CatalogProvider } from './types';
import { BundledCatalogProvider } from './bundled-provider';

export const catalogProvider: CatalogProvider = new BundledCatalogProvider();
