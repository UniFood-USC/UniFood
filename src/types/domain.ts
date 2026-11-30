export type UserRole = 'student' | 'restaurant' | 'admin';
export type PaymentMethod = 'nequi' | 'card' | 'cash';
export type FulfillmentMode = 'pickup' | 'delivery';

export type OrderStatus =
  | 'received'
  | 'preparing'
  | 'ready'       // listo para recoger (pickup) o listo para entregar (delivery)
  | 'collected'   // solo recogida
  | 'on_the_way'  // solo entrega al salón
  | 'delivered'   // solo entrega al salón
  | 'cancelled';

export type CancelledBy = 'student' | 'restaurant' | 'admin';

export interface Order {
  id: string;
  studentId: string;
  restaurantId: string;
  mode: FulfillmentMode;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  total: number;                             // total del pedido (COP)
  paid: boolean;                             // pago registrado
  version: number;    
  restaurantName?: string;                   // lo agrega el servidor; si falta, se busca en la lista de restaurantes                       // sube con cada cambio
  updatedBy?: { role: UserRole; id: string };
  refund?: { amount: number; at: string };   // reembolso simulado, una sola vez
  scheduledFor?: string | null;              // ISO; pedido programado
  destino?: { bloque: string; bloqueNombre: string; salon: string }; // RF-25: copia del destino al confirmar
  deliveryFeeCOP?: number;                   // RF-25: tarifa fija de la entrega, sin descuento
  transitMinutes?: number;                   // RF-25: estimación de traslado al salir
  estimatedArrivalAt?: string;               // RF-25: llegada estimada (ISO)
  incidents?: { note: string; at: string }[]; // RF-25: destinatario ausente o salón inaccesible
  estimateMinutes?: number | null;           // minutos de la última estimación registrada
  estimatedReadyAt?: string | null;          // ISO; momento en que se agota la estimación
  statusHistory?: Partial<Record<OrderStatus, string>>; // ISO de cuándo se alcanzó cada estado
  cancelledBy?: CancelledBy;
  cancelReason?: string;                     // obligatorio si cancela restaurante o admin
  createdAt: string;
  updatedAt: string;
}