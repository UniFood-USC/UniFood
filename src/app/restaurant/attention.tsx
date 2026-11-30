import RestaurantInfoScreen from '../../features/restaurant/RestaurantInfoScreen';
import FulfillmentSettings from '../../features/fulfillment/FulfillmentSettings';
import { callService } from '../../services/client';

// RF-22 · Información, horario y cierre temporal del restaurante; RF-25 y RF-26 · entregas y programados.
export default function Route() {
  return <RestaurantInfoScreen service={callService} extra={<FulfillmentSettings service={callService} />} />;
}
