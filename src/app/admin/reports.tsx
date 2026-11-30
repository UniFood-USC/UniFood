import AdminReportsScreen from '../../features/reports/AdminReportsScreen';
import { callService } from '../../services/client';

// RF-23 · Reporte general de administración.
export default function Route() {
  return <AdminReportsScreen service={callService} />;
}
