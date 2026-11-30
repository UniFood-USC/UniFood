import RestaurantsAdminScreen from '../../features/admin/RestaurantsAdminScreen';
import RatingsModeration from '../../features/ratings/RatingsModeration';
import DestinationsAdmin from '../../features/fulfillment/DestinationsAdmin';
import { callService } from '../../services/client';

// RF-22 · Gestión de restaurantes (administración), con la moderación de sus valoraciones (RF-14)
// y los destinos de entrega del campus (RF-25).
export default function Route() {
  return <RestaurantsAdminScreen service={callService} encabezado={<DestinationsAdmin service={callService} />}
    moderacion={id => <RatingsModeration restaurantId={id} service={callService} />} />;
}
