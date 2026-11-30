import { callService } from '../../services/client';
import type { ServiceResponse } from '../../domain/response';

// RF-16 · Servicio de gestión de productos, solo para las rutas de la app (cargan Firebase).
// Las acciones las atiende functions/src/index.ts.
export type ProductService = (action: 'products/list' | 'products/save' | 'products/remove' | 'products/photo' | 'promotions/list' | 'promotions/assign' | 'promotions/retire' | 'promotions/assignments', input: unknown) => Promise<ServiceResponse>;
export const productService: ProductService = callService;
