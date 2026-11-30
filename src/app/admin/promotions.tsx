import PromotionsAdminScreen from '../../features/admin/PromotionsAdminScreen';
import { callService } from '../../services/client';

// RF-24 · Catálogo administrativo de promociones.
export default function Route() {
  return <PromotionsAdminScreen service={callService} />;
}
