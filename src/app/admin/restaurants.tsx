import RestaurantsAdminScreen from '../../features/admin/RestaurantsAdminScreen';
import RatingsModeration from '../../features/ratings/RatingsModeration';
import { callService } from '../../services/client';

// RF-22 · Gestión de restaurantes (administración), con la moderación de sus valoraciones (RF-14).
export default function Route() {
  return <RestaurantsAdminScreen service={callService} moderacion={id => <RatingsModeration restaurantId={id} service={callService} />} />;
}
