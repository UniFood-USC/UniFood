import { normalizarTexto } from './restaurantSearch';
import type { ProductoMenu } from '../types/Menu';
import type { RestaurantePublico } from '../types/Estado_Restaurante';

// RF-05 · Búsqueda de platos por nombre, con la misma normalización que la de restaurantes
// (subcadena, sin tildes ni mayúsculas). A diferencia del listado, un texto vacío no muestra platos.
export type PlatoEncontrado = { producto: ProductoMenu; restaurante: RestaurantePublico };

export function buscarPlatos(platos: readonly PlatoEncontrado[], consulta: string): PlatoEncontrado[] {
  const buscado = normalizarTexto(consulta);
  if (!buscado) return [];
  return platos.filter(({ producto }) => normalizarTexto(producto.nombre).includes(buscado));
}
